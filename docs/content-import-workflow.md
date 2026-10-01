# Importing client question documents

**Status:** designed, with a local extraction prototype. The Import Centre is **not built** and there is no production change. The Question Bank groundwork (optional topics, Unclassified difficulty and publication dates) is built locally as migration 020 and is not applied live (`docs/020-optional-topics-runbook.md`).

The client supplied a first real document (WASSCE 2022 Social Studies Paper 1, objective). It was used to design and validate the extractor locally, and it is not stored in the repository. Until the Import Centre ships, questions are entered manually with *Add multiple questions* or *Add another after saving*.

| Document | Purpose |
| --- | --- |
| `docs/question-import/wassce-2022-sample-inspection.md` | What the sample contains, confirmed anomalies, and questions for the client |
| `docs/question-import/extraction-prototype.md` | How the extractor works, how to run it, supported and deferred formats |
| `docs/question-import/architecture-proposal.md` | Exam papers, one master bank, optional topics, Unclassified difficulty, staging, security, eligibility, UI plan |
| `docs/question-import/implementation-plan.md` | Phases with acceptance checks, and the decision log |

## Changes from the earlier plan

- **Papers, not just topics.** The source structure is Subject → Exam paper → Questions. A Paper details step confirms the paper's details (subject, examination, year, paper number and type, optional session, source country, duration and instructions) and keeps each question's original number and order.
- **Topics are optional.**
  - The client's documents have no topics, so imported questions may have no topic assigned.
  - Topics are still never created automatically.
- **Difficulty may be Unclassified,** instead of defaulting to "medium" (shown as Standard).
- **Staging before drafts.**
  - Extracted items live in a private review area where incomplete items are allowed.
  - Only reviewed items with a confirmed answer become bank drafts.
  - Publishing stays a separate step that needs `content.publish`.
- **Answer candidates are never answers.** Bold marking (confirmed as the client's convention) pre-selects a candidate with its evidence shown. A person confirms it, individually or by explicit bulk confirmation of structurally valid items.

## Still flagged, never guessed

Missing or multiple marked answers; irregular options or numbering; text that seems to belong to another question, such as a misplaced explanation; unsupported tables, images or equations; missing paper details; and similarity to existing questions, which never causes an automatic merge.

## Out of scope for the first version

PDF, scanned documents (OCR), AI answer inference or classification, automatic topic creation, publishing without review, advanced mock generation, and importing several documents at once.
