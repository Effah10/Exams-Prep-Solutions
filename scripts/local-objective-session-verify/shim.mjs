/**
 * Minimal local stand-in for the Supabase Auth and PostgREST endpoints the student session pages use, backed by the
 * persistent isolated Postgres from fixture.mjs. Every call waits a configurable latency to model the network round trip
 * to the hosted project, so request counts translate into measurable delay. Faults can be injected per RPC.
 *
 *   node scripts/local-objective-session-verify/shim.mjs [--reset]
 *
 * Control endpoints (local only): POST /__control, GET /__log, POST /__shutdown.
 */
import http from "node:http";
import { DB_NAME, DB_PORT, pg, startDatabase } from "./fixture.mjs";

export const SHIM_PORT = Number(process.env.EPS_OBJ_SHIM_PORT ?? 54491);
export const SERVICE_KEY = "local-shim-service-key";

const state = {
  latencyMs: Number(process.env.EPS_OBJ_SHIM_LATENCY_MS ?? 150),
  faults: [],
  log: [],
  seq: 0,
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const identifier = /^[a-z_][a-z0-9_]*$/;

function decodeToken(header) {
  const token = /^Bearer\s+(.+)$/i.exec(header ?? "")?.[1];
  if (!token) return { role: "anon" };
  if (token === SERVICE_KEY) return { role: "service_role" };
  const parts = token.split(".");
  if (parts.length !== 3) return { role: "anon" };
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    if (payload.iss !== "eps-local-shim" || typeof payload.sub !== "string") return { role: "anon", invalid: true };
    return { role: "authenticated", sub: payload.sub, email: payload.email, name: payload.name };
  } catch {
    return { role: "anon", invalid: true };
  }
}

function send(res, status, body, headers = {}) {
  const text = body === undefined ? "" : typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", ...headers });
  res.end(text);
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? JSON.parse(text) : {};
}

function takeFault(name) {
  const index = state.faults.findIndex((fault) => fault.fn === name && fault.times > 0);
  if (index < 0) return null;
  const fault = state.faults[index];
  fault.times -= 1;
  return fault;
}

const pool = new pg.Pool({ host: "127.0.0.1", port: DB_PORT, user: "postgres", password: "postgres", database: DB_NAME, max: 24 });
const returnShape = new Map();

async function functionShape(name) {
  if (returnShape.has(name)) return returnShape.get(name);
  const { rows } = await pool.query(
    `select p.proretset as set, t.typtype as kind from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     join pg_type t on t.oid = p.prorettype where n.nspname = 'public' and p.proname = $1 limit 1`,
    [name],
  );
  const shape = rows[0] ? { exists: true, set: rows[0].set || rows[0].kind === "c" } : { exists: false };
  returnShape.set(name, shape);
  return shape;
}

async function runAs(identity, sql, params) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', $2, true)", [
      identity.sub ?? "",
      identity.role,
    ]);
    await client.query(`set local role ${identity.role}`);
    const result = await client.query(sql, params);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

function pgError(res, error) {
  const status = error.code === "42501" ? 403 : error.code === "42883" ? 404 : 400;
  send(res, status, { code: error.code ?? "PGRST000", message: error.message, details: error.detail ?? null, hint: error.hint ?? null });
}

async function handleRpc(req, res, name, identity, entry) {
  if (!identifier.test(name)) return send(res, 404, { code: "PGRST202", message: "unknown function" });
  const args = await readBody(req);
  entry.args = summariseArgs(args);
  const fault = takeFault(name);
  if (fault?.delayMs) await sleep(fault.delayMs);
  if (fault?.mode === "error") return send(res, fault.status ?? 503, { code: "PGRST000", message: "local shim injected failure" });
  const shape = await functionShape(name);
  if (!shape.exists) return send(res, 404, { code: "PGRST202", message: `function public.${name} not found` });
  const keys = Object.keys(args).filter((key) => identifier.test(key));
  const params = keys.map((key) => {
    const value = args[key];
    return value !== null && typeof value === "object" && !Array.isArray(value) ? JSON.stringify(value) : value;
  });
  const call = `public.${name}(${keys.map((key, index) => `${key} => $${index + 1}`).join(", ")})`;
  try {
    const result = await runAs(identity, shape.set ? `select * from ${call}` : `select ${call} as r`, params);
    const body = shape.set ? result.rows : result.rows[0]?.r ?? null;
    entry.result = summariseResult(body);
    send(res, 200, body);
  } catch (error) {
    entry.error = error.message;
    pgError(res, error);
  }
}

function summariseArgs(args) {
  const out = {};
  for (const [key, value] of Object.entries(args)) {
    if (/revision|option|question|attempt/i.test(key)) out[key] = typeof value === "string" ? value.slice(-6) : value;
  }
  return out;
}

function summariseResult(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return undefined;
  const pick = {};
  for (const key of ["ok", "closed", "ignoredStale", "alreadyChecked", "selectionRevision", "status", "reason"]) if (key in body) pick[key] = body[key];
  if (body.selection?.optionId) pick.optionId = String(body.selection.optionId).slice(-6);
  return pick;
}

function parseFilter(column, raw) {
  if (!identifier.test(column)) return null;
  const negate = raw.startsWith("not.");
  const value = negate ? raw.slice(4) : raw;
  const dot = value.indexOf(".");
  if (dot < 0) return null;
  const op = value.slice(0, dot);
  const operand = value.slice(dot + 1);
  const ops = { eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=" };
  if (ops[op]) return { sql: (n) => `${negate ? "not " : ""}"${column}" ${ops[op]} $${n}`, params: [operand] };
  if (op === "is" && ["null", "true", "false"].includes(operand))
    return { sql: () => `"${column}" is ${negate ? "not " : ""}${operand}`, params: [] };
  if (op === "in" && operand.startsWith("(") && operand.endsWith(")")) {
    const list = operand.slice(1, -1).split(",").filter(Boolean).map((item) => item.replace(/^"|"$/g, ""));
    return { sql: (n) => `${negate ? "not " : ""}"${column}"::text = any($${n}::text[])`, params: [list] };
  }
  return null;
}

async function handleTable(req, res, url, table, identity, entry) {
  const wantsObject = (req.headers.accept ?? "").includes("vnd.pgrst.object");
  const prefer = String(req.headers.prefer ?? "");
  if (req.method !== "GET" && req.method !== "HEAD") {
    entry.unsupported = `write ${req.method}`;
    return send(res, 201, wantsObject ? {} : []);
  }
  const select = url.searchParams.get("select") ?? "*";
  const columns = select === "*" ? ["*"] : select.split(",").map((part) => part.trim());
  const plain = columns.every((column) => column === "*" || identifier.test(column));
  const where = [];
  const params = [];
  let supported = identifier.test(table) && plain;
  for (const [key, raw] of url.searchParams) {
    if (["select", "order", "limit", "offset"].includes(key)) continue;
    const filter = parseFilter(key, raw);
    if (!filter) {
      supported = false;
      break;
    }
    where.push(filter.sql(params.length + 1));
    params.push(...filter.params);
  }
  if (!supported) {
    entry.unsupported = `${table}?${url.searchParams.toString().slice(0, 120)}`;
    if (wantsObject) return send(res, 406, { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" });
    return send(res, 200, [], { "content-range": "*/0" });
  }
  const order = url.searchParams.get("order");
  const orderSql = order
    ? ` order by ${order
        .split(",")
        .map((part) => {
          const [column, direction] = part.split(".");
          return identifier.test(column) ? `"${column}" ${direction === "desc" ? "desc" : "asc"}` : "1";
        })
        .join(", ")}`
    : "";
  const limit = Number(url.searchParams.get("limit"));
  const limitSql = Number.isFinite(limit) && limit > 0 ? ` limit ${Math.floor(limit)}` : "";
  const list = columns.map((column) => (column === "*" ? "*" : `"${column}"`)).join(", ");
  const whereSql = where.length ? ` where ${where.join(" and ")}` : "";
  try {
    const headers = {};
    if (prefer.includes("count=")) {
      const counted = await runAs(identity, `select count(*)::int as n from public."${table}"${whereSql}`, params);
      headers["content-range"] = `*/${counted.rows[0].n}`;
    }
    if (req.method === "HEAD") return send(res, 200, undefined, headers);
    const result = await runAs(identity, `select ${list} from public."${table}"${whereSql}${orderSql}${limitSql}`, params);
    if (wantsObject) {
      if (result.rows.length !== 1) return send(res, 406, { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" });
      return send(res, 200, result.rows[0], headers);
    }
    send(res, 200, result.rows, headers);
  } catch (error) {
    entry.error = error.message;
    pgError(res, error);
  }
}

async function handle(req, res) {
  const url = new URL(req.url, `http://localhost:${SHIM_PORT}`);
  if (url.pathname === "/__log") return send(res, 200, state.log);
  if (url.pathname === "/__control" && req.method === "POST") {
    const body = await readBody(req);
    if (typeof body.latencyMs === "number") state.latencyMs = body.latencyMs;
    if (Array.isArray(body.faults)) state.faults = body.faults.map((fault) => ({ times: 1, ...fault }));
    if (body.resetLog) state.log = [];
    return send(res, 200, { latencyMs: state.latencyMs, faults: state.faults });
  }
  if (url.pathname === "/__shutdown" && req.method === "POST") {
    send(res, 200, { ok: true });
    setTimeout(() => shutdown(0), 50);
    return;
  }

  const identity = decodeToken(req.headers.authorization);
  const entry = { id: ++state.seq, method: req.method, path: url.pathname, role: identity.role, start: Date.now() };
  state.log.push(entry);
  res.on("finish", () => {
    entry.end = Date.now();
    entry.ms = entry.end - entry.start;
    entry.status = res.statusCode;
  });
  await sleep(state.latencyMs);

  if (url.pathname === "/auth/v1/user") {
    entry.kind = "auth.getUser";
    if (identity.role !== "authenticated") return send(res, 401, { code: 401, error_code: "bad_jwt", msg: "invalid JWT" });
    return send(res, 200, {
      id: identity.sub,
      aud: "authenticated",
      role: "authenticated",
      email: identity.email,
      app_metadata: { provider: "email", providers: ["email"] },
      user_metadata: { full_name: identity.name },
      created_at: "2026-01-01T00:00:00.000Z",
    });
  }
  if (url.pathname.startsWith("/auth/v1/")) {
    entry.kind = "auth.other";
    return send(res, 400, { code: 400, error_code: "unsupported", msg: "not supported by the local shim" });
  }
  const rpcMatch = /^\/rest\/v1\/rpc\/([^/]+)$/.exec(url.pathname);
  if (rpcMatch) {
    entry.kind = "rpc";
    entry.name = rpcMatch[1];
    return handleRpc(req, res, rpcMatch[1], identity, entry);
  }
  const tableMatch = /^\/rest\/v1\/([^/]+)$/.exec(url.pathname);
  if (tableMatch) {
    entry.kind = "table";
    entry.name = tableMatch[1];
    return handleTable(req, res, url, tableMatch[1], identity, entry);
  }
  entry.kind = "other";
  send(res, 404, { message: "not found in local shim" });
}

let postgres;
let server;
async function shutdown(code) {
  server?.close();
  await pool.end().catch(() => {});
  await postgres?.stop().catch(() => {});
  process.exit(code);
}

postgres = await startDatabase({ reset: process.argv.includes("--reset") });
server = http.createServer((req, res) => {
  handle(req, res).catch((error) => {
    if (!res.headersSent) send(res, 500, { message: error.message });
  });
});
server.listen(SHIM_PORT, "127.0.0.1", () => console.log(`SHIM_READY http://localhost:${SHIM_PORT} (latency ${state.latencyMs} ms)`));
process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
