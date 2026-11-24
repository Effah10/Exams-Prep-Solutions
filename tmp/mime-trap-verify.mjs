import { createClient } from '@supabase/supabase-js';
import { writeFileSync } from 'fs';
import { execSync } from 'child_process';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
const admin = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
const storage = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } }).storage.from('question-imports');
await admin.auth.signInWithPassword({ email: 'sec-admin@synthetic.test', password: 'Sec-Admin-Test-2026!' });

const itemId = '485683e9-9048-4841-98e3-bf51cec19203';
const batchId = '0d375f82-dafa-4e5f-ada0-e0dbb6a66e06';
const paragraph = 458;
const { data: before } = await admin.from('import_batch_items').select('updated_at, working, resolved_warnings').eq('id', itemId).single();
const path = `${batchId}/assets/${itemId}/mime-trap-verify.png`;
await storage.remove([path]);
const up = await storage.upload(path, Buffer.from('x'), { contentType: 'application/octet-stream', upsert: true });
if (up.error) throw up.error;

const metaSql = `select name, metadata->>'mimetype' as mimetype, metadata->>'contentType' as content_type from storage.objects where bucket_id='question-imports' and name='${path}';`;
const metaOut = execSync(`docker exec -i supabase_db_eps-local-isolated psql -U postgres -d postgres -t -A -F '|' -c "${metaSql.replace(/"/g, '\\"')}"`, { encoding: 'utf8' }).trim();

const { error } = await admin.rpc('admin_attach_import_unsupported_replacement', {
  p_item_id: itemId,
  p_expected_updated_at: before.updated_at,
  p_paragraph: paragraph,
  p_asset: {
    id: 'mime-trap',
    paragraph,
    role: 'question',
    alt: 'Trap',
    mime: 'image/png',
    sourcePath: 'trap.png',
    storagePath: path,
    recovered: false,
    staffReplacement: true,
  },
  p_inject_prompt: true,
});
const { data: after } = await admin.from('import_batch_items').select('updated_at, working, resolved_warnings').eq('id', itemId).single();
const result = {
  storageRow: metaOut,
  rejected: Boolean(error),
  error: error?.message ?? null,
  updatedUnchanged: before.updated_at === after.updated_at,
  workingUnchanged: JSON.stringify(before.working) === JSON.stringify(after.working),
  resolvedUnchanged: JSON.stringify(before.resolved_warnings ?? []) === JSON.stringify(after.resolved_warnings ?? []),
};
writeFileSync('tmp/mime-trap-verify.json', JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
await storage.remove([path]);
