# Proficiency Check: plan and decisions

JC's brief of 2026-12-08. A Proficiency Check is a 10-question quiz on one skill. A low-cost Claude
model writes it, the app grades most of it locally, and the attempt is saved with the skill. It is
evidence for proficiency and never sets proficiency. The work is on branch `proficiency-check`,
committed per phase and not pushed. The phase checkboxes are in `Tasks/TASKS.md`.

## What the code does today (read before writing)

- **The lesson system exists** (PR #33, `docs/ai-lessons-plan.md`), so the check builds on it.
  - `desktop/lesson-gen.cjs` holds the prompt, schema, structured streaming request, validation,
    QUANT verification and the retry.
  - `desktop/lessons.cjs` holds the IPC side: settings, monthly usage, the cap and `availability()`.
  - `desktop/lesson-store.cjs` holds `userData/lessons/<map>/<node>.{ai,archive}.json`.
  - `src/lessons.js` holds `getLesson(graph, node)`.
  - `src/lesson-context.js` holds `buildLessonContext`, `practiceOf` and `safetyRequired`.
- **The Claude client** is the Guide's (`desktop/guide.cjs`). It runs in the main process with
  `@anthropic-ai/sdk` 1.6.0, and the key is in Electron `safeStorage` (`userData/guide/api-key.bin`)
  or `ANTHROPIC_API_KEY`. The page has no network access and never sees the key.
- **The skill card** (`src/skill-card.js`) is one component for every node. Milestones and
  checkpoints get a demonstration checklist (their prerequisites) instead of the lesson button.
- **Proficiency** is `node.proficiency80` plus the shared record (`src/proficiency.js`,
  `desktop/proficiency-store.cjs`). It is written only by the learner's Yes, No or Clear, through
  `commit()` in `src/app.js`.
- **Guided review** (`src/review.js`, `src/review-dialog.js`) walks a queue of node ids from the
  bottom of the map up. Each item is one skill, and the dialog can show practice for it
  (`practiceFor` / `renderPractice`, today the cached lesson practice). There is no spaced
  scheduling. The HUD shows "Review in progress · N left".
- **Hands-on demonstration for ordinary skills** has no record today. AI lessons describe a
  demonstration and its evidence, but nothing tracks whether it was done.

## Docs checked (platform.claude.com, 2026-12-08)

- **Models:** `claude-haiku-5-5` and `claude-sonnet-5-5` are current. Prices per million tokens are
  unchanged from `desktop/claude-pricing.json`, which is re-stamped `checked: 2026-12-08`.
  - Haiku 5.5: $0.10 in, $0.125 cache write, $0.01 cache read, $0.50 out (prompts up to 100k
    tokens).
  - Sonnet 5.5: $2 in, $2.50 cache write, $0.10 cache read, $10 out.
- **Structured output:** `output_config.format` with a JSON schema. `minItems` may only be 0 or 1
  and `maxItems` is not supported, so counts are checked locally. At most 16 union-typed
  (nullable) fields are allowed per request.
- **Prompt caching:** top-level `cache_control: { type: "ephemeral" }` caches the stable system
  prompt. Short prompts under the model's minimum simply don't cache.
- **Thinking:** adaptive thinking is on by default on both models, and `effort` is set in
  `output_config`. Forced `tool_choice` is not used: structured output replaces it.
- **Refusal fallback:** Sonnet 5.5 uses server-side `fallbacks: "default"`. Haiku 5.5 has none.

## Design

**Everything with a key lives in the main process:** `desktop/check-gen.cjs` (prompts, schemas,
validation, the answer-key check), `desktop/check-grade.cjs` (number and unit parsing, local
grading, the batched short-answer grader), `desktop/check-rules.cjs` (pass rule and status),
`desktop/check-store.cjs` and `desktop/checks.cjs` (IPC side). The renderer gets:
- questions with every key field stripped (`publicQuestions`) while an attempt is open;
- the full result only after submit;
- statuses for the card badges.

**Store.** Files are at `userData/checks/<map>/<node>.checks.json`, using the lesson store's folder
naming. One file per node holds the attempts list and the node's demonstration checklist.
- Each attempt record has: `attemptId`, `nodeId`, `createdAt`, `submittedAt`, `promptVersion`,
  `genModel`, `gradeModel`, `inputHash`, `questions` (with key), `responses`, `perQuestionResult`,
  `score`, `outOf`, `passed`, `tokensIn`, `tokensOut`, `cost`, `status`, `flags` and
  `verification`.
- `status` is one of `in-progress | graded | flagged | abandoned`.
- Helpers: `getAttempts`, `getCheckStatus`, `saveAttempt`. The check files ride in the existing
  lesson export zip under `checks/`, and import only adds.

**Generation** is one structured request to `checkGenModel` (default Haiku 5.5), with the system
prompt cached.
- **Context:** `buildLessonContext` plus the cached lesson's objectives and key terms, its practice
  prompts as `avoid`, and the stems of the last two attempts as `doNotRepeat`.
- **Question schema:** one flat object with nullable per-type fields (under the 16-union limit). A
  numeric question also carries `checkExpression`, an arithmetic expression over the stated
  values that the app evaluates itself.
- **Local validation** checks counts by type (the mix in `desktop/check-config.json`), 4 choices,
  tolerances, rubric points, unique ids, and at least 2 safety or procedure questions on hands-on
  skills.

**Answer-key check.** It runs for every numeric question:
1. If `checkExpression` parses, it is evaluated locally (a small parser with no `eval`).
2. Otherwise one short request to `checkGradeModel` re-solves the stems without the key.
3. A disagreement first regenerates that question, then replaces it with a new one.
4. If 10 verified questions can't be reached, the attempt is saved as `flagged` and the learner is
   told. Nothing is shown.

A local check only catches arithmetic that disagrees with the stated answer, not a wrong setup, and
the report says so.

**Grading** happens after submit:
- **MCQ:** exact match.
- **Numeric:** the number is parsed (commas, unicode minus, `1.2e-3`, `1.2×10^-3`, `3/4`). A unit
  is converted when the dimensions match. A wrong dimension is wrong, with a "unit" note. The
  value is compared within tolerance.
- **Short answers:** one batched structured request to `checkGradeModel` (default Sonnet 5.5) for
  all of them, judged against the rubric only.

The score is correct answers out of the questions kept. A question the learner flags as a wrong
key is excluded from the adjusted score, and both scores are shown.

**Pass rule.** It is in `desktop/check-config.json` and editable in Settings.
- A pass needs at least 80% (8/10).
- 2 passes are required, on days at least 2 apart.
- Status, in this order: `ready`, then `needs-demonstration` (a fifth value: hands-on with the passes
  but the checklist not done), then `failed-last`, then `passed-once` (with the earliest retake
  date), then `none`.

**Mark proficient.** A button on the card is enabled only when the status is `ready`. It goes
through the same `commit()` as Yes, and the shared-record entry gains an optional
`evidenceAttemptIds`. The plain Yes button on the card asks "No passing check on record. Mark
proficient anyway?" when there is no passing check.

**Hands-on.** A skill counts as hands-on when its practice mode is `hands-on`, or its name or
description matches the safety topic words (electrical, battery, power tool, welding, machine and
so on).
- Course-wide safety (every ELX skill) does not count: many ELX skills are pure analysis.
- Its card shows a demonstration checklist, which the learner ticks. The items come from the
  lesson's demonstration evidence, or one generic item if there is no lesson.

**Review.** Missed questions from graded checks show in the guided review for that skill, beside
the lesson practice. A new start option reviews only the skills with missed questions. Skills
without checks keep exactly today's queue.

**Usage.** Checks count in the lessons usage file and the same monthly cap. The cap blocks
generation and grading requests.

## Decisions to confirm with JC

1. **Default models:** Haiku 5.5 to generate and Sonnet 5.5 to grade short answers.
2. **Pass threshold:** 8/10.
3. **Required passes:** 2, at least 2 days apart.
4. **Question mix:** QUANT 3 MCQ, 5 numeric, 2 short; QUAL 4 MCQ, up to 2 numeric (else MCQ), 4
   short.
5. **The "No passing check" confirmation is on the card's Yes button only.** Guided review and
   "mark the whole chain" keep working without it. Otherwise a 3,000-skill review would ask every
   time.
6. **What counts as hands-on** for the demonstration requirement (see above).
