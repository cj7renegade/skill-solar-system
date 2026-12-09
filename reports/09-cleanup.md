# 09 — Cleanup session (started 2026-12-08)

JC's brief: stop finished work piling up. Make the project safe to work on (out of OneDrive), get
the finished branches merged, unblock the real API runs, and leave a clear record. No new
features. Rules for every phase:
- never change maps, answers, lessons or check attempts;
- never delete; anything removable goes to `Archive/<date>-cleanup/`, and only after JC approves;
- back up first;
- never touch the API key;
- stop at each checkpoint.

## Phase 0 — Starting state (2026-12-08, in `C:\Users\hilli\OneDrive\Desktop\HelixSkill`)

### Git

- **Current branch:** `proficiency-check` at `da51dc1`.
- **Working tree:** clean apart from JC's 4 untracked reference files at the root, which are left
  alone: `Helix Map Builder Specification.pdf`, `Humanoid Protocol Droid Complete Knowledge
  Map.docx`, `Humanoid-Protocol-Droid-Skills.xlsx` and `Reference Design/`.
- `git fetch origin` was run first.

| Local branch | vs `main` (behind/ahead) | vs `origin/main` | Upstream | Merged into `origin/main`? |
| --- | --- | --- | --- | --- |
| `main` | 0 / 0 | 0 / 0 | `origin/main` | — |
| `proficiency-check` | 0 / +10 | 0 / +10 | none (not pushed) | **no** |
| `cyberpunk-theme` | 10 / 0 | 10 / 0 | `origin/cyberpunk-theme` | yes (PR #34) |
| `fix-theme-choice` | 7 / 0 | 7 / 0 | `origin/fix-theme-choice` | yes (PR #35) |

- **Remote branches besides `main`:** `cyberpunk-theme`, `fix-theme-choice`,
  `map-overlay-toggles` (PR #36) and `next-up-lowest-per-course` (PR #37). All four are merged.

### The three branches in the brief: the starting picture has moved on

| Branch | State found |
| --- | --- |
| `humanoid-helix-map` | **Already merged.** Edition 1 went in with PR #26 and edition 2 with **PR #28** (`dc44a14`, 2026-11-06). The branch no longer exists locally or on origin. `Maps/Humanoid-Helix-Atlas.json` on disk is edition 2: 3,696 skills and 12,138 connections. |
| `cyberpunk-theme` | **Already merged** in **PR #34** (`f18caaa`), with a follow-up fix in PR #35 (`f9bb9bc`). It is 0 commits ahead of `main`. Its last task-list box, "Verification and final report", was never ticked, so that work is still open, but it can only be done on `main` now. |
| `proficiency-check` | **The only unmerged branch.** Its base is `37a4176` (`main` after PR #37). It has 10 commits, changes 54 files, and is not pushed. |

- **Overlap and conflicts:** with only one unmerged branch, the question is whether it collides
  with `main`. `git merge-tree --write-tree main proficiency-check` says it merges cleanly, with no
  conflicts.

### Maps (top level), SHA-256

| File | Bytes | Modified | SHA-256 |
| --- | --- | --- | --- |
| `Humanoid Protocol Droid Helix.json` | 9,712,211 | 2026-11-06 | `4e1eac54fb3393d95137e82c6d251ce475fb778bbf4b3e0b3d98d5777a4b983d` |
| `Humanoid-Helix-Atlas.json` | 10,255,688 | 2026-11-06 | `7a56b77542734ac7804ed0010107bc30c5c09c7b75d33019f0fdbbf382f88e23` |
| `Robotics-Atlas.json` | 6,193,544 | 2026-11-06 | `5fcd3703b97326797ddb4674df517d106b5718b80f04b6aae96a7114506b0a34` |
| `Skill-Solar-System.json` | 5,397,564 | 2026-09-13 | `8e170740169f857458109f50a46b1d7feabb98e4add850350261fce8c22dba51` |

- **`Robotics-Atlas.json` is no longer `1212ad46…`,** the hash TASKS.md quotes. It changed on
  2026-11-06, when the AI-lessons migration (PR #33) moved its embedded lessons into the lesson
  store. The graph and answers were unchanged; see `docs/ai-lessons-plan.md`, "Migration". The
  backup of the earlier version is in `backups/pre-ai-lessons/`.
- **`Maps/` is not tracked by Git** (`docs/PLATFORM.md` §2.5). So no branch carries map files;
  only the build scripts and source data are in Git.

### Unit tests on `main`

`npm run build`, then `npm test`: **349 tests, 343 pass, 0 fail, 6 skipped.** The 6 skipped are the
tests that need real map files passed in.

### Backup

- **Command:** `scripts\backup-user-data.ps1`, the same script `Backup-User-Data.cmd` runs.
- **Before running it:** the app was closed, and there were 6 existing backups. The script keeps
  the newest 10, so it had nothing to delete.
- **Result:** 940 files (158.6 MB) copied and checked by SHA-256. "Verification: PASSED". 7
  backups are now kept, and none was removed.
- **Saved in:** `C:\Users\hilli\OneDrive\HelixSkill Backups\2026-12-08_233950\`. That folder holds
  `Maps\` and `skill-solar-system\`, which is everything in `%APPDATA%\skill-solar-system`: answers,
  lessons, checks, sessions and settings.
- **Note for later:** the script deletes backups beyond the newest 10. Under this session's "never
  delete" rule it can safely run 3 more times before it would remove one.

## Phase 1 — Copied out of OneDrive (2026-12-08)

**Cloud-only check.** I checked 2,076 files (everything except `node_modules`), including `Maps/`,
`backups/` and `.git/`, for OneDrive's "not downloaded" attributes. None had them, so the copy was
safe.

**Copy.** The original was copied, not moved, with:

`robocopy <OneDrive>\Desktop\HelixSkill C:\Dev\HelixSkill /E /COPY:DAT /DCOPY:DAT /XD <src>\node_modules <src>\dist <src>\release`

- Only the top-level `node_modules`, `dist` and `release` are skipped. They are the only folders
  with those names outside `node_modules`, and they get rebuilt.
- The result was 1,925 files and 528 folders (547 MB), with 0 failures. Robocopy's exit code 1
  means "copied, no failures".

**Verification.**

| Check | Result |
| --- | --- |
| Every file, hashed (SHA-256) in both places | 1,925 compared: 0 missing, 0 different, 0 extra |
| File counts | `Maps/` 167 = 167 · `backups/` 346 = 346 · `Archive/` 197 = 197 · `packages/` 241 = 241 · `.git/` 437 = 437 |
| `git fsck --full` | No errors in either copy. Both list the same 3 "dangling" objects: harmless leftovers from earlier comparison runs, which git removes by itself. |
| `git status` | Identical: branch `proficiency-check` at `da51dc1`, with the same 4 untracked JC files plus this report |
| `Maps/*.json` SHA-256 | All 4 identical to Phase 0 |

**Paths.**
- `desktop/main.cjs` line 14 sets `MAPS_DIR = path.join(__dirname, '..', 'Maps')`. It is relative to
  the app, so "Your maps" follows the folder.
- The app's own data (answers, lessons, checks, the API key) is in `%APPDATA%\skill-solar-system`,
  not in the project, so it is shared by both copies.
- No tracked source file names an OneDrive path. The only OneDrive mentions are the backup
  script's destination and the stress tools, which refuse to write into OneDrive.

**From here on, work continues in `C:\Dev\HelixSkill`.** The OneDrive folder is left exactly as it
was, apart from this report's Phase 0 section, until JC confirms the new folder works.

## Phase 2 — `proficiency-check` made ready to merge (2026-12-09, in `C:\Dev\HelixSkill`)

**Setup.** `node_modules` was not copied in Phase 1, so `npm ci` was run, then `npm run build`.
`git fetch origin`: `origin/main` is still `37a4176`, so the branch is 0 behind and 10 ahead, and
the merged result is the branch itself.

**Unit tests (`npm test`):** 387 tests, 381 pass, 0 fail, 6 skipped (the real-map tests, as on
`main`).

**Electron suites (temporary data folders):**

| Suite | Result |
| --- | --- |
| `lessons`, `review` (41), `cyberpunk`, `tour`, `deselect`, `draft-warning` | pass |
| `learner` | skipped itself (needs `SSS_HELIX_MAP`), as before |
| `guide` | fails at "the new conversation is saved separately": the known failure that also happens on `main`. The branch changes no Guide file. |
| `checks` | **failed twice in a row, then fixed: 48 pass** |

**The `checks` failure.** It is a test problem, not an app bug. Commit `1542b57` made the
near-duplicate rule compare numbers as well as words. The test's made-up retake prompts
(`Retake 2, item 1: zz2a0 zz2b0 …`) have only two real words ("retake", "item") and almost the
same digits, so every question counted as a repeat, the retake was flagged and never opened. The
suite had not been rerun after that commit. The filler is now spelled in letters
(`tests/checks-e2e.mjs`); no app code changed.

**Screenshots.** The suite rewrites `docs/screenshots/proficiency-check/`; the committed images
were restored afterwards.

**Out-of-date notes corrected.** `Tasks/TASKS.md` still said the real run was blocked by a refused
key. In fact `m-add` and `m-absolute` ran for real on 2026-12-08 (`docs/samples/checks/`). The task
line and the old "Real run: pending" section now say so. The hands-on and QUAL skills
(`hx-elx-soldering-tht`, `hx-ai-python-ml-env`) have still not been run. That belongs to the
"unblock the real API runs" work.

**Data.** `Maps/*.json` SHA-256: all 4 match Phase 0. No answers, lessons or checks were touched.

**Checkpoint: waiting for JC.** The changes are uncommitted (3 files). Proposed next steps:
1. commit them on `proficiency-check`;
2. push the branch and open a PR to `main`;
3. merge only after JC approves.

The 4 JC decisions in the plan (models, pass threshold, required passes, question mix) are still
open. They are settings with defaults, so they don't block the merge.

**After the checkpoint (JC approved: commit, push, PR).** I committed the changes as `09cac19` on
`proficiency-check`, pushed the branch to `origin` (it now tracks `origin/proficiency-check`), and
opened **PR #38** into `main`. It is not merged; that waits for JC.

**Merged.** JC approved, and **PR #38** was merged with a merge commit, as earlier PRs were
(`4761f8a`). The `proficiency-check` branch is kept, locally and on origin. On `main`: build OK,
`npm test` 381 pass, 0 fail, 6 skipped.

## Phase 3 — Real API runs (2026-12-09, branch `real-api-runs` from `main` at `4761f8a`)

**Was anything still blocked?** No. The "key refused" note in `Tasks/TASKS.md` was out of date
(Phase 2). The key the app saved works: the run script reports "Guide connection: online (key
found)". The key was only used through the app's own code, never read, printed or changed.

**Real-run status by feature:**

| Feature | Real run |
| --- | --- |
| AI lessons (PR #33) | Done before (3 skills + 1 numeric, `docs/ai-lessons-plan.md`) |
| Proficiency Check, QUANT | Done 2026-12-08 (`m-add`, `m-absolute`) |
| Proficiency Check, QUAL and hands-on | **Done now** (below) |
| AI Guide (PR #32) | JC to try it in the app ("try it with a real key"); the key now connects |

**This run:** `npx electron scripts/real-check-run.cjs hx-elx-soldering-tht hx-ai-python-ml-env`.

| Skill | Questions kept | Repairs | Score (scripted) | Cost |
| --- | --- | --- | --- | --- |
| `hx-elx-soldering-tht` | 10/10 | none | 7/10, as expected | $0.0117 |
| `hx-ai-python-ml-env` | 10/10 | none | 7/10, as expected | $0.0125 |

- Total about **$0.024**. Everything was written to a temporary folder.
- The maps, lessons, proficiency and the real check store were unchanged (883 files hashed before
  and after).
- The soldering questions were read: they are on topic, with 2 safety questions and 3 procedure
  questions.
- The script overwrote the tracked `docs/samples/checks/run-summary.json`. The new one is saved as
  `run-summary-2026-12-09.json`, and the original was restored.
- `Tasks/TASKS.md` (real run ticked) and `docs/proficiency-check-plan.md` ("Real run, part 2")
  were updated.

**Checkpoint: waiting for JC.** Uncommitted on `real-api-runs`: 2 doc edits and 3 sample files.
Proposed: commit, push, open a PR to `main`. Still JC's: try the Guide with the key, and the 4
Proficiency Check defaults.

**After the checkpoint (JC approved: commit, push, PR).** I committed the changes as `4b2c989` on
`real-api-runs`, pushed the branch to `origin`, and opened **PR #39** into `main`. It is not merged;
that waits for JC.

**Merged.** JC approved, and **PR #39** was merged with a merge commit (`2d06323`). The
`real-api-runs` branch is kept.

## Phase 4 — Cyberpunk theme: verification and final report (2026-12-09, branch `cyberpunk-verification` from `main` at `2d06323`)

The cyberpunk branch was merged (PR #34, #35) with its last box, "Verification and final report",
unticked. It was done here, on `main` after all later merges.

| Check | Result |
| --- | --- |
| Contrast (`scripts/check-contrast.mjs`) | 28 / 28 pass |
| `npm test` | 381 pass, 0 fail, 6 skipped |
| `styleguide-e2e` | 19 pass |
| `cyberpunk-e2e` | 17 pass |
| `learner-e2e` on a copy of the Humanoid map | 49 pass |
| `checks-e2e` | 48 pass |
| `theme-fps` on a copy of the Humanoid map | 59.9 / 59.5 / 59.9 fps in all 3 appearances, the same as when the theme was built |

- `Maps/Humanoid-Helix-Atlas.json` is unchanged. The screenshots the suites rewrite were restored.
- `docs/cyberpunk-theme.md` gains a "Verification and final report" section.
- `Tasks/TASKS.md`: that box is ticked. The out-of-date "In progress … not pushed" headers for
  Proficiency Check and Cyberpunk now read "Done" with their PRs.
- **Found, left for JC:** Classic is still the default theme, although the code comment ties
  Cyberpunk becoming the default to the style-guide approval (given 2026-11-06). Added to TASKS
  as a JC decision; not changed.

**Checkpoint: waiting for JC.** Uncommitted on `cyberpunk-verification`: 2 doc files. Proposed:
commit, push, open a PR to `main`.

**After the checkpoint (JC approved: commit, push, PR).** I committed the changes on
`cyberpunk-verification` (`371b1c2`), pushed the branch, and opened **PR #40** into `main`. It is not merged; that
waits for JC.

**Merged.** JC approved, and **PR #40** was merged with a merge commit (`ad51a92`). The
`cyberpunk-verification` branch is kept. `git branch -a --no-merged origin/main` lists nothing:
**every branch is now in `main`.**

## Phase 5 — Switching over to `C:\Dev\HelixSkill` (2026-12-09)

**The desktop shortcut was the last thing pointing at OneDrive.** `HelixSkill.lnk` on the desktop
started `C:\Users\hilli\OneDrive\Desktop\HelixSkill\node_modules\electron\dist\electron.exe` on the
OneDrive folder. There was no taskbar pin, no Start-menu entry, no old `Skill Solar System.lnk`,
and no copy of the app running.

- The old shortcut was backed up to `backups\2026-12-09-cleanup\HelixSkill.lnk.onedrive-target`
  (`backups/` is ignored by Git).
- It was recreated with the project's own `scripts\create-desktop-shortcut.ps1`, run from the new
  folder. Now: target `C:\Dev\HelixSkill\node_modules\electron\dist\electron.exe "C:\Dev\HelixSkill"`,
  start in `C:\Dev\HelixSkill`, icon `desktop\icon.ico`, app id `local.skillsolarsystem.atlas`.
  The app id is unchanged, so a pinned icon still groups with the window.

**The OneDrive copy.** `OneDrive\Desktop\HelixSkill` no longer exists: JC renamed it to
`OneDrive\Desktop\HelixSkillOldOnedrive` (2026-12-08 22:13). So the old shortcut was already
broken. The folder was not opened or changed. Its Git copy is now behind (no PRs #38–#40), so it
should not be worked in.

**Other paths, re-checked:**
- `MAPS_DIR` is relative to the app (Phase 1).
- The app's data is in `%APPDATA%\skill-solar-system`, shared by both copies.
- `Launch-Windows.cmd` and `Create-Desktop-Shortcut.cmd` use their own folder (`%~dp0`).
- The only remaining OneDrive path is the backup destination, `OneDrive\HelixSkill Backups`, which
  is intended.

**Checkpoint: waiting for JC.**
1. Open HelixSkill from the desktop shortcut and confirm your maps, answers and lessons are
   there.
2. Decide what to do with `HelixSkillOldOnedrive`. Under the cleanup rules nothing is deleted:
   keep it as it is, or move it to an archive location JC chooses.
3. The cleanup report itself (`reports/09-cleanup.md`) is untracked. The other reports are in Git,
   so the proposal is to commit it on a branch and open a PR.

**JC confirmed (2026-12-09):** found the desktop shortcut; the app opens and works from
`C:\Dev\HelixSkill`. The OneDrive copy (`HelixSkillOldOnedrive`) is left as it is until JC decides.
