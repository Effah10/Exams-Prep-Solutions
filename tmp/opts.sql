select column_name, data_type from information_schema.columns where table_name='question_options' order by ordinal_position;
select q.id, left(q.question_text,40), q.question_type, o.option_label, left(o.option_text,30), o.is_correct, o.display_order
from questions q
join question_options o on o.question_id=q.id
where q.id='c6528830-3ce1-43f2-91a4-55beab268ab5'
order by o.display_order;
