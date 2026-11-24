import { createClient } from '@supabase/supabase-js';
import { writeFileSync } from 'fs';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
const admin = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
const storage = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } }).storage.from('question-imports');

const { error: signErr } = await admin.auth.signInWithPassword({
  email: 'sec-admin@synthetic.test',
  password: 'Sec-Admin-Test-2026!',
});
if (signErr) throw signErr;

const itemId = '485683e9-9048-4841-98e3-bf51cec19203'; // COMPLETE theory Q2, unresolved unsupported
const batchId = '0d375f82-dafa-4e5f-ada0-e0dbb6a66e06';
const paragraph = 458;

const { data: before, error: beforeErr } = await admin
  .from('import_batch_items')
  .select('updated_at, working, resolved_warnings, warnings')
  .eq('id', itemId)
  .single();
if (beforeErr) throw beforeErr;

const path = `${batchId}/assets/${itemId}/mime-trap-${Date.now()}.png`;
const bytes = Buffer.from('not-really-an-image');
const up = await storage.upload(path, bytes, {
  contentType: 'application/octet-stream',
  upsert: true,
});
if (up.error) throw up.error;

const { data: obj } = await createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } })
  .schema('storage')
  .from('objects')
  .select('name, metadata')
  .eq('bucket_id', 'question-imports')
  .eq('name', path)
  .maybeSingle();

const asset = {
  id: 'mime-trap',
  paragraph,
  role: 'question',
  alt: 'Trap figure',
  mime: 'image/png',
  sourcePath: 'trap.png',
  storagePath: path,
  recovered: false,
  staffReplacement: true,
};

const { error } = await admin.rpc('admin_attach_import_unsupported_replacement', {
  p_item_id: itemId,
  p_expected_updated_at: before.updated_at,
  p_paragraph: paragraph,
  p_asset: asset,
  p_inject_prompt: true,
});

const { data: after } = await admin
  .from('import_batch_items')
  .select('updated_at, working, resolved_warnings')
  .eq('id', itemId)
  .single();

const result = {
  storedMetadata: obj?.metadata ?? null,
  rejected: Boolean(error),
  error: error?.message ?? null,
  updatedUnchanged: before.updated_at === after.updated_at,
  workingUnchanged: JSON.stringify(before.working) === JSON.stringify(after.working),
  resolvedUnchanged: JSON.stringify(before.resolved_warnings) === JSON.stringify(after.resolved_warnings),
  resolvedAfter: after.resolved_warnings,
};
writeFileSync('tmp/mime-trap-test.json', JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
await storage.remove([path]);
