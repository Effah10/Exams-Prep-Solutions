import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { runStudentDeletion, type DeletionDiagnostic } from "./student-deletion.ts";

const SERVICE_KEY = "test-service-role-not-a-real-secret";
const STUDENT = "472cc400-9a6f-4d0d-ad9e-d7b3e16150dc";
const OPERATION_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OPERATION_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const AVATAR = `${STUDENT}/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.webp`;

type Call = { method: string; url: string; authorization: string | undefined; body: { should_soft_delete?: boolean; prefixes?: string[] } | null };
type RpcCall = { data: unknown; error: { code?: string | null; message: string; details?: string | null; hint?: string | null } | null };

async function withApi(
  handler: (call: Call, response: http.ServerResponse) => void,
  run: (admin: SupabaseClient, calls: Call[]) => Promise<void>,
) {
  const calls: Call[] = [];
  const server = http.createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    const raw = Buffer.concat(chunks).toString("utf8");
    const call: Call = {
      method: request.method ?? "",
      url: request.url ?? "",
      authorization: request.headers.authorization,
      body: raw ? (JSON.parse(raw) as Call["body"]) : null,
    };
    calls.push(call);
    handler(call, response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  const admin = createClient(`http://127.0.0.1:${port}`, SERVICE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  try {
    await run(admin, calls);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
}

function json(response: http.ServerResponse, status: number, payload: unknown) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(payload));
}

function prepared(
  phase: "pending" | "finishing" | "completed" = "pending",
  ownsAuth = phase === "pending",
  attempt = 1,
  avatarPath: string | null = AVATAR,
  operationId = OPERATION_A,
): RpcCall {
  return { data: { phase, ownsAuth, attempt, avatarPath, operationId }, error: null };
}

const rpcOk = async (): Promise<RpcCall> => ({ data: { changed: true }, error: null });
const unexpected = async (): Promise<RpcCall> => { throw new Error("unexpected RPC"); };

function input(
  admin: SupabaseClient,
  operationId: string,
  overrides: Partial<{
    prepare: () => Promise<RpcCall>;
    recover: (attempt: number, diagnostic: DeletionDiagnostic) => Promise<RpcCall>;
    markUncertain: (attempt: number, diagnostic: DeletionDiagnostic) => Promise<RpcCall>;
    finish: (attempt: number) => Promise<RpcCall>;
  }> = {},
) {
  return {
    studentId: STUDENT,
    admin,
    operationId,
    prepare: overrides.prepare ?? (async () => prepared()),
    recover: overrides.recover ?? rpcOk,
    markUncertain: overrides.markUncertain ?? unexpected,
    finish: overrides.finish ?? (async () => ({ data: { recorded: true, avatarPath: AVATAR }, error: null })),
  };
}

test("one durable operation owns Auth deletion across two simultaneous requests", async () => {
  let owner: string | null = null;
  let heldResponse: http.ServerResponse | null = null;
  let cancelled = false;
  await withApi((call, response) => {
    assert.equal(call.url, `/auth/v1/admin/users/${STUDENT}`);
    heldResponse = response;
  }, async (admin, calls) => {
    const prepareFor = (operationId: string) => async () => {
      if (owner === null) {
        owner = operationId;
        return prepared("pending", true);
      }
      return prepared("pending", false);
    };
    const first = runStudentDeletion(input(admin, OPERATION_A, {
      prepare: prepareFor(OPERATION_A),
      recover: async (attempt) => {
        assert.equal(attempt, 1);
        assert.equal(owner, OPERATION_A);
        cancelled = true;
        return { data: { changed: true }, error: null };
      },
    }));
    while (heldResponse === null) await new Promise((resolve) => setTimeout(resolve, 1));

    const second = await runStudentDeletion(input(admin, OPERATION_B, {
      prepare: prepareFor(OPERATION_B),
      recover: unexpected,
      finish: unexpected,
    }));
    assert.equal(second.ok, false);
    if (!second.ok) {
      assert.equal(second.error, "deletion_pending");
      assert.equal(second.recovery, "pending");
    }
    assert.equal(calls.length, 1);
    assert.equal(cancelled, false);

    json(heldResponse, 500, { msg: "Definitive Auth refusal" });
    const firstResult = await first;
    assert.equal(firstResult.ok, false);
    if (!firstResult.ok) assert.equal(firstResult.recovery, "released");
    assert.equal(cancelled, true);
    assert.equal(calls.length, 1);
  });
});

test("an ambiguous connection failure stays pending and delayed Auth success is finished without a second delete", async () => {
  let authGone = false;
  let uncertain: DeletionDiagnostic | null = null;
  let owner = OPERATION_A;
  let authCalls = 0;
  const admin = {
    auth: { admin: { deleteUser: async () => {
      authCalls += 1;
      setTimeout(() => { authGone = true; }, 25);
      throw new Error("fetch failed: connection closed after request send");
    } } },
    storage: { from: () => ({ remove: async () => ({ error: null }) }) },
  } as unknown as SupabaseClient;
  const first = await runStudentDeletion(input(admin, OPERATION_A, {
    prepare: async () => prepared("pending", true, 1, null),
    recover: unexpected,
    markUncertain: async (attempt, diagnostic) => {
      assert.equal(attempt, 1);
      uncertain = diagnostic;
      return { data: { changed: true, phase: "pending" }, error: null };
    },
    finish: unexpected,
  }));
  assert.equal(first.ok, false);
  if (!first.ok) {
    assert.equal(first.recovery, "pending");
    assert.match(first.diagnostic?.message ?? "", /fetch failed|connection/i);
  }
  assert(uncertain);

  while (!authGone) await new Promise((resolve) => setTimeout(resolve, 2));
  owner = OPERATION_B;
  const second = await runStudentDeletion(input(admin, OPERATION_B, {
    prepare: async () => prepared("finishing", false, 1, null, OPERATION_B),
    recover: unexpected,
    markUncertain: unexpected,
    finish: async (attempt) => {
      assert.equal(attempt, 1);
      assert.equal(owner, OPERATION_B);
      return { data: { recorded: true, avatarPath: null }, error: null };
    },
  }));
  assert.equal(second.ok, true);
  assert.equal(authCalls, 1);
});

test("a definitive Auth failure preserves diagnostics and binds cancellation to its attempt", async () => {
  let recoveries = 0;
  await withApi((call, response) => json(response, 409, { msg: "Auth refused deletion", error_code: "conflict" }), async (admin) => {
    const result = await runStudentDeletion(input(admin, OPERATION_A, {
      recover: async (attempt, diagnostic) => {
        recoveries += 1;
        assert.equal(attempt, 1);
        assert.equal(diagnostic.message, "Auth refused deletion");
        return { data: { changed: true }, error: null };
      },
    }));
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.diagnostic?.code, "conflict");
      assert.equal(result.diagnostic?.details, "HTTP 409");
      assert.equal(result.recovery, "released");
    }
    assert.equal(recoveries, 1);
  });
});

test("a completion audit failure is retried by a new finishing operation", async () => {
  let authGone = false;
  let finishAttempts = 0;
  await withApi((call, response) => {
    if (call.url.startsWith("/auth/v1/admin/users/")) {
      authGone = true;
      json(response, 200, { id: STUDENT });
      return;
    }
    if (call.url.startsWith("/storage/v1/")) {
      json(response, 200, [{ name: AVATAR }]);
      return;
    }
    json(response, 404, { msg: "unexpected" });
  }, async (admin, calls) => {
    const finish = async (attempt: number): Promise<RpcCall> => {
      assert.equal(attempt, 1);
      finishAttempts += 1;
      if (finishAttempts === 1) {
        return { data: null, error: { code: "08000", message: "connection lost before audit insert", details: "audit details", hint: "retry" } };
      }
      return { data: { recorded: true, avatarPath: AVATAR }, error: null };
    };

    const first = await runStudentDeletion(input(admin, OPERATION_A, { finish }));
    assert.equal(first.ok, false);
    if (!first.ok) assert.equal(first.error, "audit_pending");
    assert.equal(authGone, true);

    const second = await runStudentDeletion(input(admin, OPERATION_B, {
      prepare: async () => prepared("finishing", false, 1, AVATAR, OPERATION_B),
      finish,
    }));
    assert.equal(second.ok, true);
    if (second.ok) assert.equal(second.storageCleanup, "removed");
    assert.equal(calls.filter((call) => call.url.startsWith("/auth/v1/")).length, 1);
  });
});

test("completed deletion retries only storage cleanup", async () => {
  let storageFails = true;
  await withApi((call, response) => {
    assert.equal(call.authorization, `Bearer ${SERVICE_KEY}`);
    assert.equal(call.url, "/storage/v1/object/student-avatars");
    if (storageFails) {
      storageFails = false;
      json(response, 500, { message: "Object removal failed" });
    } else {
      json(response, 200, [{ name: AVATAR }]);
    }
  }, async (admin, calls) => {
    const first = await runStudentDeletion(input(admin, OPERATION_A, {
      prepare: async () => prepared("completed", false),
      recover: unexpected,
      markUncertain: unexpected,
      finish: unexpected,
    }));
    const second = await runStudentDeletion(input(admin, OPERATION_B, {
      prepare: async () => prepared("completed", false),
      recover: unexpected,
      markUncertain: unexpected,
      finish: unexpected,
    }));
    assert.equal(first.ok && first.storageCleanup, "failed");
    assert.equal(second.ok && second.storageCleanup, "removed");
    assert.equal(calls.some((call) => call.url.startsWith("/auth/v1/")), false);
  });
});

test("a photo path outside the student folder is not sent to Storage", async () => {
  await withApi((_call, response) => json(response, 500, { message: "must not be called" }), async (admin, calls) => {
    const result = await runStudentDeletion(input(admin, OPERATION_A, {
      prepare: async () => prepared("completed", false, 1, "other-user/file.webp"),
      recover: unexpected,
      markUncertain: unexpected,
      finish: unexpected,
    }));
    assert.equal(result.ok, true);
    if (result.ok) assert.equal(result.storageCleanup, "failed");
    assert.equal(calls.length, 0);
  });
});
