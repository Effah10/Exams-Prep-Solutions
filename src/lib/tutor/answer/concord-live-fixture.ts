/**
 * Observed live run 985fd9d1 approved English teaching bodies (pages 14–15).
 * Used for unpaid conflict/claim regression against the clipped-excerpt demotion.
 */
export const CONCORD_LIVE_PAGE_14_BODY = `Assessment Guidance
Award marks for each relevant point accurately stated, clear concise English, and
avoidance of irrelevance or repetition. Penalise lifting, redundancy and exceeding
the word limit significantly.
Common Mistakes
Including background information not required; writing in one long sentence;
copying phrases verbatim.
Revision Summary
Identify the demanded points first. Write short, accurate sentences in your own
words. Stay within the word limit.
Chapter 7: Grammar and Structure
Learning Objectives
Curriculum: Apply knowledge of grammatical structures. Syllabus Paper 1
Structure: patterns of changes in word-forms (number, tense, degree); patterns in
which word categories combine; use of structural words (conjunctions, determiners,
prepositions); sequence of tenses; matching of pronouns with antecedents; correct
use of prepositions; concord.
Explanation
1. Concord (Subject–Verb Agreement) - Singular subject → singular verb; plural
subject → plural verb. - Subjects joined by “and” normally take a plural verb. -
Subjects joined by “either…or” or “neither…nor” agree with the nearer subject. -
Either the teacher or the students are responsible. - Neither the students nor the
teacher is responsible. - Collective nouns (committee, team, government): both
singular and plural agreement are possible. Use the singular when the group is
regarded as a single unit (“The committee has decided to postpone the meeting”).
Use the plural when the focus is on the individual members (“The committee have`;

export const CONCORD_LIVE_PAGE_15_BODY = `disagreed among themselves”). Context determines which is appropriate; neither
form is automatically wrong. - Indefinite pronouns (everyone, somebody, each) are
normally singular.
2. Sequence of Tenses When the reporting verb is in the past, a subordinate verb is
often shifted back in time (backshift): - She said that she was tired. - He told me he
had finished the work. However, backshift is not compulsory in every case. If the
situation is still true or is regarded as still relevant at the moment of speaking, the
original tense may be retained: - She said she is coming tomorrow. (acceptable if the
coming is still in the future from the present moment) The choice depends on the
speaker’s perspective and the context. Both forms can be grammatically appropriate
depending on whether the speaker wishes to emphasise the past reporting moment or
the continuing relevance of the original statement.
3. Prepositions Common fixed combinations: interested in, good at, responsible for,
depend on, succeed in, afraid of. Avoid unnecessary prepositions (“discuss about” →
“discuss”).
4. Pronouns and Antecedents Pronouns must agree in number and gender with
their antecedents and must have clear reference. - Everyone must bring his or her
textbook. (Traditional formal style) - Everyone must bring their textbook. (Widely
used in contemporary English; both forms appear in modern writing. Choice may
depend on the formality of the context.)
5. Sentence Structure and Variety Use a mixture of simple, compound and
complex sentences. Avoid run-on sentences and fragments.
Worked Examples
• “Neither the books nor the pen is on the table.” (verb agrees with the nearer
subject “pen”)
• “The committee has decided to postpone the meeting.” (group treated as a unit)
• “The committee have not yet agreed among themselves.” (focus on individual
members)
• “She said she was tired.” (backshift after past reporting verb)
• “She said she is coming tomorrow.” (original tense retained because the event is
still future)
Common Mistakes and Corrections
• Always using plural after “either/or”. Correction: look at the nearer subject.`;

export const CONCORD_LIVE_QUESTION =
  "How does subject–verb concord work with “either…or” and “neither…nor”?";

export const CONCORD_LIVE_ANSWER =
  'With subjects joined by "either…or" or "neither…nor", the verb agrees with the nearer subject. For example, "Either the teacher or the students are responsible" (plural verb because "students" is nearer) and "Neither the students nor the teacher is responsible" (singular verb because "teacher" is nearer).';

/** Observed live answer on run 989d16a1 (books/pen worked example from page 15). */
export const CONCORD_LIVE_BOOKS_ANSWER =
  'With subjects joined by "either…or" or "neither…nor", the verb agrees with the nearer subject. For example, "Neither the books nor the pen is on the table" uses the singular verb "is" because the nearer subject "pen" is singular.';

export const CONCORD_FRESH_QUESTION =
  "For either…or and neither…nor under subject–verb concord, which subject does the verb agree with?";

/** Observed live question on run aa90dfae (manual worked-example ask). */
export const CONCORD_MANUAL_EXAMPLE_QUESTION =
  "Explain the nearer subject rule for either/or and neither/nor, using an example from the approved English teaching manual.";

/** Observed live answer on run aa90dfae — attributes the example to the manual. */
export const CONCORD_MANUAL_EXAMPLE_ANSWER =
  'Under the nearer subject rule, when subjects are joined by "either…or" or "neither…nor", the verb agrees with the subject nearer to it. The manual\'s worked example is "Neither the books nor the pen is on the table," where the verb "is" agrees with the nearer subject "pen." It also warns against always using a plural verb after "either/or" and advises looking at the nearer subject.';
