import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import { parsePastPaperSession, remainingPastPaperMs } from "./past-papers/parse.ts";
import {
  isMixedPastPaperSession,
  mixedPaperSections,
  pastPaperCounts,
  pastPaperQuestionAnswered,
  sectionProgress,
  theoryPastPaperCounts,
  type PastPaperSession,
} from "./past-papers/types.ts";

const payload = {
  attemptId:"a", subjectId:"s", mode:"practice", learningMode:"past_paper", status:"in_progress",
  startedAt:"2026-01-01T00:00:00Z", expiresAt:"2026-01-01T01:00:00Z", serverNow:"2026-01-01T00:30:00Z", submittedAt:null,
  practiceSetup:{topicId:null,requestedCount:1,actualCount:1,availableCount:1,untimed:false,questionType:"objective"},
  paper:{paperId:"p",title:"Paper",year:2025,paperType:"objective",durationMinutes:60,instructions:"Answer all.",questionCount:1},
  objectiveScore:null,maximumScore:null,percentage:null,
  questions:[{attemptQuestionId:"aq",displayOrder:0,flagged:true,question:{questionId:"q",version:1,questionType:"objective",questionText:"Q?",topicId:null,topicName:null,sourceNumber:17,options:[{id:"o",label:"A",text:"One",displayOrder:0}]},selection:null,selectionRevision:0,feedback:null}],
};

test("Past Paper parser preserves original numbers and flags without inventing pre-submit feedback",()=>{
  const session=parsePastPaperSession(payload);
  if(session.delivery!=="objective") throw new Error("expected objective");
  assert.equal(session.questions[0].question.sourceNumber,17);
  assert.equal(session.questions[0].flagged,true);
  assert.equal(session.questions[0].feedback,null);
  assert.equal(session.percentage,null);
  assert.deepEqual(pastPaperCounts(session.questions),{answered:0,unanswered:1,flagged:1});
});
test("Past Paper timer derives from the server clock and monotonic elapsed time",()=>{assert.equal(remainingPastPaperMs(payload.expiresAt,payload.serverNow,60_000),1_740_000);assert.equal(remainingPastPaperMs(payload.expiresAt,payload.serverNow,9_000_000),0);});
test("non-Past-Paper payloads are rejected",()=>{assert.throws(()=>parsePastPaperSession({...payload,learningMode:"learn"}),/INCOMPATIBLE/);});
test("theory past-paper payloads keep nested answers and drop private review material",()=>{
  const session=parsePastPaperSession({
    ...payload,
    practiceSetup:{...payload.practiceSetup,questionType:"theory"},
    paper:{...payload.paper,paperType:"theory",questionSelectionRule:"answer_all",expectedQuestionCount:1},
    objectiveScore:4,maximumScore:10,percentage:40,
    questions:[{
      attemptQuestionId:"aq",displayOrder:0,flagged:false,
      question:{questionId:"q",version:1,questionType:"theory",questionText:"Discuss five ways.",sourceNumber:1,marks:10,modelAnswer:"SECRET_MODEL",suggestion:"SECRET_SUGGESTION",nodes:[
        {key:"a",parentKey:null,label:"a",prompt:"Parent",marks:null,answerable:false,depth:1,displayOrder:1},
        {key:"a/i",parentKey:"a",label:"i",prompt:"First part",marks:2,answerable:true,depth:2,displayOrder:1},
      ]},
      responses:{"a/i":{text:"A saved answer",revision:2}},
    }],
  });
  if(session.delivery!=="theory") throw new Error("expected theory");
  assert.equal(session.objectiveScore,null);
  assert.equal(session.percentage,null);
  assert.equal(session.questions[0].question.nodes[1].answerable,true);
  assert.equal(session.questions[0].question.nodes[0].answerable,false);
  assert.equal(session.questions[0].responses["a/i"].text,"A saved answer");
  assert.equal(JSON.stringify(session).includes("SECRET_"),false);
  assert.deepEqual(theoryPastPaperCounts(session.questions),{answered:1,unanswered:0,flagged:0,selected:1});
  assert.deepEqual(theoryPastPaperCounts([{ ...session.questions[0], included: false }]), { answered: 0, unanswered: 0, flagged: 0, selected: 0 });
});
test("marked theory results keep authoritative scores and never invent missing marks",()=>{
  const session=parsePastPaperSession({
    ...payload,
    status:"submitted",
    submittedAt:"2026-10-27T20:00:00Z",
    practiceSetup:{...payload.practiceSetup,questionType:"theory"},
    paper:{...payload.paper,paperType:"theory",questionSelectionRule:"answer_all",expectedQuestionCount:1},
    assessment:{status:"marked",awarded:"10",maximum:"10",percentage:"100",assessedAt:"2026-10-27T20:01:00Z"},
    questions:[{
      attemptQuestionId:"aq",displayOrder:0,flagged:false,included:true,
      question:{questionId:"q",version:1,questionType:"theory",questionText:"Discuss five ways.",sourceNumber:1,marks:10,nodes:[
        {key:"",parentKey:null,label:null,prompt:"Discuss five ways.",marks:10,answerable:true,depth:0,displayOrder:1},
      ]},
      responses:{"":{text:"Time management and education.",revision:1}},
      assessment:{awarded:10,maximum:10,marks:{"":10},comment:"Clear explanations."},
    }],
  });
  if(session.delivery!=="theory") throw new Error("expected theory");
  assert.deepEqual(session.assessment,{
    status:"marked",
    awarded:10,
    maximum:10,
    percentage:100,
    assessedAt:"2026-10-27T20:01:00Z",
    resultLabel:"practicePaperPercentage",
    weightingMode:"unweighted",
    components:[],
    rawEarned:null,
    rawAttainable:null,
    rawPercentage:null,
  });
  assert.equal(session.questions[0].result?.awarded,10);
  assert.equal(session.questions[0].result?.comment,"Clear explanations.");
  const zero=parsePastPaperSession({
    ...payload,
    status:"submitted",
    practiceSetup:{...payload.practiceSetup,questionType:"theory"},
    paper:{...payload.paper,paperType:"theory"},
    assessment:{status:"marked",awarded:0,maximum:10,percentage:0,assessedAt:"2026-10-27T20:01:00Z"},
    questions:[{
      attemptQuestionId:"aq",displayOrder:0,flagged:false,included:true,
      question:{questionId:"q",version:1,questionType:"theory",questionText:"Q",sourceNumber:1,marks:10,nodes:[{key:"",parentKey:null,label:null,prompt:"Q",marks:10,answerable:true,depth:0,displayOrder:1}]},
      responses:{"":{text:"",revision:1}},
      assessment:{awarded:0,maximum:10,marks:{"":0},comment:null},
    }],
  });
  if(zero.delivery!=="theory") throw new Error("expected theory");
  assert.equal(zero.assessment && zero.assessment.status==="marked" ? zero.assessment.awarded : null,0);
  assert.equal(zero.questions[0].result?.awarded,0);
  assert.equal(zero.questions[0].result?.comment,null);
});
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

test("mixed papers group objective and theory without inventing official section labels", () => {
  const questions = [
    {
      attemptQuestionId: "o1",
      displayOrder: 0,
      flagged: false,
      itemType: "objective" as const,
      question: {
        questionId: "q1",
        version: 1,
        questionType: "objective" as const,
        questionText: "Obj?",
        topicId: null,
        topicName: null,
        sourceNumber: 1,
        options: [{ id: "a", label: "A", text: "One", displayOrder: 0 }],
      },
      selection: { optionId: "a", label: "A", text: "One" },
      selectionRevision: 1,
      feedback: null,
    },
    {
      attemptQuestionId: "t1",
      displayOrder: 1,
      flagged: true,
      itemType: "theory" as const,
      theoryNodes: [
        {
          key: "",
          parentKey: null,
          label: null,
          prompt: "Explain",
          marks: 4,
          answerable: true,
          depth: 0,
          displayOrder: 1,
        },
      ],
      responses: { "": { text: "Draft answer", revision: 1 } },
      question: {
        questionId: "q2",
        version: 1,
        questionType: "objective" as const,
        questionText: "Explain",
        topicId: null,
        topicName: null,
        sourceNumber: 2,
        options: [],
      },
      selection: null,
      selectionRevision: 0,
      feedback: null,
    },
  ] satisfies PastPaperSession["questions"];

  const sections = mixedPaperSections(questions);
  assert.equal(sections.length, 2);
  assert.deepEqual(sections[0], { id: "objective", format: "objective", indices: [0] });
  assert.deepEqual(sections[1], { id: "theory", format: "theory", indices: [1] });
  assert.equal(pastPaperQuestionAnswered(questions[0]), true);
  assert.equal(pastPaperQuestionAnswered(questions[1]), true);
  assert.deepEqual(sectionProgress(questions, sections[1].indices), {
    answered: 1,
    unanswered: 0,
    flagged: 1,
    started: true,
  });

  const mixedSession = {
    ...parsePastPaperSession(payload),
    paper: { ...parsePastPaperSession(payload).paper, paperType: "mixed" },
    questions,
  } as PastPaperSession;
  assert.equal(isMixedPastPaperSession(mixedSession), true);
  assert.equal(
    isMixedPastPaperSession(parsePastPaperSession(payload) as PastPaperSession),
    false,
  );
});

test("the section session renders the break before treating empty questions as an error", () => {
  const source = fs.readFileSync(
    "src/components/student/past-papers/past-paper-session-view.tsx",
    "utf8",
  );
  assert.match(
    source,
    /const isSectionBreak = sectioned && session\.section\.activeSection === "break";/,
  );
  assert.match(
    source,
    /session\.questions\.length === 0 && !isSectionBreak/,
    "a legitimate empty break payload must reach the Start Section B screen",
  );
  assert.match(source, /data-testid="start-section-b"/);
});

test("migration 140 isolates inconsistent expiry without fabricating completion", () => {
  const sql = fs.readFileSync(
    "supabase/migrations/20261206140000_140_mixed_score_finalize_catalogue_safety.sql",
    "utf8",
  );
  assert.match(sql, /question_snapshot ->> 'questionType'[\s\S]*?= 'objective'/);
  assert.match(sql, /when raise_exception then[\s\S]+sqlerrm = 'PRACTICE_ATTEMPT_INCONSISTENT'/);
  assert.match(sql, /raise warning 'student_learning_finalize_due skipped inconsistent attempt/);
  assert.doesNotMatch(sql, /when others then/);
  assert.match(sql, /revoke all on function public\.student_learning_finalize_due\(uuid\) from public, anon, authenticated;/);
  assert.doesNotMatch(sql, /grant execute on function public\.student_learning_finalize_due/);
  const handler = sql.slice(sql.indexOf("exception", sql.indexOf("student_learning_finalize_due")));
  assert.doesNotMatch(handler, /set status = 'auto_submitted'/);
});
