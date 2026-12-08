// Run against the disposable Supabase stack used by the local acceptance tests.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";

const { Client } = createRequire(new URL("./local-016-ticket-reads-verify/package.json", import.meta.url))("pg");
const db = new Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55531/postgres" });
await db.connect();

async function one(sql, params) {
  return Object.values((await db.query(sql, params)).rows[0])[0];
}

async function as(id) {
  await db.query("reset role");
  await one("select set_config('request.jwt.claim.sub',$1,true)", [id]);
  await db.query("set local role authenticated");
}

try {
  await db.query("begin");
  await db.query("set local statement_timeout = '10s'");
  const browserCheck = process.env.IMPORT_WORKSPACE_BROWSER === "1";
  const email = `workspace-${randomUUID()}@example.com`;
  const password = "Local!Workspace-144-Fixture";
  let owner;
  if (browserCheck) {
    const key = process.env.IMPORT_WORKSPACE_SERVICE_KEY;
    assert.ok(key, "A disposable local service key is required to create the browser fixture");
    const response = await fetch("http://127.0.0.1:55530/auth/v1/admin/users", {
      method: "POST",
      headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { full_name: "Workspace Fixture" } }),
    });
    assert.ok(response.ok);
    owner = (await response.json()).id;
    await db.query("update public.profiles set role='admin',is_active=true where id=$1",[owner]);
    await db.query("select public.admin_bootstrap_membership($1,'super_admin')",[owner]);
  } else {
    owner = await one("select user_id from public.admin_memberships where level='super_admin' and status='active' limit 1");
  }
  const student = await one("select id from public.profiles where role='student' and is_active limit 1");
  const paper = await one("select id from public.exam_papers limit 1");
  assert.ok(owner && student && paper, "Disposable fixtures must include an active marker, student and paper");
  const token = randomUUID();
  const group = randomUUID();
  const ids = [];
  for (let i = 0; i < 72; i++) {
    const filename = i === 0 ? `${token} archive of early work` : `${token} document ${i}`;
    const digest = createHash("sha256").update(filename).digest("hex");
    ids.push(await one(`insert into public.import_batches
      (created_by,status,source_filename,source_bytes,source_sha256,exam_paper_id,import_group_id,created_at,updated_at)
      values ($1,$2,$3,8,$4,$5,$6,now()-interval '10 days'+make_interval(hours => $7),now()-interval '10 days'+make_interval(hours => $7))
      returning id`, [owner, i === 71 ? "abandoned" : "uploaded", filename, digest, i === 1 ? paper : null, [1, 2].includes(i) ? group : null, i]));
  }
  const page = (search, pageNumber = 1, archived = false, paperId = null) => one(
    "select public.admin_import_workspace_page($1,$2,null,null,null,$3,$4)", [archived,search,paperId,pageNumber],
  );
  const sizedPage = (size, pageNumber = 1) => one(
    "select public.admin_import_workspace_page(false,$1,null,null,null,null,$2,$3)", [token,pageNumber,size],
  );
  await as(owner);
  const first = await page(token);
  assert.equal(first.total,70);
  assert.equal(first.workspaces.length,5);
  assert.equal((await page(token,14)).workspaces.length,5);
  for (const size of [5, 10, 20]) {
    const first = await sizedPage(size);
    const next = await sizedPage(size, 2);
    assert.equal(first.total, 70);
    assert.equal(first.workspaces.length, size);
    assert.equal(next.workspaces.length, size);
    assert.ok(first.workspaces.every((row) => row.updatedAt && !next.workspaces.some((other) => row.id === other.id)));
  }
  assert.equal((await sizedPage(200)).workspaces.length, 5);
  assert.deepEqual((await page(token+" archive of early work")).workspaces[0].batchIds,[ids[0]]);
  const linked = (await page(token,1,false,paper)).workspaces.find((entry)=>entry.batchIds.includes(ids[1]));
  assert.deepEqual(new Set(linked.batchIds.filter((id) => ids.includes(id))),new Set([ids[1],ids[2]]));
  assert.deepEqual((await page(token,1,true)).workspaces[0].batchIds,[ids[71]]);
  await db.query("reset role");
  await db.query("update public.import_batches set updated_at=clock_timestamp() where id=$1",[ids[0]]);
  await as(owner);
  assert.ok((await page(token)).workspaces[0].batchIds.includes(ids[0]));
  await as(student);
  assert.deepEqual(await page(token),{total:0,workspaces:[]});
  console.log("PASS: 72 documents, paper-group identity, older search, archive filtering, latest activity, stable page size, student isolation");
  if (browserCheck) {
    await db.query("commit");
    const { chromium } = createRequire(new URL("./local-023-browser/package.json", import.meta.url))("playwright-core");
    const browser = await chromium.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true });
    try {
      const tab = await browser.newPage();
      const base = "http://127.0.0.1:3114";
      await tab.goto(base + "/admin/login");
      await tab.locator('input[type="email"]').fill(email);
      await tab.locator('input[type="password"]').fill(password);
      await tab.locator('button[type="submit"]').click();
      await tab.waitForURL("**/admin/dashboard");
      await tab.goto(base + "/admin/questions/import?q=" + token);
      const rows = tab.getByTestId("import-workspace-row");
      await rows.first().waitFor();
      assert.equal(await rows.count(),5);
      await tab.getByRole("link", { name: "Next", exact: true }).click();
      await tab.waitForURL("**/admin/questions/import?*page=2");
      const search = tab.getByRole("textbox", { name: "Search imports" });
      const slow = (url) => url.searchParams.get("q") === token + " slower";
      let releaseSlow;
      const waitForRelease = new Promise((resolve) => { releaseSlow = resolve; });
      await tab.route(slow, async (route) => {
        await waitForRelease;
        await route.continue().catch(() => {});
      });
      await search.fill(token + " slower");
      await tab.getByRole("progressbar", { name: "Loading imports" }).waitFor();
      assert.equal(await rows.count(),5);
      await search.fill(token + " archive of early work");
      await tab.waitForURL((url) => !url.searchParams.has("page") && url.searchParams.get("q")?.includes("early work"));
      await rows.first().waitFor();
      releaseSlow();
      await tab.unroute(slow, undefined);
      assert.equal(await rows.count(),1);
      await tab.getByRole("button", { name: "Select", exact: true }).click();
      await tab.getByRole("checkbox", { name: "Select all on this page" }).check({ timeout: 8000 }).catch(async (error) => {
        console.log("Workspace page controls:", await tab.locator("main input").evaluateAll((inputs) =>
          inputs.map((input) => ({ type: input.type, label: input.getAttribute("aria-label") }))));
        throw error;
      });
      await tab.getByRole("button", { name: "Archive import", exact: true }).click();
      await tab.getByRole("dialog").getByRole("button", { name: "Archive import", exact: true }).click();
      await tab.getByText("No workspaces match these filters.").waitFor();
      await tab.getByText("Archived", { exact: true }).click();
      await rows.first().waitFor();
      await tab.getByRole("button", { name: "Select", exact: true }).click();
      await tab.getByRole("checkbox", { name: "Select all on this page" }).check();
      await tab.getByRole("button", { name: "Restore import", exact: true }).click();
      await tab.getByRole("dialog").getByRole("button", { name: "Restore import", exact: true }).click();
      await tab.getByText("No workspaces match these filters.").waitFor();
      assert.equal(await one("select status from public.import_batches where id=$1",[ids[0]]),"uploaded");
      console.log("PASS: Chrome admin search, pagination, select all, archive, restore");
    } finally {
      await browser.close();
    }
  }
} finally {
  await db.query("rollback");
  await db.end();
}
