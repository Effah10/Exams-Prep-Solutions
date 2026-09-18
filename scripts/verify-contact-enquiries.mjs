#!/usr/bin/env node

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { createClient } from "@supabase/supabase-js";

const rootDir = join(dirname(fileURLToPath(import.meta.url)), "..");
loadEnvFile(join(rootDir, ".env.local"));

const LABEL = "VERIFY-CONTACT-20260918";
const EMAIL_LIMIT = 3;
const results = [];

await main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});

async function main() {
  const url = requiredEnv("NEXT_PUBLIC_SUPABASE_URL");
  const anonKey = requiredEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY");
  const serviceKey = requiredEnv("SUPABASE_SERVICE_ROLE_KEY");

  const admin = createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const anon = createClient(url, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const submissionId = randomUUID();
  const reference = `EPS-${randomBytes(4).toString("hex").toUpperCase()}`;
  const enquiry = {
    reference,
    client_submission_id: submissionId,
    full_name: `${LABEL} Durable Save`,
    email: "verify.contact.durable@example.test",
    topic: "general",
    message: `${LABEL}: durable enquiry saving. Safe to delete after review.`,
    locale: "en",
    user_id: null,
  };

  const tableProbe = await admin.from("contact_enquiries").select("id").limit(1);
  record(
    "table_exists",
    !tableProbe.error,
    tableProbe.error ? tableProbe.error.message : "contact_enquiries is readable with the service role",
  );

  if (tableProbe.error) {
    printResults();
    process.exitCode = 1;
    return;
  }

  const inserted = await admin.from("contact_enquiries").insert(enquiry).select("id, reference, created_at").maybeSingle();
  record(
    "durable_insert",
    Boolean(inserted.data?.reference) && inserted.data.reference === reference,
    inserted.error?.message ?? `saved ${inserted.data?.reference}`,
  );

  const persisted = await admin
    .from("contact_enquiries")
    .select("id, reference, full_name, email, topic, message, client_submission_id")
    .eq("client_submission_id", submissionId)
    .maybeSingle();

  const durable =
    persisted.data?.full_name === enquiry.full_name &&
    persisted.data?.email === enquiry.email &&
    persisted.data?.message === enquiry.message &&
    /^EPS-[A-Z0-9]{6,12}$/.test(persisted.data?.reference ?? "");

  record(
    "durable_select",
    durable,
    durable ? `row ${persisted.data.id} reference ${persisted.data.reference}` : persisted.error?.message ?? "row missing",
  );

  const replay = await admin
    .from("contact_enquiries")
    .insert({ ...enquiry, reference: `EPS-${randomBytes(4).toString("hex").toUpperCase()}` })
    .select("reference")
    .maybeSingle();

  const replayConflict = replay.error?.code === "23505";
  const existing = await admin
    .from("contact_enquiries")
    .select("reference")
    .eq("client_submission_id", submissionId)
    .maybeSingle();

  record(
    "idempotent_reference",
    replayConflict && existing.data?.reference === reference,
    replayConflict
      ? `unique client_submission_id kept ${existing.data?.reference}`
      : replay.error?.message ?? "second insert unexpectedly succeeded",
  );

  const rateKey = hashKey(`${LABEL}:rate-limit:${randomUUID()}`);
  const rpcHits = [];

  for (let i = 0; i < EMAIL_LIMIT + 1; i += 1) {
    const { data, error } = await admin.rpc("consume_contact_enquiry_rate_limit", {
      p_key_hash: rateKey,
      p_limit: EMAIL_LIMIT,
      p_window_seconds: 3600,
    });
    rpcHits.push({ allowed: data, error: error?.message ?? null });
  }

  const rateOk =
    rpcHits.slice(0, EMAIL_LIMIT).every((hit) => hit.allowed === true && !hit.error) &&
    rpcHits[EMAIL_LIMIT]?.allowed === false &&
    !rpcHits[EMAIL_LIMIT]?.error;

  record(
    "database_rate_limit",
    rateOk,
    `hits=${JSON.stringify(rpcHits.map((hit) => hit.allowed))}`,
  );

  const anonRpc = await anon.rpc("consume_contact_enquiry_rate_limit", {
    p_key_hash: rateKey,
    p_limit: EMAIL_LIMIT,
    p_window_seconds: 3600,
  });
  record(
    "anon_rpc_denied",
    Boolean(anonRpc.error),
    anonRpc.error?.message ?? "anon unexpectedly executed the rate-limit RPC",
  );

  const anonSelect = await anon.from("contact_enquiries").select("id, reference, email");
  const anonSelectDenied = (anonSelect.data?.length ?? 0) === 0;
  record(
    "anon_select_denied",
    anonSelectDenied,
    anonSelect.error?.message ?? `anon rows=${anonSelect.data?.length ?? 0}`,
  );

  const anonInsert = await anon.from("contact_enquiries").insert({
    ...enquiry,
    reference: `EPS-${randomBytes(4).toString("hex").toUpperCase()}`,
    client_submission_id: randomUUID(),
    full_name: `${LABEL} Anon Insert`,
    email: "verify.contact.anon@example.test",
  });
  record(
    "anon_insert_denied",
    Boolean(anonInsert.error),
    anonInsert.error?.message ?? "anon unexpectedly inserted a contact enquiry",
  );

  const studentPassword = `St-${randomBytes(9).toString("base64url")}`;
  const adminPassword = `Ad-${randomBytes(9).toString("base64url")}`;
  const studentEmail = `verify.contact.student.${Date.now()}@example.test`;
  const adminEmail = `verify.contact.admin.${Date.now()}@example.test`;

  const studentUser = await admin.auth.admin.createUser({
    email: studentEmail,
    password: studentPassword,
    email_confirm: true,
    user_metadata: { full_name: `${LABEL} Student` },
  });
  const adminUser = await admin.auth.admin.createUser({
    email: adminEmail,
    password: adminPassword,
    email_confirm: true,
    user_metadata: { full_name: `${LABEL} Admin` },
  });

  record("student_user_created", Boolean(studentUser.data.user?.id), studentUser.error?.message ?? studentEmail);
  record("admin_user_created", Boolean(adminUser.data.user?.id), adminUser.error?.message ?? adminEmail);

  try {
    if (adminUser.data.user?.id) {
      const promoted = await admin.from("profiles").update({ role: "admin", is_active: true }).eq("id", adminUser.data.user.id);
      record("admin_profile_promoted", !promoted.error, promoted.error?.message ?? "role=admin");
    }

    const studentClient = createClient(url, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const adminClient = createClient(url, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const studentSession = await studentClient.auth.signInWithPassword({
      email: studentEmail,
      password: studentPassword,
    });
    const adminSession = await adminClient.auth.signInWithPassword({
      email: adminEmail,
      password: adminPassword,
    });

    record("student_signed_in", Boolean(studentSession.data.session), studentSession.error?.message ?? "student JWT issued");
    record("admin_signed_in", Boolean(adminSession.data.session), adminSession.error?.message ?? "admin JWT issued");

    const studentSelect = await studentClient.from("contact_enquiries").select("id, reference, email");
    record(
      "student_select_denied",
      !studentSelect.error && (studentSelect.data?.length ?? 0) === 0,
      studentSelect.error?.message ?? `student rows=${studentSelect.data?.length ?? 0}`,
    );

    const studentInsert = await studentClient.from("contact_enquiries").insert({
      ...enquiry,
      reference: `EPS-${randomBytes(4).toString("hex").toUpperCase()}`,
      client_submission_id: randomUUID(),
      full_name: `${LABEL} Student Insert`,
      email: "verify.contact.student.insert@example.test",
    });
    record(
      "student_insert_denied",
      Boolean(studentInsert.error),
      studentInsert.error?.message ?? "student unexpectedly inserted a contact enquiry",
    );

    const adminSelect = await adminClient
      .from("contact_enquiries")
      .select("id, reference, full_name, email")
      .eq("client_submission_id", submissionId)
      .maybeSingle();

    record(
      "admin_select_allowed",
      adminSelect.data?.reference === reference && adminSelect.data?.full_name === enquiry.full_name,
      adminSelect.error?.message ?? `admin read ${adminSelect.data?.reference}`,
    );

    const adminUpdate = await adminClient
      .from("contact_enquiries")
      .update({ message: `${LABEL} admin rewrite` })
      .eq("client_submission_id", submissionId)
      .select("id");
    record(
      "admin_update_denied",
      Boolean(adminUpdate.error) || (adminUpdate.data?.length ?? 0) === 0,
      adminUpdate.error?.message ?? `admin updated rows=${adminUpdate.data?.length ?? 0}`,
    );
  } finally {
    if (studentUser.data.user?.id) {
      await admin.auth.admin.deleteUser(studentUser.data.user.id);
    }
    if (adminUser.data.user?.id) {
      await admin.auth.admin.deleteUser(adminUser.data.user.id);
    }
  }

  printResults();

  if (results.some((item) => !item.pass)) {
    process.exitCode = 1;
  }
}

function record(name, pass, detail) {
  results.push({ name, pass: Boolean(pass), detail });
}

function printResults() {
  for (const item of results) {
    console.log(`${item.pass ? "PASS" : "FAIL"}  ${item.name}  ${item.detail}`);
  }
}

function hashKey(value) {
  return createHash("sha256").update(value).digest("hex");
}

function loadEnvFile(filePath) {
  try {
    for (const line of readFileSync(filePath, "utf8").split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) {
        continue;
      }
      const separator = trimmed.indexOf("=");
      if (separator === -1) {
        continue;
      }
      const key = trimmed.slice(0, separator).trim();
      const value = trimmed.slice(separator + 1).trim();
      process.env[key] = value;
    }
  } catch {
    /* optional */
  }
}

function requiredEnv(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is missing.`);
  }
  return value;
}
