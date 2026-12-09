# TASKS — HelixSkill — Campaign: subject build-out

Started 2026-11-05. JC: *"Let's scrap the last two steps from the list and start a new campaign for
the project … building out all the skills for the other subjects necessary for the specific robotics
goals … with Claude in the desktop app and bring back the hierarchies soon."*

**Waiting for the first batch.** The campaign folder is `campaigns/subject-buildout/`.

The previous queue (core lessons, step 7) is preserved in Git: merged in PRs #24 and #25, its final
queue file at `63426b9`.

## Done: Proficiency Check (PR #38; real run PR #39)

JC's brief of 2026-12-08: a 10-question check per skill, written by a low-cost Claude model, graded
mostly by the app, saved with the skill. Evidence only: it never sets proficiency.
Plan: `docs/proficiency-check-plan.md`.

- [x] Plan written after reading the code and the docs
- [x] Phase 1: check store (attempts per node, status helpers, export/import with lessons)
- [x] Phase 2: generation in the main process (context, schema, validation, answer-key check, retry)
- [x] Phase 3: grading (MCQ and numeric locally, short answers in one batched request)
- [x] Phase 4: card button and badge, check view, results, flag, abandon
- [x] Phase 5: pass rule, Mark proficient with evidence, demonstration checklist, review items, HUD count
- [x] Phase 6: Settings ▸ Proficiency Check, usage and cap
- [x] Verification: unit tests (373), mocked integration test, Electron run (48 checks), screenshots, data unchanged
- [x] Real run: `m-add`, `m-absolute` (QUANT, 2026-12-08), `hx-elx-soldering-tht`, `hx-ai-python-ml-env` (QUAL, hands-on, 2026-12-09); see the plan
- [ ] JC: decide default models, pass threshold, required passes, question mix

## Done: Cyberpunk HUD theme (PR #34, follow-up PR #35)

JC's brief of 2026-11-06: a Cyberpunk HUD visual theme built as a design system (tokens, then a
component kit reviewed on a style guide, then the app). Rebased onto `main` after the AI lessons
merge (PR #33), so the lesson components are styled too.
Reference notes: `docs/cyberpunk-reference-notes.md`.

- [x] All reference images viewed; notes written
- [x] Phase 1: design tokens, bundled OFL fonts, Settings ▸ Appearance (theme, atmosphere, reduce motion, glow), contrast check
- [x] Phase 2: component kit and style-guide screen (Settings ▸ Developer ▸ Style guide), screenshots
- [x] **JC: review the style guide.** Approved by JC on 2026-11-06 ("cyberpunk-theme approve").
- [x] Phase 3: apply the kit to the app shell (header, learner HUD, skill card, legend, toolbar, lesson viewer, dialogs)
- [x] Phase 4: 3D map styling (vignette, grid, milestone rings, stage rings, reticle, frontier pulse, optional bloom) with fps measured
- [x] Verification and final report (2026-12-09, on `main` after PR #39; see `docs/cyberpunk-theme.md`)
- [ ] JC: make Cyberpunk HUD the default theme? Classic is still the default (`src/theme/appearance.js`)

## Done: AI lessons (PR #33)

JC's brief of 2026-11-06: replace the embedded lessons with on-demand 30-minute Claude lessons,
cached locally, and archive the reviewed lessons (never delete them). Plan: `docs/ai-lessons-plan.md`.

- [x] Plan written after reading the code and the docs
- [x] Phase 1: lesson store, migration (backup, dry run, apply), restore script, getLesson
- [x] Phase 2: one skill card for every node; lesson body removed from cards; demonstration checklist
- [x] Phase 3: generation pipeline in the main process (context, schema, validation, verification, streaming, retry, cache)
- [x] Phase 4: lesson viewer (math, code, answers, review/flag/regenerate) and review sessions use cached practice
- [x] Phase 5: settings, pricing config, usage and cap, pre-generate queue, export/import zip
- [x] Verification: unit tests, mocked integration test, real run on 3 skills (+1 numeric) with Haiku 5.5, counts and answers unchanged, restore checked, screenshots
- [ ] JC: decide the default model, the cap and how strict the answer check should be; review the branch

## Done: AI Guide (PR #32)

JC, 2026-11-06: *"build the cloud version with Claude, guidance only. Also create an automatic state
of the app where you can still use it offline but the AI is disconnected."* Notes: `docs/ai-guide.md`.

- [x] Main-process connection: key in safeStorage, states, auto-reconnect, monthly limit
- [x] Read-only tools, system prompt (guidance only), question loop and reply format
- [x] Guide panel, header indicator and a tour step
- [x] Tests: unit (22), end-to-end with a scripted client (44, with a restart)
- [x] JC: keep $10 a month; remember conversations and save summarized notes when data is saved
- [ ] JC: try it with a real key; decide the model

## Done: UX upgrade (PR #31)

JC's brief of 2026-11-06: make the app a learning tool (HUD, colours, helix structure, level of
detail, path mode, panel, header). Plan and measurements: `docs/ux-upgrade-plan.md`. No map data
changes; proficiency stays manual. Commit per phase.

- [x] Phase 0: read the code, plan, baseline fps (59.9) and before screenshots
- [x] Phase 1: learner HUD and frontier glow
- [x] Phase 2: colour system, palette check and interactive legend
- [x] Phase 3: milestone spine, stage rings, height ruler and course band labels
- [x] Phase 4: level of detail and label budget
- [x] Phase 5: path mode and 2D plan view
- [x] Phase 6: right panel (Today, skill list and skill card)
- [x] Phase 7: header, status, View popover and risky actions
- [x] Verification: tests, map SHA-256 unchanged, final screenshots and report

## Done since the campaign started: the Humanoid Protocol Droid Helix map

A new map, `Maps/Humanoid-Helix-Atlas.json`, was built on 2026-11-05 from a hierarchy JC authored in
the desktop app. It merges the Robotics Atlas with the humanoid helix taxonomy. Edition 1 (3,422
skills, 11,281 connections) was merged in PR #26; its queue file is at `f272516`.

**Edition 2** was built on 2026-11-06 on branch `humanoid-helix-map`, not pushed or merged. It has
3,696 skills and 12,138 connections (10,741 prerequisites), the longest chain is 81, and the top
level is 244. It adds 274 physics skills and 857 links and removes nothing. It keeps the
`humanoid-helix-v1` key, so answers already given on the helix map stay. All 18 validation checks pass.

- [x] Rebuild from `Humanoid-Helix-Extension 2.json`, then validate.
- [x] Unit tests (269 pass) and the helix end-to-end test (19 checks), with screenshots retaken.
- [x] Performance measured; import notes updated.
- [x] Rebuilt with JC's re-exported workbook (3,696 rows): 63 Atlas skills move onto the path, 410 stages change, and 9 tiers go from Enrichment to Core. The sheet now matches the graph exactly.
- [ ] JC: review the branch, then decide whether to push and merge it.

- Mapping decisions, validation, performance and the open decisions: `docs/humanoid-helix-import.md`.
- Rebuild: `node authoring/humanoid-helix/build-helix-map.mjs`. Validate:
  `node scripts/validate-humanoid-helix.mjs`.
- `Maps/Robotics-Atlas.json` is still the working Robotics Atlas, unchanged (`1212ad46…`). The helix map
  is a separate map, with its own answer family (`humanoid-helix-v1`).
- **Open decisions for JC:**
  - six domains with course fields, or 16 domains;
  - whether the Atlas tier becomes a node field;
  - whether to speed up drawing all connections at once;
  - the treatment of `rob3:X10`.

## Decisions recorded

- **Steps 8 and 9 are dropped** from `reports/scope/07-checkpoint.md` §2: the mathematics audit (the
  two same-ability duplicates and the "decomposes" relationship) and the extension pathways X01–X09.
  Nothing from them was started. The roadmap and `docs/SCOPE.md` record the change.
- **The supporting subjects are authored outside this repository**, by JC with Claude in the desktop
  app, and integrated here batch by batch.
- **Re-scoped on 2026-11-06 to the humanoid milestones I06–I09** on the helix map. Batches change
  only `Maps/Humanoid-Helix-Atlas.json`, and the Robotics Atlas stays as it is unless JC asks.

## What is ready

- `campaigns/subject-buildout/AUTHORING-BRIEF.md`, for Claude in the desktop app. It covers the
  goal (I06–I09 on the helix map), the scope, the rules (inclusion: every skill leads to I08 or I09;
  close each branch; granularity; reuse before adding; never touch existing skills; no answers), the
  id policy (`sss-<course>-<slug>`), the batch JSON format (version 2, with course, stage, tier, type
  and practice), the checks to run before delivery, and what happens on import.
- `campaigns/subject-buildout/handoff/Helix-Reference.json`: the reference for batches, exported from
  the helix map (edition 2, 3,696 skills, 9 milestones) with
  `node authoring/campaign/export-reference.mjs --helix`.
- `campaigns/subject-buildout/handoff/Atlas-Reference.json`: a read-only export of the working atlas
  (`1212ad46…`), with 1,955 skills, 46 branches and 5 milestones. It has ids, names, subjects,
  branches, descriptions, prerequisites and coverage flags, and no answers, positions or lesson text.
  Regenerate it with `node authoring/campaign/export-reference.mjs`. It describes the Robotics Atlas
  and is kept only in case a batch targets that map.
- `campaigns/subject-buildout/intake/`, where returned batches go.

## Intake, per batch (to be queued when a batch arrives)

1. **Starting state:** fingerprints, a backup, and the batch read in full.
2. **Reconcile:** each new skill against the live helix map, by id and by meaning; every edge
   endpoint; loops; inclusion (does each skill lead to I08 or I09?); stage order; and every
   `intoExisting` link.
3. **Checkpoint A:** JC approves the skills, any duplicates found, and each `intoExisting` link.
4. **Gated build in scratch.** No answer, existing skill, connection or lesson may change; only
  approved edges are added; helix levels and the layout are recalculated. **To build before the first
  batch:** the splits tool (`authoring/splits/`) targets the Robotics Atlas, so a helix batch needs
  its own step. That could be an extra input to `authoring/humanoid-helix/build-helix-map.mjs`, so a
  rebuild from the extension keeps the batches, plus a validator check per batch.
5. **Tests**, unit and end-to-end, plus a check that opens the map with the batch's skills.
6. **Checkpoint B:** JC opens the result and says go.
7. **Working map**, with a dated backup, then a pull request.
8. **Refresh `Helix-Reference.json`** (`--helix`), so the next batch sees the new skills.

## Still open (unchanged)

- The 44 evidence cards in `evidence-overrides.json`, and the "Physical work" wording on cards in the
  *circuit analysis or supervised measurement* mode (`reports/lessons/03-edition09-results.md`).
- Moving the project out of OneDrive.
- Deleting about 27 merged branches.
