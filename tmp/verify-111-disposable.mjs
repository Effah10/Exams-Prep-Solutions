/**
 * LOCAL ONLY. Clone postgres → tip at 109 → apply 110→113 → exercise MIME/marker/replace checks.
 * Drops the disposable database afterward. No hosted changes.
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const adminUrl = "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const dbName = `eps_111check_${Date.now()}`;
const container = "supabase_db_eps-local-isolated";
const chain = [
  "20261115240000_110_unsupported_paragraph_resolution.sql",
  "20261115250000_111_unsupported_replacement_asset_guards.sql",
  "20261116120000_112_theory_link_existing_and_import_archive.sql",
  "20261124120000_113_theory_bank_reuse_full_validation.sql",
];
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

function psql(database, sql, user = "supabase_admin") {
  const result = spawnSync(
    "docker",
    ["exec", "-i", container, "psql", "-U", user, "-d", database, "-v", "ON_ERROR_STOP=1", "-q"],
    { input: Buffer.from(sql, "utf8"), maxBuffer: 64 * 1024 * 1024 },
  );
  if (result.status !== 0) {
    const err = (result.stderr || result.stdout || Buffer.from("")).toString("utf8");
    throw new Error(err.slice(-3000) || `psql exit ${result.status}`);
  }
  return (result.stdout || Buffer.from("")).toString("utf8");
}

function psqlFile(database, filePath) {
  psql(database, fs.readFileSync(filePath, "utf8"));
}

function dbUrl(name) {
  return `postgresql://postgres:postgres@127.0.0.1:55431/${name}`;
}

function asTimestamptz(value) {
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

const report = {
  dbName,
  fromCommit: null,
  migrationOrder: chain.map((n) => n.replace(/\.sql$/, "")),
  checks: {},
  ok: false,
};

let admin = null;

try {
  const clientServices = [
    "supabase_rest_eps-local-isolated",
    "supabase_studio_eps-local-isolated",
    "supabase_pg_meta_eps-local-isolated",
    "supabase_storage_eps-local-isolated",
    "supabase_realtime_eps-local-isolated",
    "supabase_auth_eps-local-isolated",
    "supabase_kong_eps-local-isolated",
    "supabase_analytics_eps-local-isolated",
    "supabase_vector_eps-local-isolated",
  ];
  console.log(`CREATE DATABASE ${dbName} TEMPLATE postgres`);
  spawnSync("docker", ["stop", ...clientServices], { maxBuffer: 4 * 1024 * 1024 });
  try {
    const clone = spawnSync(
      "docker",
      [
        "exec",
        container,
        "psql",
        "-U",
        "supabase_admin",
        "-d",
        "postgres",
        "-c",
        "select pg_terminate_backend(pid) from pg_stat_activity where datname = 'postgres' and pid <> pg_backend_pid();",
        "-c",
        `create database ${dbName} template postgres;`,
      ],
      { maxBuffer: 4 * 1024 * 1024 },
    );
    if (clone.status !== 0) {
      throw new Error(
        `clone failed: ${(clone.stderr || clone.stdout || Buffer.from("")).toString("utf8").slice(-2000)}`,
      );
    }
  } finally {
    spawnSync("docker", ["start", ...clientServices], { maxBuffer: 4 * 1024 * 1024 });
    // Give API containers a moment before opening app connections.
    spawnSync(process.platform === "win32" ? "powershell" : "sleep", process.platform === "win32" ? ["-Command", "Start-Sleep -Seconds 3"] : ["3"]);
  }

  admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();

  // Tip at 109: drop return-type-sensitive validate, clear 110–113 migration rows, re-apply chain.
  psql(
    dbName,
    `
    drop function if exists public.import_validate_unsupported_replacement_asset(uuid, uuid, jsonb);
    delete from supabase_migrations.schema_migrations
      where version in ('20261115240000','20261115250000','20261116120000','20261124120000');
  `,
  );

  for (const name of chain) {
    console.log(`APPLY ${name}`);
    psqlFile(dbName, path.join(root, "supabase", "migrations", name));
    psql(
      dbName,
      `insert into supabase_migrations.schema_migrations(version) values ('${name.slice(0, 14)}') on conflict do nothing;`,
    );
  }

  const tip = psql(
    dbName,
    `select version from supabase_migrations.schema_migrations where version >= '20261115240000' order by version;`,
  ).trim();
  report.applied = tip.split(/\s+/).filter(Boolean);

  const client = new pg.Client({ connectionString: dbUrl(dbName) });
  await client.connect();

  try {
    // Prefer a non-saved theory item; else reopen a saved theory item on the disposable clone.
    let item = (
      await client.query(`
        select i.id, i.batch_id, i.updated_at, i.working, i.warnings, i.resolved_warnings,
               i.review_state, i.item_kind, b.created_by as uid
        from public.import_batch_items i
        join public.import_batches b on b.id = i.batch_id
        where i.item_kind = 'theory'
          and i.review_state is distinct from 'saved'
        order by i.updated_at desc nulls last
        limit 1
      `)
    ).rows[0];

    if (!item) {
      item = (
        await client.query(`
          select i.id, i.batch_id, i.updated_at, i.working, i.warnings, i.resolved_warnings,
                 i.review_state, i.item_kind, b.created_by as uid
          from public.import_batch_items i
          join public.import_batches b on b.id = i.batch_id
          where i.item_kind = 'theory'
          order by i.updated_at desc nulls last
          limit 1
        `)
      ).rows[0];
    }
    if (!item) throw new Error("no theory import item in disposable DB");

    const batchId = item.batch_id;
    const uid = item.uid;
    const paragraph = 9001;
    const itemId = item.id;

    // Session-scoped claims so auth.uid() survives across autocommit statements.
    await client.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid]);
    await client.query(`select set_config('request.jwt.claim.role', 'authenticated', false)`);

    // Ensure warning + unrelated figure with a similar-looking path exist on the item.
    const prefix = `${batchId}/assets/${itemId}/`;
    const unrelatedExact = `${prefix}fig.png-extra.png`;
    const firstPath = `${prefix}replace-a.png`;
    const secondPath = `${prefix}replace-b.png`;
    const trapPath = `${prefix}mime-trap.png`;
    const similarVictimPath = `${prefix}fig.png`; // prefix of unrelatedExact when using position()

    await client.query("begin");
    try {
      await client.query(`select public.theory_import_open_write()`);
      await client.query(
        `
        update public.import_batch_items
        set
          warnings = jsonb_build_array(jsonb_build_object(
            'code', 'unsupported_content',
            'severity', 'error',
            'message', 'Unsupported content in paragraph ${paragraph}',
            'paragraphs', jsonb_build_array(${paragraph})
          )),
          resolved_warnings = coalesce(
            (
              select jsonb_agg(to_jsonb(x))
              from jsonb_array_elements_text(coalesce(resolved_warnings, '[]'::jsonb)) x
              where x is distinct from 'unsupported_content:${paragraph}'
            ),
            '[]'::jsonb
          ),
          working = jsonb_set(
            jsonb_set(
              coalesce(working, '{}'::jsonb),
              '{prompt}',
              to_jsonb(
                trim(both E'\n' from coalesce(working ->> 'prompt', 'Stem'))
                || E'\n\n![Unrelated](eps-asset:${unrelatedExact})'
              ),
              true
            ),
            '{assets}',
            (
              select coalesce(jsonb_agg(elem), '[]'::jsonb)
              from jsonb_array_elements(coalesce(working -> 'assets', '[]'::jsonb)) elem
              where coalesce((elem ->> 'paragraph')::int, -1) is distinct from ${paragraph}
                and coalesce(elem ->> 'storagePath', '') is distinct from '${unrelatedExact}'
            ) || jsonb_build_array(jsonb_build_object(
              'id', 'unrelated-fig',
              'paragraph', 1,
              'role', 'question',
              'alt', 'Unrelated',
              'mime', 'image/png',
              'storagePath', '${unrelatedExact}',
              'staffReplacement', true
            )),
            true
          ),
          review_state = case when review_state = 'saved' then 'pending' else review_state end,
          updated_at = now()
        where id = $1
      `,
        [itemId],
      );
      await client.query("commit");
    } catch (error) {
      await client.query("rollback");
      throw error;
    }

    const before = (
      await client.query(
        `select id, updated_at::text as updated_at, working, warnings, resolved_warnings from public.import_batch_items where id = $1`,
        [itemId],
      )
    ).rows[0];

    // Seed storage objects (metadata only — enough for validate).
    async function upsertObject(name, mime) {
      const existing = await client.query(
        `select id from storage.objects where bucket_id = 'question-imports' and name = $1 and archived_at is null limit 1`,
        [name],
      );
      if (existing.rows[0]) {
        await client.query(`update storage.objects set metadata = jsonb_build_object('mimetype', $2, 'size', $3, 'cacheControl', '3600') where id = $1`, [
          existing.rows[0].id,
          mime,
          PNG.length,
        ]);
      } else {
        await client.query(
          `
          insert into storage.objects (id, bucket_id, name, owner, metadata, version, owner_id)
          values (
            gen_random_uuid(),
            'question-imports',
            $1,
            $2::uuid,
            jsonb_build_object('mimetype', $3::text, 'size', $4::int, 'cacheControl', '3600'),
            gen_random_uuid()::text,
            $5::text
          )
        `,
          [name, uid, mime, PNG.length, String(uid)],
        );
      }
    }

    console.log("seed storage objects");
    await upsertObject(trapPath, "application/octet-stream");
    await upsertObject(firstPath, "image/png");
    await upsertObject(secondPath, "image/png");
    await upsertObject(unrelatedExact, "image/png");
    await upsertObject(similarVictimPath, "image/png");

    // --- Check 1: reject octet-stream when caller claims image/png; leave item unchanged ---
    let mimeRejected = false;
    let mimeError = null;
    try {
      console.log("mime reject attach", { itemId, updated_at: before.updated_at, trapPath });
      await client.query(
        `select public.admin_attach_import_unsupported_replacement($1::uuid, $2::timestamptz, $3::int, $4::jsonb, true)`,
        [
          itemId,
          before.updated_at,
          paragraph,
          JSON.stringify({
            id: "mime-trap",
            paragraph,
            role: "question",
            alt: "Trap",
            mime: "image/png",
            sourcePath: "trap.png",
            storagePath: trapPath,
            recovered: false,
            staffReplacement: true,
          }),
        ],
      );
    } catch (error) {
      mimeRejected = String(error.message || error).includes("IMPORT_ASSET_MIME");
      mimeError = String(error.message || error).slice(0, 200);
      if (!mimeRejected) {
        console.log("non-mime attach error:", mimeError);
      }
    }
    const afterReject = (
      await client.query(
        `select updated_at::text as updated_at, working, resolved_warnings, warnings from public.import_batch_items where id = $1`,
        [itemId],
      )
    ).rows[0];
    report.checks.mimeReject = {
      rejected: mimeRejected,
      error: mimeError,
      updatedUnchanged: afterReject.updated_at === before.updated_at,
      workingUnchanged: JSON.stringify(afterReject.working) === JSON.stringify(before.working),
      resolvedUnchanged:
        JSON.stringify(afterReject.resolved_warnings ?? []) === JSON.stringify(before.resolved_warnings ?? []),
      warningStillPresent: JSON.stringify(afterReject.warnings ?? []).includes("unsupported_content"),
    };

    // --- Check 2: exact-path marker helper leaves similar path alone ---
    const markerSql = await client.query(
      `
      select public.import_replace_eps_asset_markers(
        $1,
        $2::text[],
        $3
      ) as out
    `,
      [
        `Stem\n\n![Old](eps-asset:${similarVictimPath})\n\n![Keep](eps-asset:${unrelatedExact})`,
        [similarVictimPath],
        `![New](eps-asset:${firstPath})`,
      ],
    );
    const markerOut = markerSql.rows[0].out || "";
    const outMarkers = [...markerOut.matchAll(/eps-asset:([^)\n]+)/g)].map((m) => m[1]);
    report.checks.exactMarker = {
      removedExact: !outMarkers.includes(similarVictimPath),
      keptSimilar: outMarkers.includes(unrelatedExact),
      hasNew: outMarkers.includes(firstPath),
      outMarkers,
      out: markerOut,
    };

    // --- Check 3: successful attach persists validated storage MIME ---
    const fresh = (
      await client.query(`select updated_at::text as updated_at from public.import_batch_items where id = $1`, [itemId])
    ).rows[0];
    await client.query(
      `select public.admin_attach_import_unsupported_replacement($1::uuid, $2::timestamptz, $3::int, $4::jsonb, true)`,
      [
        itemId,
        fresh.updated_at,
        paragraph,
        JSON.stringify({
          id: "replace-a",
          paragraph,
          role: "question",
          alt: "First",
          mime: "image/png",
          sourcePath: "a.png",
          storagePath: firstPath,
          recovered: false,
          staffReplacement: true,
        }),
      ],
    );
    const afterFirst = (
      await client.query(
        `select updated_at::text as updated_at, working, resolved_warnings from public.import_batch_items where id = $1`,
        [itemId],
      )
    ).rows[0];
    const assetsFirst = afterFirst.working?.assets || [];
    const paraAsset1 = assetsFirst.find((a) => a.paragraph === paragraph);
    report.checks.mimePersist = {
      assetMime: paraAsset1?.mime ?? null,
      expected: "image/png",
      ok: paraAsset1?.mime === "image/png",
      resolved: afterFirst.resolved_warnings,
    };

    // --- Check 4: replace twice; only latest for paragraph + unrelated survives ---
    await client.query(
      `select public.admin_attach_import_unsupported_replacement($1::uuid, $2::timestamptz, $3::int, $4::jsonb, true)`,
      [
        itemId,
        afterFirst.updated_at,
        paragraph,
        JSON.stringify({
          id: "replace-b",
          paragraph,
          role: "question",
          alt: "Second",
          mime: "image/png",
          sourcePath: "b.png",
          storagePath: secondPath,
          recovered: false,
          staffReplacement: true,
        }),
      ],
    );
    const afterSecond = (
      await client.query(`select updated_at, working from public.import_batch_items where id = $1`, [itemId])
    ).rows[0];
    const prompt = afterSecond.working?.prompt || "";
    const assets2 = afterSecond.working?.assets || [];
    const paraAssets = assets2.filter((a) => a.paragraph === paragraph);
    const markers = [...prompt.matchAll(/eps-asset:([^)\n]+)/g)].map((m) => m[1]);
    report.checks.doubleReplace = {
      paraAssetCount: paraAssets.length,
      paraPaths: paraAssets.map((a) => a.storagePath),
      markers,
      hasFirst: markers.includes(firstPath) || paraAssets.some((a) => a.storagePath === firstPath),
      hasSecond: markers.includes(secondPath) && paraAssets.some((a) => a.storagePath === secondPath),
      hasUnrelated: markers.includes(unrelatedExact) || assets2.some((a) => a.storagePath === unrelatedExact),
      persistedMime: paraAssets[0]?.mime === "image/png",
    };

    // Student-facing reload: materialize prompt the same way a saved theory stem would expose markers.
    report.checks.studentView = {
      promptMarkers: markers,
      onlyLatestReplacement: markers.filter((m) => m === firstPath || m === secondPath).length === 1
        && markers.includes(secondPath),
      unrelatedSurvives: markers.includes(unrelatedExact),
      ok:
        markers.includes(secondPath)
        && !markers.includes(firstPath)
        && markers.includes(unrelatedExact)
        && paraAssets.length === 1
        && paraAssets[0].storagePath === secondPath
        && paraAssets[0].mime === "image/png",
    };

    report.ok =
      report.checks.mimeReject.rejected
      && report.checks.mimeReject.updatedUnchanged
      && report.checks.mimeReject.workingUnchanged
      && report.checks.mimeReject.resolvedUnchanged
      && report.checks.mimeReject.warningStillPresent
      && report.checks.exactMarker.removedExact
      && report.checks.exactMarker.keptSimilar
      && report.checks.exactMarker.hasNew
      && report.checks.mimePersist.ok
      && report.checks.studentView.ok;

    console.log(JSON.stringify(report, null, 2));
  } finally {
    await client.end();
  }
} catch (error) {
  report.error = error instanceof Error ? error.message : String(error);
  console.error(report.error);
  process.exitCode = 1;
} finally {
  try {
    const drop = spawnSync(
      "docker",
      [
        "exec",
        container,
        "psql",
        "-U",
        "supabase_admin",
        "-d",
        "postgres",
        "-c",
        `drop database if exists ${dbName} with (force);`,
      ],
      { encoding: "utf8" },
    );
    console.log(drop.stdout || drop.stderr || `dropped ${dbName}`);
  } catch (error) {
    console.error("drop failed", error.message);
  }
  if (admin) {
    try {
      await admin.end();
    } catch {
      /* ignore */
    }
  }
  fs.writeFileSync(path.join(root, "tmp/verify-111-disposable-result.json"), JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
}
