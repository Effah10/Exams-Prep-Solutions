-- Allow recovered DOCX images in the private question-imports bucket.
-- Keep the bucket private; student/admin access remains via signed URLs.

do $$
declare
  v_mimes text[];
begin
  update storage.buckets
  set allowed_mime_types = array[
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/octet-stream',
    'application/pdf',
    'image/png',
    'image/jpeg',
    'image/gif',
    'image/bmp'
  ]
  where id = 'question-imports';

  if not found then
    raise exception 'IMPORT_BUCKET_MISSING: question-imports bucket was not found'
      using errcode = 'P0001';
  end if;

  select b.allowed_mime_types into v_mimes
  from storage.buckets b
  where b.id = 'question-imports';

  if v_mimes is null
     or not ('image/png' = any (v_mimes))
     or not ('image/jpeg' = any (v_mimes)) then
    raise exception 'IMPORT_BUCKET_MIME: question-imports must allow recovered image types'
      using errcode = 'P0001';
  end if;
end
$$;
