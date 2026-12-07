select
  ea.id,
  ea.practice_setup->>'actualCount' as actual_count,
  ea.practice_setup->>'requestedCount' as requested_count,
  ea.practice_setup->>'availableCount' as available_count,
  ea.practice_setup->>'questionType' as qtype,
  (select count(*) from attempt_questions aq where aq.attempt_id = ea.id) as q_count,
  (select count(*) from attempt_questions aq
     join attempt_answer_keys ak on ak.attempt_question_id = aq.id
   where aq.attempt_id = ea.id
     and coalesce(aq.question_snapshot->>'questionType','objective')='objective') as obj_with_keys,
  (select count(*) from attempt_questions aq
   where aq.attempt_id = ea.id
     and coalesce(aq.question_snapshot->>'questionType','objective')='objective') as obj_count
from exam_attempts ea
where ea.id = 'b62c6fbd-24df-4cab-8c25-9189cad49935';
