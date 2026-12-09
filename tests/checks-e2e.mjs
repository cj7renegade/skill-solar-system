// Electron checks for Proficiency Checks with a scripted Claude client (tests/electron-launcher.cjs:
// no request leaves the computer). The card's Proficiency Check button and badge; milestones have
// none; the check view with every question on one page and no key anywhere in the page before
// submitting; grading and results grouped by objective; flagging a key; abandoning; offline with
// past checks still open. Screenshots go to docs/screenshots/proficiency-check/.
//
//   node tests/checks-e2e.mjs            (SSS_CHECK_FIXTURE may name real question sets to show)
import { writeFileSync, readFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launchApp, checker, sleep } from './e2e-harness.mjs';

const { check } = checker();
const ROOT = path.resolve(import.meta.dirname, '..'), SHOTS = path.join(ROOT, 'docs', 'screenshots', 'proficiency-check');
mkdirSync(SHOTS, { recursive: true });
const node = (id, name, extra = {}) => ({ id, name, domain: 'Electronics', description: `About ${name}.`, pinned: false, position: [0, 0, 0], proficiency80: null, ...extra });
const map = {
  schemaVersion: 1, title: 'Checks test map', metadata: { atlasFamily: 'checks-test-v1' },
  nodes: [
    node('v', 'Voltage basics', { proficiency80: true, position: [-30, 0, 0] }), node('i', 'Current basics', { proficiency80: true, position: [30, 0, 0] }),
    node('ohm', 'Ohm\'s law', { position: [0, 20, 0], courseCode: 'ELX', helixType: 'QUANT', helixPractice: 'hands-on', helixTier: 'Core', description: 'Relate voltage, current and resistance, and measure them safely on a bench.' }),
    node('ms', 'First circuit milestone', { nodeKind: 'milestone', position: [0, 45, 0] }),
    node('kcl', 'Kirchhoff current law', { position: [20, 30, 0], helixType: 'QUANT', description: 'Currents into a node sum to zero.' })
  ],
  edges: [{ source: 'v', target: 'ohm', type: 'prerequisite' }, { source: 'i', target: 'ohm', type: 'prerequisite' }, { source: 'ohm', target: 'ms', type: 'prerequisite' }, { source: 'ohm', target: 'kcl', type: 'prerequisite' }]
};
// Retakes get new stems (a repeated set is refused): fixtures 2 and 3 are the same keys, reworded.
const dir = mkdtempSync(path.join(tmpdir(), 'sss-checks-e2e-'));
const base = JSON.parse(readFileSync(path.join(ROOT, 'tests', 'fixtures', 'check-quant.json'), 'utf8'));
// Filler words are letters only (digits spelled a-j): the near-duplicate check compares numbers as
// well as words, so digit-heavy filler would make every item in a set look like a repeat.
const spell = k => String(k).replace(/\d/g, d => 'abcdefghij'[d]);
const variant = n => { const f = structuredClone(base); f.questions.forEach((q, i) => { const t = s => `zz${s}${spell(n)}x${spell(i)}`; q.prompt = `Retake ${n}, item ${i + 1}: ${t('p')} ${t('q')} ${t('r')} ${t('s')}?`; }); return f; };
const files = [path.join(ROOT, 'tests', 'fixtures', 'check-quant.json'), ...[2, 3, 4].map(n => { const f = path.join(dir, `check-${n}.json`); writeFileSync(f, JSON.stringify(variant(n))); return f; })];
const app = await launchApp('sss-checks-', { dir, env: { SSS_GUIDE_FAKE: '1', ANTHROPIC_API_KEY: `sk-ant-api03-${'k'.repeat(40)}`, SSS_CHECK_FIXTURE: process.env.SSS_CHECK_FIXTURE || files.join(path.delimiter) } });
try {
  const { evaluate, click, open, waitFor, pageErrors, dialogs, send } = app;
  const shot = async name => { await sleep(500); const { data } = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(path.join(SHOTS, name), Buffer.from(data, 'base64')); console.log(`  screenshot ${name}`); };
  const file = path.join(app.dir, 'Checks-Test.json');
  writeFileSync(file, JSON.stringify(map, null, 2));
  await open(file);
  const answers = () => evaluate(`JSON.stringify(JSON.parse(localStorage.getItem('skill-solar-system-v1')).nodes.map(n=>[n.id,n.proficiency80]))`);
  const before = await answers();
  const select = async name => { await evaluate(`[...document.querySelectorAll('.node-item')].find(b=>b.textContent===${JSON.stringify(name)}).click()`); await sleep(400); };
  const card = () => evaluate(`({button:document.getElementById('check-start')?.textContent||null,disabled:document.getElementById('check-start')?.disabled,title:document.getElementById('check-start')?.title,badge:document.getElementById('check-badge')?.textContent||null,history:document.getElementById('check-history')?.textContent||null,mark:document.getElementById('check-mark')?.textContent||null,markDisabled:document.getElementById('check-mark')?.disabled})`);
  await waitFor(`document.getElementById('guide-state').dataset.state==='online'`);

  await select('First circuit milestone');
  check('milestones and checkpoints have no Proficiency Check button', (await card()).button === null);
  await select('Ohm\'s law');
  let c = await card();
  check('a skill card: Proficiency Check next to the lesson button, enabled, badge Not checked, no past checks', c.button === 'Proficiency Check' && !c.disabled && c.badge === 'Not checked' && !c.history, JSON.stringify(c));
  check('the button sits in the lesson row, next to Generate lesson', await evaluate(`document.getElementById('check-start').parentElement===document.getElementById('lesson-primary').parentElement`));
  check('with no lesson yet, the button says the check uses the description only', /No lesson yet/.test(c.title));
  await shot('01-card-not-checked.png');

  const shown = dialogs.length;
  await click('#check-start', 30);
  check('Ask before generating: the confirmation names both models, the wait and that it never marks proficiency', dialogs.length === shown + 1 && /Claude Haiku 5\.5 writes it.*20–60 seconds.*Claude Sonnet 5\.5 grades.*never marks proficiency/s.test(dialogs.at(-1)), dialogs.at(-1));
  check('a generating view with progress, a clock and Cancel appears', await evaluate(`!!document.getElementById('check-generating')&&!!document.getElementById('check-cancel')&&!!document.querySelector('#check-generating .cp-seg')`));
  await waitFor(`!!document.getElementById('check-quiz')`, 20000);
  const quiz = await evaluate(`({n:document.querySelectorAll('#check-quiz .check-question').length,submit:document.getElementById('check-submit').disabled,noLesson:!!document.getElementById('check-no-lesson'),handsOn:document.getElementById('check-hands-on')?.textContent,radios:document.querySelectorAll('#check-quiz input[type=radio]').length,numbers:document.querySelectorAll('#check-quiz .check-number').length,areas:document.querySelectorAll('#check-quiz textarea').length,dk:document.querySelectorAll('#check-quiz .check-dontknow input').length})`);
  check('all 10 questions on one page: radios, number and unit fields, text areas, I don\'t know on each', quiz.n === 10 && quiz.radios === 12 && quiz.numbers === 5 && quiz.areas === 2 && quiz.dk === 10, JSON.stringify(quiz));
  check('Submit starts disabled', quiz.submit === true);
  check('no lesson: the note says the check uses the skill description only', quiz.noLesson);
  check('hands-on: the check says it covers knowledge only', /knowledge only.*demonstration checklist/.test(quiz.handsOn || ''));
  const secrets = base.questions.flatMap(q => [q.explanation, q.solution, q.modelAnswer, q.checkExpression, ...(q.rubric?.points || [])]).filter(Boolean);
  const page = await evaluate(`document.documentElement.outerHTML`);
  check('no answer key, explanation, solution, expression or rubric anywhere in the page before submitting', secrets.every(s => !page.includes(s)), secrets.filter(s => page.includes(s)).join(' | '));

  // Answers: 7 right (q2 wrong, q8 "I don't know", q10 too brief).
  const set = (sel, value) => evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('input'));})()`);
  const pick = sel => evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});e.checked=true;e.dispatchEvent(new Event('change'));})()`);
  await pick('#check-q1-2'); await pick('#check-q2-0'); await pick('#check-q3-1');
  await set('#check-q4-value', '3'); await set('#check-q5-value', '0.02'); await set('#check-q5-unit', 'A'); await set('#check-q6-value', '5.5e-1'); await set('#check-q7-value', '0.65 kΩ');
  check('Submit stays disabled until every question has an answer', await evaluate(`document.getElementById('check-submit').disabled`));
  await pick('#check-q8-dontknow');
  await set('#check-q9-text', 'In series so all the current flows through it, and near the battery so the whole wiring run after it is protected from a short.');
  await set('#check-q10-text', 'It goes up.');
  check('Submit is enabled once every question is answered or marked I don\'t know', await evaluate(`!document.getElementById('check-submit').disabled && document.getElementById('check-left').textContent==='10 of 10 answered'`));
  check('I don\'t know disables that question\'s input', await evaluate(`document.getElementById('check-q8-value').disabled`));
  await evaluate(`document.getElementById('check-body').scrollTop=0`); await shot('02-check-view.png');
  await click('#check-submit', 50);
  await waitFor(`!!document.getElementById('check-result')`, 20000);
  const res = await evaluate(`({score:document.getElementById('check-score').textContent,pass:document.getElementById('check-pass').textContent,handsOn:document.getElementById('check-hands-on-result')?.textContent,groups:[...document.querySelectorAll('.check-objective h3')].map(h=>h.textContent),right:document.querySelectorAll('.check-result-item.right').length,wrong:document.querySelectorAll('.check-result-item.wrong').length,unit:document.querySelector('#check-result-q7 .check-key')?.textContent,feedback:document.querySelector('#check-result-q10 .check-feedback')?.textContent})`);
  check('results: score 7 / 10, not yet a pass at 80%', res.score === '7 / 10' && res.pass === 'Not yet a pass (80% needed)', JSON.stringify(res));
  check('results are grouped by lesson objective', JSON.stringify(res.groups) === JSON.stringify(['Relate V, I and R.', 'Measure safely.']), JSON.stringify(res.groups));
  check('each question shows right or wrong, with the correct answer and the grader feedback', res.right === 7 && res.wrong === 3 && /650 Ω/.test(res.unit) && /Too brief/.test(res.feedback), JSON.stringify(res));
  check('a unit typed after the number (0.65 kΩ) is converted and accepted', await evaluate(`document.getElementById('check-result-q7').classList.contains('right')`));
  check('hands-on: the results say the check covers knowledge only and the demonstration checklist is still needed', /knowledge only\. Complete the demonstration checklist to mark proficient/.test(res.handsOn || ''));
  await shot('03-results.png');
  await click('#check-flag-q10', 100);
  await evaluate(`(()=>{const t=document.querySelector('#check-result-q10 textarea');t.value='The rubric asks for points the question does not.';})()`);
  await evaluate(`document.querySelector('#check-result-q10 .check-flag-save').click()`);
  await waitFor(`/after 1 flagged/.test(document.getElementById('check-score')?.textContent||'')`);
  check('flagging a key shows both scores: adjusted 7 / 9 and the original 7 / 10', /^7 \/ 9 after 1 flagged question \(original score 7 \/ 10\)$/.test(await evaluate(`document.getElementById('check-score').textContent`)));
  await shot('04-results-flagged.png');
  await click('#check-done', 300);
  c = await card();
  check('the card badge shows the last check and a Past checks link', c.badge === 'Last check: 7/9' && c.history === 'Past checks (1)', JSON.stringify(c));
  await shot('05-card-last-check.png');

  // Abandon: closing an open check saves it as abandoned, with no score.
  await click('#check-start', 30);
  await waitFor(`!!document.getElementById('check-quiz')`, 20000);
  await click('#check-close', 400);
  await waitFor(`document.getElementById('check-history')?.textContent==='Past checks (2)'`);
  c = await card();
  check('closing an open check saves it as abandoned: two past checks, the badge unchanged', c.badge === 'Last check: 7/9', JSON.stringify(c));

  // Offline: the button is disabled with the reason as its tooltip; past checks still open.
  writeFileSync(path.join(app.dir, 'guide-net.json'), JSON.stringify({ up: false }));
  await click('#guide-button', 300);
  await evaluate(`document.getElementById('guide-input').value='hi';0`); await click('#guide-send', 100);
  await waitFor(`document.getElementById('guide-state').dataset.state==='disconnected'`);
  await click('#guide-close', 200);
  await select('Voltage basics'); await select('Ohm\'s law');
  c = await card();
  check('offline: Proficiency Check is disabled, with the reason as its tooltip', c.disabled === true && /^Offline/.test(c.title), JSON.stringify(c));
  await shot('06-card-offline.png');
  await click('#check-history', 500);
  check('offline: past checks still open, newest first, with the abandoned one marked', await evaluate(`[...document.querySelectorAll('.check-history-list li')].map(l=>l.textContent).join('|')`).then(t => /Abandoned · no score.*7\/9 \(adjusted\) · not a pass/.test(t)));
  await evaluate(`document.querySelector('.check-history-list button').click()`); await sleep(300);
  check('offline: a past result opens in full', await evaluate(`document.getElementById('check-score')?.textContent`) === '7 / 9 after 1 flagged question (original score 7 / 10)');
  await shot('07-history-offline.png');
  await click('#check-close', 200);
  writeFileSync(path.join(app.dir, 'guide-net.json'), JSON.stringify({ up: true }));

  await waitFor(`document.getElementById('guide-state').dataset.state==='online'`, 30000).catch(async () => { await click('#guide-button', 200); await evaluate(`document.getElementById('guide-input').value='hi';0`); await click('#guide-send', 100); await waitFor(`document.getElementById('guide-state').dataset.state==='online'`); await click('#guide-close', 200); });
  check('no answer changed by any check: proficiency is exactly as it was', await answers() === before);

  // --- Phase 5: two passes days apart, the demonstration checklist, Mark proficient with evidence ---
  const allRight = async () => {
    await waitFor(`!!document.getElementById('check-quiz')`, 20000);
    await pick('#check-q1-2'); await pick('#check-q2-1'); await pick('#check-q3-1');
    for (const [id, v] of [['q4', '3'], ['q5', '20'], ['q6', '0.55'], ['q7', '650'], ['q8', '2']]) await set(`#check-${id}-value`, v);
    await set('#check-q9-text', 'In series so all of the current passes through it, and close to the battery so all the wiring after it is protected.');
    await set('#check-q10-text', 'The total current increases, because each branch has the full 12 V and the combined resistance is lower.');
    await click('#check-submit', 50); await waitFor(`!!document.getElementById('check-result')`, 20000);
  };
  await select('Voltage basics'); await select('Ohm\'s law');
  await click('#check-start', 30); await allRight();
  check('a full-marks retake passes', await evaluate(`document.getElementById('check-score').textContent`) === '10 / 10' && await evaluate(`document.getElementById('check-pass').textContent`) === 'Pass (80% needed)');
  await click('#check-done', 300);
  c = await card();
  check('one pass: Passed 1 of 2, with the earliest retake date', /^Passed 1 of 2 \(retake after \d{4}-\d{2}-\d{2}\)$/.test(c.badge) && c.mark === null, JSON.stringify(c));
  await shot('08-card-passed-once.png');
  writeFileSync(path.join(app.dir, 'clock.json'), JSON.stringify({ offsetDays: 3 }));
  await click('#check-start', 30); await allRight(); await click('#check-done', 300);
  c = await card();
  check('two passes days apart on a hands-on skill: the demonstration is still to do, Mark proficient disabled with the reason', c.badge === 'Checks passed · demonstration to do' && c.mark === 'Mark proficient' && c.markDisabled === true, JSON.stringify(c));
  check('the demonstration checklist shows, unticked, with the note that only the learner ticks it', await evaluate(`document.querySelectorAll('#demo-own input[type=checkbox]').length===1 && !document.querySelector('#demo-own input').checked && /never ticks it/.test(document.getElementById('demo-block').textContent)`));
  check('passing checks changed no answer', await answers() === before);
  await shot('09-card-needs-demonstration.png');
  await evaluate(`(()=>{const b=document.querySelector('#demo-own input');b.checked=true;b.dispatchEvent(new Event('change'));})()`);
  await waitFor(`document.getElementById('check-badge')?.textContent==='Ready to mark proficient'`);
  c = await card();
  check('ticking the checklist makes the skill ready: Mark proficient is enabled', c.mark === 'Mark proficient' && c.markDisabled === false, JSON.stringify(c));
  check('the HUD shows a Ready to mark count', await evaluate(`document.getElementById('hud-ready')?.textContent`) === 'Ready to mark · 1');
  check('still no answer changed: nothing is marked automatically', await answers() === before);
  await shot('10-card-ready.png');
  await click('#check-mark', 400);
  check('Mark proficient sets the answer Yes', JSON.parse(await answers()).find(([id]) => id === 'ohm')[1] === true);
  const entry = await evaluate(`(async()=>{const t=await window.desktop.proficiency.load('checks-test-v1');return JSON.parse(t).entries.ohm;})()`);
  check('the shared record keeps the two passing attempts as evidence', entry.value === true && entry.source === 'check' && entry.evidenceAttemptIds?.length === 2, JSON.stringify(entry));
  check('the HUD count clears once marked', await evaluate(`!document.getElementById('hud-ready')`));

  // The plain Yes still works without checks, after one confirmation.
  await select('Kirchhoff current law');
  const asked = dialogs.length;
  await evaluate(`[...document.querySelectorAll('.proficiency-controls button')].find(b=>b.textContent==='Yes').click()`); await sleep(400);
  check('a plain Yes with no passing check asks "No passing check on record. Mark proficient anyway?"', dialogs.length === asked + 1 && dialogs.at(-1) === 'No passing check on record. Mark proficient anyway?', dialogs.at(-1));
  check('and, confirmed, marks it as before', JSON.parse(await answers()).find(([id]) => id === 'kcl')[1] === true);
  const expected = JSON.stringify(JSON.parse(before).map(([id, v]) => [id, id === 'ohm' || id === 'kcl' ? true : v]));
  check('only the two deliberate Yes answers changed', await answers() === expected);

  // Guided review shows the missed questions, and can cover only the skills that have them.
  await click('#mark-proficiency', 300);
  check('the review can cover only skills with missed check questions', await evaluate(`document.getElementById('review-missed')?.textContent`) === 'Skills with missed check questions (1)');
  await click('#review-missed', 500);
  const missed = await evaluate(`(()=>{const d=document.getElementById('review-missed-checks');return d?{open:d.open,n:d.querySelectorAll('.lesson-question').length,text:d.textContent}:null})()`);
  check('the missed questions (q2 and q8; q10 was flagged) show with the skill, open, answers behind Show answer', missed && missed.open && missed.n === 2 && /Discharge the capacitor/.test(missed.text) === true, JSON.stringify(missed));
  check('a flagged key is not a review item', missed && !/A second resistor is added in parallel/.test(missed.text));
  await shot('11-review-missed.png');
  await evaluate(`document.getElementById('review-pause')?.click()`); await sleep(300);
  // Settings ▸ Proficiency Check, and checks in the shared usage.
  await evaluate(`document.getElementById('file-menu').click()`); await click('#settings-open', 300); await click('#settings-tab-checks', 300);
  const settings = await evaluate(`({gen:document.querySelector('#settings-check-gen .chosen')?.textContent,grade:document.querySelector('#settings-check-grade .chosen')?.textContent,t:document.getElementById('settings-check-threshold').value,p:document.getElementById('settings-check-passes').value,d:document.getElementById('settings-check-days').value,ask:document.getElementById('settings-check-ask').checked,mix:document.getElementById('settings-mix-QUANT-numeric').value})`);
  check('Settings ▸ Proficiency Check shows the defaults: Haiku writes, Sonnet grades, 80%, 2 passes, 2 days, ask first, 5 numeric for QUANT', JSON.stringify(settings) === JSON.stringify({ gen: 'Haiku 5.5', grade: 'Sonnet 5.5', t: '80', p: '2', d: '2', ask: true, mix: '5' }), JSON.stringify(settings));
  await evaluate(`document.querySelector('#settings-check-mix').open=true`); await shot('12-settings.png');
  await evaluate(`document.getElementById('settings-check-threshold').value='90'`); await click('#settings-check-save-rule', 500);
  check('the pass rule saves and is used at once', await evaluate(`document.getElementById('settings-check-message').textContent`) === 'Saved.' && await evaluate(`document.getElementById('settings-check-threshold').value`) === '90');
  await evaluate(`(()=>{document.getElementById('settings-check-mix').open=true;document.getElementById('settings-mix-QUANT-short').value='4';document.getElementById('settings-check-save-mix').click();})()`); await sleep(400);
  check('a question mix that does not add up to 10 is refused with a reason', /add up to 10/.test(await evaluate(`document.getElementById('settings-check-message').textContent`)));
  await evaluate(`document.getElementById('settings-check-threshold').value='80'`); await click('#settings-check-save-rule', 400);
  await click('#settings-close', 200);
  await evaluate(`document.getElementById('file-menu').click()`); await click('#lessons-open', 500);
  check('File ▸ Lessons usage counts the checks against the shared cap', /This month: 0 lessons · 4 Proficiency Checks · .* \(shared by lessons and checks\)/.test(await evaluate(`document.getElementById('lessons-usage').textContent`)), await evaluate(`document.getElementById('lessons-usage').textContent`));
  await click('#lessons-close', 200);
  check('no page errors', pageErrors.length === 0, pageErrors.join(' | '));
} finally { app.close(); }
