/**
 * Representative English Language Paper 2 documents for tests and local acceptance runs.
 * Original practice material written for EPS (independent practice), not a WAEC paper.
 */
import { buildDocx, wordParagraph as p } from "./fixture-docx.ts";

const TITLE = "ENGLISH LANGUAGE 2026 PAPER 2 (INDEPENDENT PRACTICE SET)";

const SECTION_A = [
  p({ t: "SECTION A: ESSAY WRITING", b: true }),
  p({ t: "Answer one question only from this section. Your answer should be about 450 words long. All questions carry equal marks.", i: true }),
  p("1. You are the senior prefect of your school. Write a letter to your headteacher suggesting three ways of improving discipline among students."),
  p("2. Write an article suitable for publication in a national newspaper on the topic: The effects of social media on young people."),
  p("3. As the guest speaker at your school's speech and prize-giving day, write your speech on the topic: Hard work is the key to success."),
  p("4. Write a story which ends with the sentence: I have learnt never to judge people by their appearance."),
  p("5. You are the main speaker in a debate on the motion: Technology has done more harm than good to the youth. Write your contribution for or against the motion."),
];

const COMPREHENSION_PASSAGE = [
  "When the new market was opened in our town, many traders were reluctant to move from the old roadside stalls. They argued that customers would not travel the extra distance, and that the rents in the new building were beyond their means.",
  "The town council, however, was determined. Officials visited every trader and explained that the roadside stalls had become a danger to pedestrians and motorists alike. Within three months, the council promised, every trader would see an increase in sales.",
  "Some traders remained sceptical, but Auntie Esi, who had sold cloth on the roadside for twenty years, was the first to move. Her decision encouraged others. By the end of the year, the new market was so crowded that the council had to plan an extension.",
];

const SECTION_B = (withAnswers: boolean) => [
  p({ t: "SECTION B: COMPREHENSION", b: true }),
  p({ t: "Read the following passage carefully and answer all the questions on it.", i: true }),
  p("6. Read the passage below and answer the questions that follow."),
  ...COMPREHENSION_PASSAGE.map((paragraph) => p(paragraph)),
  p("(a) Why were the traders reluctant to move to the new market?"),
  ...(withAnswers ? [p("Answer: They feared that customers would not travel the extra distance and that the rents were too high.")] : []),
  p("(b) What two reasons did the officials give for moving the traders?"),
  ...(withAnswers ? [p("Answer: The roadside stalls endangered pedestrians and motorists, and sales would increase.")] : []),
  p("(c) What role did Auntie Esi play in the relocation?"),
  ...(withAnswers ? [p("Answer: She was the first to move and her decision encouraged the other traders.")] : []),
  p("(d) For each of the following words, find another word or phrase which means the same and can replace it as it is used in the passage:"),
  p("(i) reluctant"),
  ...(withAnswers ? [p("Answer: unwilling")] : []),
  p("(ii) sceptical"),
  ...(withAnswers ? [p("Answer: doubtful")] : []),
];

const SUMMARY_PASSAGE = [
  "Reading regularly brings many benefits to young people. It widens their vocabulary, because every book introduces new words and expressions in context.",
  "Reading also improves concentration. A student who reads for an hour each day learns to keep attention on one task, a skill that helps in every subject. In addition, books expose readers to the lives and cultures of other people, which makes them more tolerant.",
  "Finally, reading is an inexpensive form of relaxation. A library card costs little, yet it offers hours of enjoyment away from the pressures of school.",
];

const SECTION_C = [
  p({ t: "SECTION C: SUMMARY", b: true }),
  p({ t: "Read the following passage carefully and answer the questions on it.", i: true }),
  p("7. Read the passage below and answer the questions that follow."),
  ...SUMMARY_PASSAGE.map((paragraph) => p(paragraph)),
  p("(a) In four sentences, one for each, summarise the benefits of reading mentioned in the passage."),
  p("(b) In one sentence, state why the writer describes reading as inexpensive."),
];

export function englishPaper2Fixtures() {
  const heading = p({ t: TITLE, b: true });
  return {
    sectionA: buildDocx([heading, ...SECTION_A].join("")),
    sectionB: buildDocx([heading, ...SECTION_B(true)].join("")),
    sectionC: buildDocx([heading, ...SECTION_C].join("")),
    combined: buildDocx([heading, ...SECTION_A, ...SECTION_B(false), ...SECTION_C].join("")),
  };
}
