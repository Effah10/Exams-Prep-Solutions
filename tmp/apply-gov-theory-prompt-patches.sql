begin;
select set_config('eps.import_item_internal', '1', true);

do $patch$
declare
  v_item public.import_batch_items%rowtype;
  v_working jsonb;
  v_extracted jsonb;
  v_suggestion jsonb;
  v_heading jsonb;
begin
  select * into v_item
  from public.import_batch_items
  where batch_id = 'ca7836a0-3f94-4f56-818a-9c48ad18bb20'::uuid
    and item_kind = 'theory'
    and source_number = 1
  for update;
  if not found then
    raise exception 'missing theory Q%', 1;
  end if;

  v_working := v_item.working;
  v_extracted := v_item.extracted;
  v_working := jsonb_set(v_working, '{prompt}', to_jsonb('Explain the functions and limitations on the legislature.'::text), true);
  v_extracted := jsonb_set(v_extracted, '{prompt}', to_jsonb('Explain the functions and limitations on the legislature.'::text), true);

  v_suggestion := coalesce(v_working -> 'suggestion', '{}'::jsonb);
  
  v_heading := jsonb_build_object(
    'kind', 'heading',
    'text', 'The points explained below are some of the functions of the legislature:',
    'paragraph', coalesce((v_suggestion -> 'heading' ->> 'paragraph')::int, 0),
    'listLabel', null,
    'unsupported', '[]'::jsonb
  );
  if v_suggestion -> 'heading' is null
     or coalesce(v_suggestion -> 'heading' ->> 'text', '') = ''
     or position(lower(coalesce(v_suggestion -> 'heading' ->> 'text', '')) in lower('The points explained below are some of the functions of the legislature:')) = 0 then
    v_suggestion := jsonb_set(v_suggestion, '{heading}', v_heading, true);
  end if;
  v_working := jsonb_set(v_working, '{suggestion}', v_suggestion, true);
  v_extracted := jsonb_set(v_extracted, '{suggestion}', v_suggestion, true);
  

  -- Pending items: drop stale root approval that baked answer prose into the prompt revision.
  if v_item.review_state is distinct from 'saved' and v_working -> 'approvals' ? 'root' then
    v_working := jsonb_set(v_working, '{approvals}', '{}'::jsonb, true);
  end if;

  update public.import_batch_items
  set working = v_working,
      extracted = v_extracted,
      updated_at = now()
  where id = v_item.id;

  if v_item.saved_question_id is not null then
    update public.questions
    set question_text = 'Explain the functions and limitations on the legislature.'
    where id = v_item.saved_question_id
      and status = 'draft'
      and question_type = 'theory';
  end if;
end;
$patch$;


do $patch$
declare
  v_item public.import_batch_items%rowtype;
  v_working jsonb;
  v_extracted jsonb;
  v_suggestion jsonb;
  v_heading jsonb;
begin
  select * into v_item
  from public.import_batch_items
  where batch_id = 'ca7836a0-3f94-4f56-818a-9c48ad18bb20'::uuid
    and item_kind = 'theory'
    and source_number = 2
  for update;
  if not found then
    raise exception 'missing theory Q%', 2;
  end if;

  v_working := v_item.working;
  v_extracted := v_item.extracted;
  v_working := jsonb_set(v_working, '{prompt}', to_jsonb('How is a public corporation controlled?'::text), true);
  v_extracted := jsonb_set(v_extracted, '{prompt}', to_jsonb('How is a public corporation controlled?'::text), true);

  v_suggestion := coalesce(v_working -> 'suggestion', '{}'::jsonb);
  
  v_heading := jsonb_build_object(
    'kind', 'heading',
    'text', 'The following measures have been adopted to control public corporations:',
    'paragraph', coalesce((v_suggestion -> 'heading' ->> 'paragraph')::int, 0),
    'listLabel', null,
    'unsupported', '[]'::jsonb
  );
  if v_suggestion -> 'heading' is null
     or coalesce(v_suggestion -> 'heading' ->> 'text', '') = ''
     or position(lower(coalesce(v_suggestion -> 'heading' ->> 'text', '')) in lower('The following measures have been adopted to control public corporations:')) = 0 then
    v_suggestion := jsonb_set(v_suggestion, '{heading}', v_heading, true);
  end if;
  v_working := jsonb_set(v_working, '{suggestion}', v_suggestion, true);
  v_extracted := jsonb_set(v_extracted, '{suggestion}', v_suggestion, true);
  

  -- Pending items: drop stale root approval that baked answer prose into the prompt revision.
  if v_item.review_state is distinct from 'saved' and v_working -> 'approvals' ? 'root' then
    v_working := jsonb_set(v_working, '{approvals}', '{}'::jsonb, true);
  end if;

  update public.import_batch_items
  set working = v_working,
      extracted = v_extracted,
      updated_at = now()
  where id = v_item.id;

  if v_item.saved_question_id is not null then
    update public.questions
    set question_text = 'How is a public corporation controlled?'
    where id = v_item.saved_question_id
      and status = 'draft'
      and question_type = 'theory';
  end if;
end;
$patch$;


do $patch$
declare
  v_item public.import_batch_items%rowtype;
  v_working jsonb;
  v_extracted jsonb;
  v_suggestion jsonb;
  v_heading jsonb;
begin
  select * into v_item
  from public.import_batch_items
  where batch_id = 'ca7836a0-3f94-4f56-818a-9c48ad18bb20'::uuid
    and item_kind = 'theory'
    and source_number = 3
  for update;
  if not found then
    raise exception 'missing theory Q%', 3;
  end if;

  v_working := v_item.working;
  v_extracted := v_item.extracted;
  v_working := jsonb_set(v_working, '{prompt}', to_jsonb('What are the duties and obligations of citizens?'::text), true);
  v_extracted := jsonb_set(v_extracted, '{prompt}', to_jsonb('What are the duties and obligations of citizens?'::text), true);

  v_suggestion := coalesce(v_working -> 'suggestion', '{}'::jsonb);
  
  v_heading := jsonb_build_object(
    'kind', 'heading',
    'text', 'Some of the duties and obligations of citizens are discussed below:',
    'paragraph', coalesce((v_suggestion -> 'heading' ->> 'paragraph')::int, 0),
    'listLabel', null,
    'unsupported', '[]'::jsonb
  );
  if v_suggestion -> 'heading' is null
     or coalesce(v_suggestion -> 'heading' ->> 'text', '') = ''
     or position(lower(coalesce(v_suggestion -> 'heading' ->> 'text', '')) in lower('Some of the duties and obligations of citizens are discussed below:')) = 0 then
    v_suggestion := jsonb_set(v_suggestion, '{heading}', v_heading, true);
  end if;
  v_working := jsonb_set(v_working, '{suggestion}', v_suggestion, true);
  v_extracted := jsonb_set(v_extracted, '{suggestion}', v_suggestion, true);
  

  -- Pending items: drop stale root approval that baked answer prose into the prompt revision.
  if v_item.review_state is distinct from 'saved' and v_working -> 'approvals' ? 'root' then
    v_working := jsonb_set(v_working, '{approvals}', '{}'::jsonb, true);
  end if;

  update public.import_batch_items
  set working = v_working,
      extracted = v_extracted,
      updated_at = now()
  where id = v_item.id;

  if v_item.saved_question_id is not null then
    update public.questions
    set question_text = 'What are the duties and obligations of citizens?'
    where id = v_item.saved_question_id
      and status = 'draft'
      and question_type = 'theory';
  end if;
end;
$patch$;


do $patch$
declare
  v_item public.import_batch_items%rowtype;
  v_working jsonb;
  v_extracted jsonb;
  v_suggestion jsonb;
  v_heading jsonb;
begin
  select * into v_item
  from public.import_batch_items
  where batch_id = 'ca7836a0-3f94-4f56-818a-9c48ad18bb20'::uuid
    and item_kind = 'theory'
    and source_number = 4
  for update;
  if not found then
    raise exception 'missing theory Q%', 4;
  end if;

  v_working := v_item.working;
  v_extracted := v_item.extracted;
  v_working := jsonb_set(v_working, '{prompt}', to_jsonb('What functions does the Electoral Commission perform?'::text), true);
  v_extracted := jsonb_set(v_extracted, '{prompt}', to_jsonb('What functions does the Electoral Commission perform?'::text), true);

  v_suggestion := coalesce(v_working -> 'suggestion', '{}'::jsonb);
  
  v_heading := jsonb_build_object(
    'kind', 'heading',
    'text', 'Functions of the Electoral Commission include the following:',
    'paragraph', coalesce((v_suggestion -> 'heading' ->> 'paragraph')::int, 0),
    'listLabel', null,
    'unsupported', '[]'::jsonb
  );
  if v_suggestion -> 'heading' is null
     or coalesce(v_suggestion -> 'heading' ->> 'text', '') = ''
     or position(lower(coalesce(v_suggestion -> 'heading' ->> 'text', '')) in lower('Functions of the Electoral Commission include the following:')) = 0 then
    v_suggestion := jsonb_set(v_suggestion, '{heading}', v_heading, true);
  end if;
  v_working := jsonb_set(v_working, '{suggestion}', v_suggestion, true);
  v_extracted := jsonb_set(v_extracted, '{suggestion}', v_suggestion, true);
  

  -- Pending items: drop stale root approval that baked answer prose into the prompt revision.
  if v_item.review_state is distinct from 'saved' and v_working -> 'approvals' ? 'root' then
    v_working := jsonb_set(v_working, '{approvals}', '{}'::jsonb, true);
  end if;

  update public.import_batch_items
  set working = v_working,
      extracted = v_extracted,
      updated_at = now()
  where id = v_item.id;

  if v_item.saved_question_id is not null then
    update public.questions
    set question_text = 'What functions does the Electoral Commission perform?'
    where id = v_item.saved_question_id
      and status = 'draft'
      and question_type = 'theory';
  end if;
end;
$patch$;


do $patch$
declare
  v_item public.import_batch_items%rowtype;
  v_working jsonb;
  v_extracted jsonb;
  v_suggestion jsonb;
  v_heading jsonb;
begin
  select * into v_item
  from public.import_batch_items
  where batch_id = 'ca7836a0-3f94-4f56-818a-9c48ad18bb20'::uuid
    and item_kind = 'theory'
    and source_number = 5
  for update;
  if not found then
    raise exception 'missing theory Q%', 5;
  end if;

  v_working := v_item.working;
  v_extracted := v_item.extracted;
  v_working := jsonb_set(v_working, '{prompt}', to_jsonb('Why was indirect rule adopted in British West Africa?'::text), true);
  v_extracted := jsonb_set(v_extracted, '{prompt}', to_jsonb('Why was indirect rule adopted in British West Africa?'::text), true);

  v_suggestion := coalesce(v_working -> 'suggestion', '{}'::jsonb);
  
  v_heading := jsonb_build_object(
    'kind', 'heading',
    'text', 'The British adopted the indirect rule in West Africa for reasons such as those discussed below:',
    'paragraph', coalesce((v_suggestion -> 'heading' ->> 'paragraph')::int, 0),
    'listLabel', null,
    'unsupported', '[]'::jsonb
  );
  if v_suggestion -> 'heading' is null
     or coalesce(v_suggestion -> 'heading' ->> 'text', '') = ''
     or position(lower(coalesce(v_suggestion -> 'heading' ->> 'text', '')) in lower('The British adopted the indirect rule in West Africa for reasons such as those discussed below:')) = 0 then
    v_suggestion := jsonb_set(v_suggestion, '{heading}', v_heading, true);
  end if;
  v_working := jsonb_set(v_working, '{suggestion}', v_suggestion, true);
  v_extracted := jsonb_set(v_extracted, '{suggestion}', v_suggestion, true);
  

  -- Pending items: drop stale root approval that baked answer prose into the prompt revision.
  if v_item.review_state is distinct from 'saved' and v_working -> 'approvals' ? 'root' then
    v_working := jsonb_set(v_working, '{approvals}', '{}'::jsonb, true);
  end if;

  update public.import_batch_items
  set working = v_working,
      extracted = v_extracted,
      updated_at = now()
  where id = v_item.id;

  if v_item.saved_question_id is not null then
    update public.questions
    set question_text = 'Why was indirect rule adopted in British West Africa?'
    where id = v_item.saved_question_id
      and status = 'draft'
      and question_type = 'theory';
  end if;
end;
$patch$;


do $patch$
declare
  v_item public.import_batch_items%rowtype;
  v_working jsonb;
  v_extracted jsonb;
  v_suggestion jsonb;
  v_heading jsonb;
begin
  select * into v_item
  from public.import_batch_items
  where batch_id = 'ca7836a0-3f94-4f56-818a-9c48ad18bb20'::uuid
    and item_kind = 'theory'
    and source_number = 6
  for update;
  if not found then
    raise exception 'missing theory Q%', 6;
  end if;

  v_working := v_item.working;
  v_extracted := v_item.extracted;
  v_working := jsonb_set(v_working, '{prompt}', to_jsonb('What were the demands and achievements of the National Congress of British West Africa?'::text), true);
  v_extracted := jsonb_set(v_extracted, '{prompt}', to_jsonb('What were the demands and achievements of the National Congress of British West Africa?'::text), true);

  v_suggestion := coalesce(v_working -> 'suggestion', '{}'::jsonb);
  
  v_heading := jsonb_build_object(
    'kind', 'heading',
    'text', 'The demands of the National Congress of British West Africa (NCBWA) included the following:',
    'paragraph', coalesce((v_suggestion -> 'heading' ->> 'paragraph')::int, 0),
    'listLabel', null,
    'unsupported', '[]'::jsonb
  );
  if v_suggestion -> 'heading' is null
     or coalesce(v_suggestion -> 'heading' ->> 'text', '') = ''
     or position(lower(coalesce(v_suggestion -> 'heading' ->> 'text', '')) in lower('The demands of the National Congress of British West Africa (NCBWA) included the following:')) = 0 then
    v_suggestion := jsonb_set(v_suggestion, '{heading}', v_heading, true);
  end if;
  v_working := jsonb_set(v_working, '{suggestion}', v_suggestion, true);
  v_extracted := jsonb_set(v_extracted, '{suggestion}', v_suggestion, true);
  

  -- Pending items: drop stale root approval that baked answer prose into the prompt revision.
  if v_item.review_state is distinct from 'saved' and v_working -> 'approvals' ? 'root' then
    v_working := jsonb_set(v_working, '{approvals}', '{}'::jsonb, true);
  end if;

  update public.import_batch_items
  set working = v_working,
      extracted = v_extracted,
      updated_at = now()
  where id = v_item.id;

  if v_item.saved_question_id is not null then
    update public.questions
    set question_text = 'What were the demands and achievements of the National Congress of British West Africa?'
    where id = v_item.saved_question_id
      and status = 'draft'
      and question_type = 'theory';
  end if;
end;
$patch$;


do $patch$
declare
  v_item public.import_batch_items%rowtype;
  v_working jsonb;
  v_extracted jsonb;
  v_suggestion jsonb;
  v_heading jsonb;
begin
  select * into v_item
  from public.import_batch_items
  where batch_id = 'ca7836a0-3f94-4f56-818a-9c48ad18bb20'::uuid
    and item_kind = 'theory'
    and source_number = 7
  for update;
  if not found then
    raise exception 'missing theory Q%', 7;
  end if;

  v_working := v_item.working;
  v_extracted := v_item.extracted;
  v_working := jsonb_set(v_working, '{prompt}', to_jsonb('What were the features of the 1957 constitution of Ghana?'::text), true);
  v_extracted := jsonb_set(v_extracted, '{prompt}', to_jsonb('What were the features of the 1957 constitution of Ghana?'::text), true);

  v_suggestion := coalesce(v_working -> 'suggestion', '{}'::jsonb);
  
  v_heading := jsonb_build_object(
    'kind', 'heading',
    'text', 'These are some features of the 1957 constitution of Ghana:',
    'paragraph', coalesce((v_suggestion -> 'heading' ->> 'paragraph')::int, 0),
    'listLabel', null,
    'unsupported', '[]'::jsonb
  );
  if v_suggestion -> 'heading' is null
     or coalesce(v_suggestion -> 'heading' ->> 'text', '') = ''
     or position(lower(coalesce(v_suggestion -> 'heading' ->> 'text', '')) in lower('These are some features of the 1957 constitution of Ghana:')) = 0 then
    v_suggestion := jsonb_set(v_suggestion, '{heading}', v_heading, true);
  end if;
  v_working := jsonb_set(v_working, '{suggestion}', v_suggestion, true);
  v_extracted := jsonb_set(v_extracted, '{suggestion}', v_suggestion, true);
  

  -- Pending items: drop stale root approval that baked answer prose into the prompt revision.
  if v_item.review_state is distinct from 'saved' and v_working -> 'approvals' ? 'root' then
    v_working := jsonb_set(v_working, '{approvals}', '{}'::jsonb, true);
  end if;

  update public.import_batch_items
  set working = v_working,
      extracted = v_extracted,
      updated_at = now()
  where id = v_item.id;

  if v_item.saved_question_id is not null then
    update public.questions
    set question_text = 'What were the features of the 1957 constitution of Ghana?'
    where id = v_item.saved_question_id
      and status = 'draft'
      and question_type = 'theory';
  end if;
end;
$patch$;


do $patch$
declare
  v_item public.import_batch_items%rowtype;
  v_working jsonb;
  v_extracted jsonb;
  v_suggestion jsonb;
  v_heading jsonb;
begin
  select * into v_item
  from public.import_batch_items
  where batch_id = 'ca7836a0-3f94-4f56-818a-9c48ad18bb20'::uuid
    and item_kind = 'theory'
    and source_number = 8
  for update;
  if not found then
    raise exception 'missing theory Q%', 8;
  end if;

  v_working := v_item.working;
  v_extracted := v_item.extracted;
  v_working := jsonb_set(v_working, '{prompt}', to_jsonb('What functions did the president under the 1979 constitution perform?'::text), true);
  v_extracted := jsonb_set(v_extracted, '{prompt}', to_jsonb('What functions did the president under the 1979 constitution perform?'::text), true);

  v_suggestion := coalesce(v_working -> 'suggestion', '{}'::jsonb);
  
  v_heading := jsonb_build_object(
    'kind', 'heading',
    'text', 'The following functions are some of the roles assigned to the president under the 1979 constitution:',
    'paragraph', coalesce((v_suggestion -> 'heading' ->> 'paragraph')::int, 0),
    'listLabel', null,
    'unsupported', '[]'::jsonb
  );
  if v_suggestion -> 'heading' is null
     or coalesce(v_suggestion -> 'heading' ->> 'text', '') = ''
     or position(lower(coalesce(v_suggestion -> 'heading' ->> 'text', '')) in lower('The following functions are some of the roles assigned to the president under the 1979 constitution:')) = 0 then
    v_suggestion := jsonb_set(v_suggestion, '{heading}', v_heading, true);
  end if;
  v_working := jsonb_set(v_working, '{suggestion}', v_suggestion, true);
  v_extracted := jsonb_set(v_extracted, '{suggestion}', v_suggestion, true);
  

  -- Pending items: drop stale root approval that baked answer prose into the prompt revision.
  if v_item.review_state is distinct from 'saved' and v_working -> 'approvals' ? 'root' then
    v_working := jsonb_set(v_working, '{approvals}', '{}'::jsonb, true);
  end if;

  update public.import_batch_items
  set working = v_working,
      extracted = v_extracted,
      updated_at = now()
  where id = v_item.id;

  if v_item.saved_question_id is not null then
    update public.questions
    set question_text = 'What functions did the president under the 1979 constitution perform?'
    where id = v_item.saved_question_id
      and status = 'draft'
      and question_type = 'theory';
  end if;
end;
$patch$;


do $patch$
declare
  v_item public.import_batch_items%rowtype;
  v_working jsonb;
  v_extracted jsonb;
  v_suggestion jsonb;
  v_heading jsonb;
begin
  select * into v_item
  from public.import_batch_items
  where batch_id = 'ca7836a0-3f94-4f56-818a-9c48ad18bb20'::uuid
    and item_kind = 'theory'
    and source_number = 9
  for update;
  if not found then
    raise exception 'missing theory Q%', 9;
  end if;

  v_working := v_item.working;
  v_extracted := v_item.extracted;
  v_working := jsonb_set(v_working, '{prompt}', to_jsonb('What factors determine the foreign policy of a state?'::text), true);
  v_extracted := jsonb_set(v_extracted, '{prompt}', to_jsonb('What factors determine the foreign policy of a state?'::text), true);

  v_suggestion := coalesce(v_working -> 'suggestion', '{}'::jsonb);
  
  v_heading := jsonb_build_object(
    'kind', 'heading',
    'text', 'The following factors determine the foreign policy of a state:',
    'paragraph', coalesce((v_suggestion -> 'heading' ->> 'paragraph')::int, 0),
    'listLabel', null,
    'unsupported', '[]'::jsonb
  );
  if v_suggestion -> 'heading' is null
     or coalesce(v_suggestion -> 'heading' ->> 'text', '') = ''
     or position(lower(coalesce(v_suggestion -> 'heading' ->> 'text', '')) in lower('The following factors determine the foreign policy of a state:')) = 0 then
    v_suggestion := jsonb_set(v_suggestion, '{heading}', v_heading, true);
  end if;
  v_working := jsonb_set(v_working, '{suggestion}', v_suggestion, true);
  v_extracted := jsonb_set(v_extracted, '{suggestion}', v_suggestion, true);
  

  -- Pending items: drop stale root approval that baked answer prose into the prompt revision.
  if v_item.review_state is distinct from 'saved' and v_working -> 'approvals' ? 'root' then
    v_working := jsonb_set(v_working, '{approvals}', '{}'::jsonb, true);
  end if;

  update public.import_batch_items
  set working = v_working,
      extracted = v_extracted,
      updated_at = now()
  where id = v_item.id;

  if v_item.saved_question_id is not null then
    update public.questions
    set question_text = 'What factors determine the foreign policy of a state?'
    where id = v_item.saved_question_id
      and status = 'draft'
      and question_type = 'theory';
  end if;
end;
$patch$;


do $patch$
declare
  v_item public.import_batch_items%rowtype;
  v_working jsonb;
  v_extracted jsonb;
  v_suggestion jsonb;
  v_heading jsonb;
begin
  select * into v_item
  from public.import_batch_items
  where batch_id = 'ca7836a0-3f94-4f56-818a-9c48ad18bb20'::uuid
    and item_kind = 'theory'
    and source_number = 10
  for update;
  if not found then
    raise exception 'missing theory Q%', 10;
  end if;

  v_working := v_item.working;
  v_extracted := v_item.extracted;
  v_working := jsonb_set(v_working, '{prompt}', to_jsonb('What factors accounted for nationalism in Senegal?'::text), true);
  v_extracted := jsonb_set(v_extracted, '{prompt}', to_jsonb('What factors accounted for nationalism in Senegal?'::text), true);

  v_suggestion := coalesce(v_working -> 'suggestion', '{}'::jsonb);
  
  v_heading := jsonb_build_object(
    'kind', 'heading',
    'text', 'Nationalism in Senegal can be attributed to the factors discussed below:',
    'paragraph', coalesce((v_suggestion -> 'heading' ->> 'paragraph')::int, 0),
    'listLabel', null,
    'unsupported', '[]'::jsonb
  );
  if v_suggestion -> 'heading' is null
     or coalesce(v_suggestion -> 'heading' ->> 'text', '') = ''
     or position(lower(coalesce(v_suggestion -> 'heading' ->> 'text', '')) in lower('Nationalism in Senegal can be attributed to the factors discussed below:')) = 0 then
    v_suggestion := jsonb_set(v_suggestion, '{heading}', v_heading, true);
  end if;
  v_working := jsonb_set(v_working, '{suggestion}', v_suggestion, true);
  v_extracted := jsonb_set(v_extracted, '{suggestion}', v_suggestion, true);
  

  -- Pending items: drop stale root approval that baked answer prose into the prompt revision.
  if v_item.review_state is distinct from 'saved' and v_working -> 'approvals' ? 'root' then
    v_working := jsonb_set(v_working, '{approvals}', '{}'::jsonb, true);
  end if;

  update public.import_batch_items
  set working = v_working,
      extracted = v_extracted,
      updated_at = now()
  where id = v_item.id;

  if v_item.saved_question_id is not null then
    update public.questions
    set question_text = 'What factors accounted for nationalism in Senegal?'
    where id = v_item.saved_question_id
      and status = 'draft'
      and question_type = 'theory';
  end if;
end;
$patch$;

commit;