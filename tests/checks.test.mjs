// Proficiency Checks in the main process with a mocked Claude client (no real calls): start returns
// questions without their key, every view of an open attempt is key-free, submit grades and saves,
// a key mismatch is repaired, an unverifiable key ends flagged and is never shown, flags adjust the
// score, abandoning keeps no score, usage counts against the shared cap, and settings validate.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fixture, mockClient } from './check-helpers.mjs';
import { buildLessonContext } from '../src/lesson-context.js';
import { prerequisiteIndex } from '../src/learner.js';

const require = createRequire(import.meta.url);
const SDK = require('@anthropic-ai/sdk');
const { createChecks } = require('../desktop/checks.cjs');
const { createLessons } = require('../desktop/lessons.cjs');

const node = (id, extra = {}) => ({ id, name: `Skill ${id}`, domain: 'Robotics', description: `About ${id}.`, position: [0, 0, 0], proficiency80: null, ...extra });
const graph = { layout: { type: 'helix', topLevel: 10 }, metadata: {}, nodes: [node('a', { proficiency80: true }), node('ohm', { name: 'Ohm\'s law', courseCode: 'ELX', helixType: 'QUANT', helixPractice: 'hands-on' })], edges: [{ source: 'a', target: 'ohm', type: 'prerequisite' }] };
const lessonContext = () => buildLessonContext(graph, graph.nodes[1], { index: prerequisiteIndex(graph) });
const json = v => ({ text: JSON.stringify(v) });
// Every string that belongs to a key, explanation or rubric of the fixture.
const secrets = () => fixture().questions.flatMap(q => [q.explanation, q.solution, q.modelAnswer, q.checkExpression, ...(q.rubric?.points || []), q.type === 'numeric' ? `"answer":${q.answer}` : null, q.type === 'mcq' ? `"correctIndex"` : null]).filter(Boolean);
const leaks = value => { const text = JSON.stringify(value); return secrets().filter(s => text.includes(s)); };

function setup(replies, { cap } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'sss-checks-int-')), client = mockClient(replies);
  const guide = { status: () => ({ hasKey: true, enabled: true, state: 'online' }), client: () => client };
  const lessons = createLessons({ dir, guide, SDK });
  const checks = createChecks({ dir, guide, SDK, lessons, now: () => new Date('2026-12-08T12:00:00Z') });
  return { dir, client, lessons, checks, ready: cap ? lessons.setSettings({ monthlyCap: cap }) : Promise.resolve() };
}
const answers = () => Object.fromEntries(fixture().questions.map(q => [q.id, q.type === 'mcq' ? { choice: q.correctIndex } : q.type === 'numeric' ? { value: String(q.answer), unit: q.unit } : { text: q.modelAnswer }]));

test('start: questions arrive without their key, and every view of the open attempt is key-free', async () => {
  const { checks } = setup([json(fixture())]);
  const r = await checks.start('job1', 'fam', 'ohm', lessonContext(), { handsOn: true });
  assert.equal(r.ok, true); assert.equal(r.questions.length, 10); assert.equal(r.handsOn, true); assert.equal(r.noLesson, true);
  assert.deepEqual(leaks(r), [], 'the start reply');
  assert.deepEqual(leaks(await checks.get('fam', 'ohm')), [], 'the attempt list');
  assert.deepEqual(leaks(await checks.getOne('fam', 'ohm', r.attemptId)), [], 'one attempt');
  assert.deepEqual(leaks(await checks.list('fam')), [], 'the card statuses');
  const stored = (await checks.store.getAttempts('fam', 'ohm'))[0];
  assert.equal(stored.status, 'in-progress'); assert.equal(stored.questions[0].correctIndex, 2, 'the key is kept in the main process');
});

test('submit: grades, saves, and only now returns the key; a second submit is refused', async () => {
  const grades = json({ results: [{ id: 'q9', correct: true, pointsMatched: 3, feedback: 'Good.' }, { id: 'q10', correct: true, pointsMatched: 2, feedback: 'Good.' }] });
  const { checks, lessons } = setup([json(fixture()), grades]);
  const { attemptId } = await checks.start('j', 'fam', 'ohm', lessonContext(), {});
  assert.equal((await checks.submit('s0', 'fam', 'ohm', attemptId, { q1: { choice: 2 } })).kind, 'incomplete');
  const r = await checks.submit('s1', 'fam', 'ohm', attemptId, { ...answers(), q2: { choice: 0 }, q5: { dontKnow: true } });
  assert.equal(r.ok, true); assert.equal(r.result.score, 8); assert.equal(r.result.passed, true); assert.equal(r.result.questions[1].correctIndex, 1, 'the key comes with the result');
  const saved = (await checks.store.getAttempts('fam', 'ohm'))[0];
  assert.equal(saved.status, 'graded'); assert.equal(saved.submittedAt, '2026-12-08T12:00:00.000Z'); assert.deepEqual(saved.responses.q5, { dontKnow: true });
  assert.ok(saved.usageSteps.generation.in > 0 && saved.usageSteps.grading.in > 0); assert.ok(saved.cost > 0);
  assert.equal((await checks.submit('s2', 'fam', 'ohm', attemptId, answers())).kind, 'closed');
  const u = (await lessons.status()).usage;
  assert.equal(u.checks, 1); assert.equal(u.lessons, 0); assert.ok(u.cost > 0, 'checks count in the shared usage');
  assert.equal((await checks.list('fam')).ohm.plain.status, 'passed-once');
});

test('a key mismatch is repaired before the check is shown; one that cannot be verified ends flagged and is not shown', async () => {
  const wrong = fixture(); wrong.questions[3].answer = 4;
  const { checks } = setup([json(wrong), json({ question: fixture().questions[3] })]);
  const r = await checks.start('j', 'fam', 'ohm', lessonContext(), {});
  assert.equal(r.ok, true);
  const stored = (await checks.store.getAttempts('fam', 'ohm'))[0];
  assert.deepEqual(stored.verification.repaired, ['q4']); assert.equal(stored.questions[3].answer, 3);

  const bad = fixture(); for (const i of [3, 5, 6]) bad.questions[i].answer *= 10;   // three keys that never hold
  const again = setup([json(bad), ...[3, 3, 5, 5, 6, 6].map(i => json({ question: { ...bad.questions[i], prompt: `${bad.questions[i].prompt} (try ${Math.random()})` } }))]);
  const f = await again.checks.start('j', 'fam', 'ohm', lessonContext(), {});
  assert.equal(f.ok, false); assert.equal(f.kind, 'flagged'); assert.equal(f.questions, undefined, 'no questions are sent'); assert.match(f.message, /Only 7 of 10 questions passed their checks \(8 are needed\)/);
  assert.equal((await again.checks.store.getAttempts('fam', 'ohm'))[0].status, 'flagged');
});

// A retake: the same keys with new stems, so the check is not a repeat of the last one.
const variant = n => { const f = fixture(); f.questions.forEach((q, i) => { q.prompt = `Retake ${n}: zz${n}a${i} zz${n}b${i} zz${n}c${i} zz${n}d${i}?`; }); return f; };

test('flag a wrong key: left out of the adjusted score, original kept; abandon keeps no score; a new check abandons an open one', async () => {
  const grades = json({ results: [{ id: 'q9', correct: false, pointsMatched: 0, feedback: 'x' }, { id: 'q10', correct: false, pointsMatched: 0, feedback: 'x' }] });
  const { checks } = setup([json(fixture()), grades, json(variant(1)), json(variant(2)), json(variant(3))]);
  const first = await checks.start('j1', 'fam', 'ohm', lessonContext(), {});
  const r = await checks.submit('s', 'fam', 'ohm', first.attemptId, { ...answers(), q9: { text: 'no idea really' }, q10: { text: 'no' } });
  assert.equal(r.result.score, 8);
  const flagged = await checks.flag('fam', 'ohm', first.attemptId, 'q9', 'The rubric wants a point the question never asks for.');
  assert.deepEqual([flagged.score, flagged.outOf, flagged.adjusted, flagged.adjustedOutOf, flagged.excluded], [8, 10, 8, 9, 1]);
  assert.equal(flagged.flags.q9.note, 'The rubric wants a point the question never asks for.');
  const second = await checks.start('j2', 'fam', 'ohm', lessonContext(), {});
  assert.equal(second.ok, true, second.message);
  const abandoned = await checks.abandon('fam', 'ohm', second.attemptId);
  assert.equal(abandoned.status, 'abandoned'); assert.equal(abandoned.score, undefined); assert.deepEqual(leaks(abandoned), [], 'an abandoned check never shows its key');
  const third = await checks.start('j3', 'fam', 'ohm', lessonContext(), {}), fourth = await checks.start('j4', 'fam', 'ohm', lessonContext(), {});
  assert.ok(third.ok && fourth.ok);
  const statuses = Object.fromEntries((await checks.store.getAttempts('fam', 'ohm')).map(a => [a.attemptId, a.status]));
  assert.deepEqual([statuses[third.attemptId], statuses[fourth.attemptId]], ['abandoned', 'in-progress'], 'only one open check per skill');
  await assert.rejects(checks.flag('fam', 'ohm', fourth.attemptId, 'q1', 'x'), /Only a graded check/);
});

test('recent stems are sent so a retake is not a memory test, and a repeated set is refused; the cap and offline block generation', async () => {
  // A retake that repeats every question: each is rewritten, then replaced, and still repeats, so
  // the check ends flagged and is not shown.
  const { checks, client } = setup([json(fixture()), json(fixture()), ...fixture().questions.flatMap(q => [json({ question: q }), json({ question: q })])]);
  await checks.start('j1', 'fam', 'ohm', lessonContext(), {});
  const repeat = await checks.start('j2', 'fam', 'ohm', lessonContext(), {});
  assert.equal(repeat.ok, false); assert.equal(repeat.kind, 'flagged');
  const flagged = (await checks.store.getAttempts('fam', 'ohm')).at(-1);
  assert.equal(flagged.status, 'flagged'); assert.match(JSON.stringify(flagged.verification.failed), /repeats a recent check question/);
  assert.match(client.requests.at(-1).params.messages[0].content, /"doNotRepeat": \[\s*"A resistor obeys Ohm's law/);
  const capped = setup([], { cap: 1 }); await capped.ready;
  await capped.lessons.addUsage({ cost: 1 });
  const blocked = await capped.checks.start('j', 'fam', 'ohm', lessonContext(), {});
  assert.equal(blocked.kind, 'unavailable'); assert.match(blocked.message, /budget .* shared by lessons and checks/);
  const dir = mkdtempSync(path.join(tmpdir(), 'sss-checks-off-'));
  const offlineGuide = { status: () => ({ hasKey: true, enabled: true, state: 'disconnected' }), client: () => null };
  const offline = createChecks({ dir, guide: offlineGuide, SDK, lessons: createLessons({ dir, guide: offlineGuide, SDK }) });
  assert.match((await offline.status()).availability.reason, /^Offline/);
  assert.match((await createChecks({ dir, guide: { status: () => ({ hasKey: false }) }, SDK, lessons: createLessons({ dir }) }).status()).availability.reason, /API key/);
});

test('settings: models, pass rule and mix are validated and saved', async () => {
  const { checks } = setup([]);
  const s = await checks.setSettings({ genModel: 'claude-sonnet-5-5', passThreshold: 0.9, requiredPasses: 3, minDaysBetweenPasses: 1, askBeforeGenerating: false });
  assert.deepEqual([s.settings.genModel, s.rule.passThreshold, s.rule.requiredPasses, s.rule.minDaysBetweenPasses, s.settings.askBeforeGenerating], ['claude-sonnet-5-5', 0.9, 3, 1, false]);
  await assert.rejects(checks.setSettings({ genModel: 'gpt-4' }), /Unknown model/);
  await assert.rejects(checks.setSettings({ passThreshold: 0.2 }), /50% to 100%/);
  await assert.rejects(checks.setSettings({ requiredPasses: 9 }), /1 to 5/);
  await assert.rejects(checks.setSettings({ mix: { QUANT: { mcq: 3, numeric: 5, short: 3 }, QUAL: { mcq: 4, numeric: 2, short: 4 } } }), /add up to 10/);
  const m = await checks.setSettings({ mix: { QUANT: { mcq: 2, numeric: 6, short: 2 }, QUAL: { mcq: 5, numeric: 1, short: 4 } } });
  assert.deepEqual(m.settings.mix.QUANT, { mcq: 2, numeric: 6, short: 2 });
});
