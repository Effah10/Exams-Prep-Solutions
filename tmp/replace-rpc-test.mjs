import { createClient } from '@supabase/supabase-js';
import { readFileSync, writeFileSync } from 'fs';
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!/127\.0\.0\.1|localhost/.test(url || '')) throw new Error('non-local ' + url);
const admin = createClient(url, anon, { auth: { persistSession:false, autoRefreshToken:false } });
const { error: signErr } = await admin.auth.signInWithPassword({ email: 'sec-admin@synthetic.test', password: 'Sec-Admin-Test-2026!' });
if (signErr) throw signErr;
const itemId = 'c32fd46c-6ace-4c58-ae9e-bb60946dd6c2';
const batchId = '0d375f82-dafa-4e5f-ada0-e0dbb6a66e06';
const { data: before, error: beforeErr } = await admin.from('import_batch_items').select('updated_at, working').eq('id', itemId).single();
if (beforeErr) throw beforeErr;
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
async function uploadAndAttach(tag, expectedAt) {
  const path = batchId + '/assets/' + itemId + '/replace-test-' + tag + '.png';
  const storage = createClient(url, service, { auth: { persistSession:false, autoRefreshToken:false } }).storage.from('question-imports');
  await storage.remove([path]);
  const up = await storage.upload(path, png, { contentType: 'image/png', upsert: true });
  if (up.error) throw up.error;
  const asset = { id: 'replace-test-'+tag, paragraph: 435, role: 'question', alt: 'Test figure '+tag, mime: 'image/png', sourcePath: tag+'.png', storagePath: path, recovered: false, staffReplacement: true };
  const { data, error } = await admin.rpc('admin_attach_import_unsupported_replacement', { p_item_id: itemId, p_expected_updated_at: expectedAt, p_paragraph: 435, p_asset: asset, p_inject_prompt: true });
  if (error) throw error;
  return { updatedAt: data, path };
}
const first = await uploadAndAttach('a', before.updated_at);
const { data: mid } = await admin.from('import_batch_items').select('updated_at, working').eq('id', itemId).single();
const assets1 = mid.working?.assets || [];
const second = await uploadAndAttach('b', mid.updated_at);
const { data: after } = await admin.from('import_batch_items').select('updated_at, working, resolved_warnings').eq('id', itemId).single();
const assets2 = after.working?.assets || [];
const prompt2 = after.working?.prompt || '';
const markers = [...prompt2.matchAll(/eps-asset:([^)\n]+)/g)].map(m => m[1]);
const result = {
  firstPath: first.path,
  secondPath: second.path,
  assetCount1: assets1.length,
  assetCount2: assets2.length,
  assetsFor435: assets2.filter(a => a.paragraph === 435).map(a => a.storagePath),
  markers,
  hasOldMarker: prompt2.includes(first.path),
  hasNewMarker: prompt2.includes(second.path),
  resolved: after.resolved_warnings,
};
writeFileSync('tmp/replace-rpc-test.json', JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
