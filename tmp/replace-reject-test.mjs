import { createClient } from '@supabase/supabase-js';
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const admin = createClient(url, anon, { auth: { persistSession:false, autoRefreshToken:false } });
await admin.auth.signInWithPassword({ email: 'sec-admin@synthetic.test', password: 'Sec-Admin-Test-2026!' });
const itemId = 'c32fd46c-6ace-4c58-ae9e-bb60946dd6c2';
const { data: before } = await admin.from('import_batch_items').select('updated_at, working, resolved_warnings').eq('id', itemId).single();
const bad = { id: 'bad', paragraph: 435, role: 'question', alt: 'bad', mime: 'image/png', sourcePath: 'x.png', storagePath: 'other-batch/assets/x/a.png', recovered: false, staffReplacement: true };
const { error } = await admin.rpc('admin_attach_import_unsupported_replacement', { p_item_id: itemId, p_expected_updated_at: before.updated_at, p_paragraph: 435, p_asset: bad, p_inject_prompt: true });
const { data: after } = await admin.from('import_batch_items').select('updated_at, working, resolved_warnings').eq('id', itemId).single();
console.log(JSON.stringify({
  rejected: Boolean(error),
  code: error?.message || null,
  updatedUnchanged: before.updated_at === after.updated_at,
  assetStill: (after.working?.assets||[]).map(a=>a.storagePath),
  resolved: after.resolved_warnings,
}, null, 2));
