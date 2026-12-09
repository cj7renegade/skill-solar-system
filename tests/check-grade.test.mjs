// Proficiency Check grading: numbers in common formats and scientific notation, unit conversion and
// wrong units, tolerances, bad input, multiple choice, "I don't know", the short-answer grader (one
// batched request, its reply validated against the schema and the rubric), and the score when a
// question was dropped.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fixture, mockClient } from './check-helpers.mjs';

const require = createRequire(import.meta.url);
const SDK = require('@anthropic-ai/sdk');
const gr = require('../desktop/check-grade.cjs');
const m = require('../desktop/check-math.cjs');
const q = id => fixture().questions.find(x => x.id === id);

test('numbers: plain, thousands separators, unicode minus, scientific notation, fractions; nonsense is null', () => {
  for (const [s, v] of [['3', 3], ['1,234.5', 1234.5], ['−0.5', -0.5], ['+2', 2], ['.5', 0.5], ['1.2e-3', 0.0012], ['1.2E3', 1200], ['1.2×10^-3', 0.0012], ['1.2 x 10^3', 1200], ['1.2*10^(3)', 1200], ['3/4', 0.75]]) assert.equal(m.parseNumber(s), v, s);
  for (const s of ['', 'abc', '1,23', '1..2', '3/0', '12 V', 'NaN', 'Infinity']) assert.equal(m.parseNumber(s), null, s);
});

test('units: conversions, compound units, temperatures; mismatched or unknown units are reported', () => {
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9 * Math.max(1, Math.abs(b)), `${a} vs ${b}`);
  for (const [v, f, t, want] of [[250, 'mA', 'A', 0.25], [36, 'km/h', 'm/s', 10], [5, 'N·m', 'J', 5], [9.81, 'm/s²', 'm/s^2', 9.81], [4700, 'ohms', 'kΩ', 4.7], [1, 'kWh', 'J', 3.6e6], [1000, 'mAh', 'C', 3600],
    [180, 'deg', 'rad', Math.PI], [60, 'rpm', 'rad/s', 2 * Math.PI], [50, '%', '', 0.5], [1, 'in', 'mm', 25.4], [25, '°C', 'K', 298.15], [212, '°F', '°C', 100], [2, 'kV', 'V', 2000], [3, 'µF', 'F', 3e-6], [1, 'MPa', 'N/mm^2', 1]]) near(m.convert(v, f, t).value, want);
  assert.deepEqual(m.convert(1, 'V', 'A'), { ok: false, reason: 'unit' });
  assert.deepEqual(m.convert(1, 'furlongs', 'm'), { ok: false, reason: 'unknown' });
  assert.deepEqual(m.convert(7, 'LSB', 'LSB'), { ok: true, value: 7 }, 'identical units need no table');
});

test('expressions: the arithmetic numeric questions carry, without eval', () => {
  for (const [e, v] of [['9*tand(40)', 7.551896680595], ['4/sind(25)', 9.464806332609994], ['2^3^2', 512], ['-2^2', -4], ['sqrt(3^2+4^2)', 5], ['pi*0.05^2', Math.PI * 0.0025], ['atan2d(1,1)', 45], ['1/(1/6+1/3)', 2]]) assert.ok(Math.abs(m.evaluate(e) - v) < 1e-9, e);
  for (const e of ['process.exit()', 'constructor', '1/0', '2+', 'x*2', 'sin(1', '1;2']) assert.equal(m.tryEvaluate(e), null, e);
});

test('numeric grading: tolerance, unit conversion, a unit typed after the number, wrong and unknown units, bad input', () => {
  const g = (id, value, unit = '') => gr.gradeNumeric(q(id), { value, unit });
  assert.equal(g('q4', '3').correct, true); assert.equal(g('q4', '3.02').correct, true, 'within 1%'); assert.equal(g('q4', '3.1').correct, false);
  assert.equal(g('q4', '3000', 'mA').correct, true, 'mA converted to A'); assert.equal(g('q4', '3000 mA').correct, true, 'unit typed after the number');
  assert.equal(g('q5', '0.02', 'A').correct, true); assert.equal(g('q5', '2e-2', 'A').correct, true); assert.equal(g('q5', '2×10^-2', 'A').correct, true);
  assert.equal(g('q7', '650.8').correct, true, 'absolute tolerance 1 Ω'); assert.equal(g('q7', '651.5').correct, false); assert.equal(g('q7', '0.65', 'kΩ').correct, true);
  const wrongUnit = g('q4', '3', 'V'); assert.equal(wrongUnit.correct, false); assert.match(wrongUnit.note, /^Unit: V cannot be expressed in A/);
  assert.match(g('q4', '3', 'blarg').note, /not recognised/);
  assert.match(g('q4', 'three').note, /Not a number/);
  assert.equal(gr.gradeNumeric(q('q4'), { dontKnow: true }).note, "I don't know");
});

test('multiple choice: exact match only', () => {
  assert.equal(gr.gradeMcq(q('q1'), { choice: 2 }).correct, true); assert.equal(gr.gradeMcq(q('q1'), { choice: 1 }).correct, false);
  assert.equal(gr.gradeMcq(q('q1'), { choice: '2' }).correct, false, 'a string is not a choice'); assert.equal(gr.gradeMcq(q('q1'), { dontKnow: true }).correct, false);
});

test('short-answer grader reply: good and bad payloads', () => {
  const sent = [q('q9'), q('q10')];
  const good = { results: [{ id: 'q9', correct: true, pointsMatched: 2, feedback: 'Good.' }, { id: 'q10', correct: false, pointsMatched: 1, feedback: 'Say why.' }] };
  assert.deepEqual(gr.validateGrades(good, sent), []);
  assert.match(gr.validateGrades({ results: [good.results[0]] }, sent).join(' '), /No grade for q10/);
  assert.match(gr.validateGrades({ results: [{ ...good.results[0], pointsMatched: 4 }, good.results[1]] }, sent).join(' '), /out of range/);
  assert.match(gr.validateGrades({ results: [{ ...good.results[0], feedback: ' ' }, good.results[1]] }, sent).join(' '), /no feedback/);
  assert.match(gr.validateGrades({ results: [...good.results, { id: 'q3', correct: true, pointsMatched: 1, feedback: 'x' }] }, sent).join(' '), /not sent/);
  assert.deepEqual(gr.validateGrades({}, sent), ['No results.']);
});

const all = () => Object.fromEntries(fixture().questions.map(x => [x.id, x.type === 'mcq' ? { choice: x.correctIndex } : x.type === 'numeric' ? { value: String(x.answer), unit: x.unit } : { text: x.modelAnswer }]));
const json = v => ({ text: JSON.stringify(v) });

test('a whole attempt: one batched grading request for every short answer; the rubric decides', async () => {
  const responses = { ...all(), q2: { choice: 0 }, q6: { value: '5.5', unit: 'W' }, q10: { text: 'It goes up.' } };
  const client = mockClient([json({ results: [{ id: 'q9', correct: true, pointsMatched: 3, feedback: 'All three points.' }, { id: 'q10', correct: true, pointsMatched: 1, feedback: 'Right direction; say why.' }] })]);
  const r = await gr.gradeAttempt({ client, SDK, gradeModel: 'claude-sonnet-5-5', questions: fixture().questions, responses });
  assert.equal(client.requests.length, 1); assert.equal(r.score, 7); assert.equal(r.outOf, 10);
  const byId = Object.fromEntries(r.perQuestionResult.map(x => [x.id, x]));
  assert.equal(byId.q2.correct, false); assert.equal(byId.q6.correct, false); assert.equal(byId.q9.correct, true);
  assert.equal(byId.q10.correct, false, '1 of 2 required points is not enough, whatever the grader flag says'); assert.equal(byId.q10.graderSaid, true); assert.equal(byId.q10.feedback, 'Right direction; say why.');
  const p = client.requests[0].params;
  assert.equal(p.model, 'claude-sonnet-5-5'); assert.equal(p.output_config.effort, 'low'); assert.equal(p.system, gr.GRADE_PROMPT);
  const sent = p.messages[0].content;
  assert.match(sent, /"learnerAnswer": "It goes up."/); assert.ok(!sent.includes(fixture().questions[0].prompt), 'only short answers are sent');
});

test('no request when no short answer needs grading; a dropped question scores out of the rest', async () => {
  const qs = fixture().questions.filter(x => x.id !== 'q8'), responses = { ...all(), q9: { dontKnow: true }, q10: { text: '  ' } };
  const client = mockClient([]);
  const r = await gr.gradeAttempt({ client, SDK, gradeModel: 'claude-sonnet-5-5', questions: qs, responses });
  assert.equal(client.requests.length, 0); assert.equal(r.outOf, 9); assert.equal(r.score, 7);
  assert.equal(r.perQuestionResult.find(x => x.id === 'q10').note, 'No answer');
});

test('an invalid grader reply is retried once, then reported; nothing is graded half-way', async () => {
  const bad = json({ results: [] });
  await assert.rejects(gr.gradeAttempt({ client: mockClient([bad, bad]), SDK, gradeModel: 'claude-sonnet-5-5', questions: fixture().questions, responses: all() }), e => e.kind === 'invalid');
  const good = json({ results: [{ id: 'q9', correct: true, pointsMatched: 3, feedback: 'ok' }, { id: 'q10', correct: true, pointsMatched: 3, feedback: 'ok' }] });
  const r = await gr.gradeAttempt({ client: mockClient([bad, good]), SDK, gradeModel: 'claude-sonnet-5-5', questions: fixture().questions, responses: all() });
  assert.equal(r.score, 10); assert.equal(r.usage.requests, 2);
});
