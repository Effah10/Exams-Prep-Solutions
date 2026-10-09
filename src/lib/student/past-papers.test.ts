import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import { parsePastPaperSession, remainingPastPaperMs } from "./past-papers/parse.ts";
import { pastPaperCounts } from "./past-papers/types.ts";

const payload = {
  attemptId:"a", subjectId:"s", mode:"practice", learningMode:"past_paper", status:"in_progress",
  startedAt:"2026-01-01T00:00:00Z", expiresAt:"2026-01-01T01:00:00Z", serverNow:"2026-01-01T00:30:00Z", submittedAt:null,
  practiceSetup:{topicId:null,requestedCount:1,actualCount:1,availableCount:1,untimed:false,questionType:"objective"},
  paper:{paperId:"p",title:"Paper",year:2025,paperType:"objective",durationMinutes:60,instructions:"Answer all.",questionCount:1},
  objectiveScore:null,maximumScore:null,percentage:null,
  questions:[{attemptQuestionId:"aq",displayOrder:0,flagged:true,question:{questionId:"q",version:1,questionType:"objective",questionText:"Q?",topicId:null,topicName:null,sourceNumber:17,options:[{id:"o",label:"A",text:"One",displayOrder:0}]},selection:null,selectionRevision:0,feedback:null}],
};

test("Past Paper parser preserves original numbers and flags without inventing pre-submit feedback",()=>{const session=parsePastPaperSession(payload);assert.equal(session.questions[0].question.sourceNumber,17);assert.equal(session.questions[0].flagged,true);assert.equal(session.questions[0].feedback,null);assert.deepEqual(pastPaperCounts(session.questions),{answered:0,unanswered:1,flagged:1});});
test("Past Paper timer derives from the server clock and monotonic elapsed time",()=>{assert.equal(remainingPastPaperMs(payload.expiresAt,payload.serverNow,60_000),1_740_000);assert.equal(remainingPastPaperMs(payload.expiresAt,payload.serverNow,9_000_000),0);});
test("non-Past-Paper payloads are rejected",()=>{assert.throws(()=>parsePastPaperSession({...payload,learningMode:"learn"}),/INCOMPATIBLE/);});
test("migration 034 is Past-Paper-only and gates answer-key review until completion",()=>{
  const sql=fs.readFileSync("supabase/migrations/20261008150000_034_student_objective_past_papers.sql","utf8");
  assert.doesNotMatch(sql,/create or replace function public\.student_(?:start_mock|mock_options)/i);
  assert.match(sql,/case when v_done then v_review else null end/);
  assert.match(sql,/and learning_mode = 'past_paper'[\s\S]+and expires_at/i);
  assert.match(sql,/if v_attempt\.learning_mode is distinct from 'past_paper'/);
  assert.match(sql,/v_attempt\.learning_mode is distinct from 'learn'/);
  assert.match(sql,/where id = p_attempt_id and student_id = v_uid for update;[\s\S]+v_now := clock_timestamp\(\)/);
  assert.match(sql,/'closed', true,[\s\S]+'session', public\.student_learning_payload/);
  assert.match(sql,/perform 1 from public\.questions where id = any\(v_ids\) order by id for update;[\s\S]+from public\.exam_papers where id = p_paper_id for update/);
});
