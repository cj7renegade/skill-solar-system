// The Proficiency Check store and pass rule (desktop/check-store.cjs, desktop/check-rules.cjs):
// attempts kept per node outside map files, statuses from the pass rule (threshold, two passes on
// days far enough apart, the hands-on demonstration), and the store riding in the lesson export.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { createCheckStore, demoDone } = require('../desktop/check-store.cjs');
const { getCheckStatus, scoreOf, isPass, ruleFrom, CONFIG } = require('../desktop/check-rules.cjs');
const { createLessons } = require('../desktop/lessons.cjs');

const results = correct => Array.from({ length: 10 }, (_, i) => ({ id: `q${i + 1}`, correct: i < correct }));
// A graded attempt submitted on the given local date (noon, so the time zone never moves the day).
export const graded = (id, day, correct, extra = {}) => ({ attemptId: `attempt-${id}`, nodeId: 'n1', status: 'graded', createdAt: `${day}T12:00:00`, submittedAt: new Date(`${day}T12:00:00`).toISOString(), questions: [], perQuestionResult: results(correct), ...extra });

test('rules: score, adjusted score with flagged questions, and the 80% threshold', () => {
  assert.deepEqual(scoreOf(graded('a', '2026-12-01', 7)), { score: 7, outOf: 10, adjusted: 7, adjustedOutOf: 10, excluded: 0 });
  const flagged = graded('b', '2026-12-01', 7, { flags: { q9: { excluded: true, note: 'key wrong' }, q10: { excluded: true } } });
  assert.deepEqual(scoreOf(flagged), { score: 7, outOf: 10, adjusted: 7, adjustedOutOf: 8, excluded: 2 });
  assert.equal(isPass(graded('c', '2026-12-01', 8)), true); assert.equal(isPass(graded('d', '2026-12-01', 7)), false);
  assert.equal(isPass(flagged), true, '7 of the 8 kept questions is 87.5%');
  assert.equal(isPass({ ...graded('e', '2026-12-01', 10), status: 'abandoned' }), false, 'only graded attempts count');
  // A dropped question: 8 of 9 kept questions is a pass; 7 of 9 is not.
  assert.equal(isPass({ ...graded('f', '2026-12-01', 0), perQuestionResult: results(8).slice(0, 9) }), true);
  assert.equal(isPass({ ...graded('g', '2026-12-01', 0), perQuestionResult: results(7).slice(0, 9) }), false);
});

test('rules: none, failed-last, passed-once with a retake date, and ready after two passes far enough apart', () => {
  assert.equal(getCheckStatus([]).status, 'none');
  assert.equal(getCheckStatus([graded('a', '2026-12-01', 6)]).status, 'failed-last');
  const once = getCheckStatus([graded('a', '2026-12-01', 8)]);
  assert.equal(once.status, 'passed-once'); assert.equal(once.retakeAfter, '2026-12-03');
  assert.equal(getCheckStatus([graded('a', '2026-12-01', 8), graded('b', '2026-12-02', 9)]).status, 'passed-once', 'one day apart is not enough');
  const ready = getCheckStatus([graded('a', '2026-12-01', 8), graded('b', '2026-12-02', 9), graded('c', '2026-12-03', 10)]);
  assert.equal(ready.status, 'ready'); assert.deepEqual(ready.evidenceAttemptIds, ['attempt-a', 'attempt-c']);
  assert.equal(getCheckStatus([graded('a', '2026-12-01', 8), graded('b', '2026-12-05', 5)]).status, 'failed-last', 'a later failure shows');
  assert.equal(getCheckStatus([graded('a', '2026-12-01', 8), graded('b', '2026-12-05', 9), graded('c', '2026-12-06', 2)]).status, 'ready', 'two counted passes stay ready');
  assert.equal(getCheckStatus([{ ...graded('a', '2026-12-01', 10), status: 'in-progress' }]).status, 'none');
});

test('rules: a hands-on skill needs its demonstration checklist before it is ready; settings override the rule', () => {
  const two = [graded('a', '2026-12-01', 8), graded('b', '2026-12-04', 8)];
  assert.equal(getCheckStatus(two, { handsOn: true }).status, 'needs-demonstration');
  assert.equal(getCheckStatus(two, { handsOn: true, demoDone: true }).status, 'ready');
  assert.equal(demoDone(null), false); assert.equal(demoDone({ items: [] }), false);
  assert.equal(demoDone({ items: [{ done: true }, { done: false }] }), false); assert.equal(demoDone({ items: [{ done: true }] }), true);
  const strict = ruleFrom({ passThreshold: 0.9, requiredPasses: 3, minDaysBetweenPasses: 1 });
  assert.deepEqual([strict.passThreshold, strict.requiredPasses, strict.minDaysBetweenPasses], [0.9, 3, 1]);
  assert.equal(getCheckStatus(two, { rule: strict }).status, 'failed-last', '8/10 is below 90%');
  assert.deepEqual(ruleFrom({ passThreshold: 7, requiredPasses: 'x' }).passThreshold, CONFIG.passThreshold, 'nonsense is ignored');
});

test('store: attempts per node, replace by attemptId, demonstration checklist, list and status', async () => {
  const store = createCheckStore(mkdtempSync(path.join(tmpdir(), 'sss-checks-')));
  assert.deepEqual(await store.getAttempts('fam', 'n1'), []);
  await store.saveAttempt('fam', { ...graded('a', '2026-12-01', 8), status: 'in-progress', perQuestionResult: [] });
  await store.saveAttempt('fam', graded('a', '2026-12-01', 8));
  await store.saveAttempt('fam', graded('b', '2026-12-04', 9));
  const attempts = await store.getAttempts('fam', 'n1');
  assert.deepEqual(attempts.map(a => [a.attemptId, a.status]), [['attempt-a', 'graded'], ['attempt-b', 'graded']], 'the in-progress copy was replaced');
  assert.equal((await store.getCheckStatus('fam', 'n1')).status, 'ready');
  assert.equal((await store.getCheckStatus('fam', 'n1', { handsOn: true })).status, 'needs-demonstration');
  await store.setDemonstration('fam', 'n1', { items: [{ id: 'd1', text: 'Did it', done: true, doneAt: 't' }], updatedAt: 't' });
  assert.equal((await store.getCheckStatus('fam', 'n1', { handsOn: true })).status, 'ready');
  assert.deepEqual(Object.keys(await store.list('fam')), ['n1']); assert.deepEqual(await store.list('other'), {});
  assert.throws(() => store.saveAttempt('fam', { attemptId: 'bad id!', status: 'graded', questions: [] }), /Invalid check attempt/);
  assert.throws(() => store.fileFor('fam', '../escape'), /Invalid node id/);
});

test('export and import: check files ride in the lesson zip, and import only adds attempts', async () => {
  const fromDir = mkdtempSync(path.join(tmpdir(), 'sss-cexp-')), toDir = mkdtempSync(path.join(tmpdir(), 'sss-cimp-'));
  const fromChecks = createCheckStore(path.join(fromDir, 'checks')), toChecks = createCheckStore(path.join(toDir, 'checks'));
  const from = createLessons({ dir: fromDir, checkStore: fromChecks }), to = createLessons({ dir: toDir, checkStore: toChecks });
  await fromChecks.saveAttempt('fam', graded('a', '2026-12-01', 8)); await fromChecks.saveAttempt('fam', graded('b', '2026-12-04', 9));
  await toChecks.saveAttempt('fam', graded('b', '2026-12-04', 3));
  const r = await to.importZip(await from.exportZip());
  assert.equal(r.checksAdded, 1);
  const mine = await toChecks.getAttempts('fam', 'n1');
  assert.deepEqual(mine.map(a => [a.attemptId, a.perQuestionResult.filter(q => q.correct).length]), [['attempt-a', 8], ['attempt-b', 3]], 'the existing attempt is kept as it was');
  assert.equal((await to.importZip(await from.exportZip())).checksAdded, 0);
});
