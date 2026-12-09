// Proficiency Check generation with a mocked Claude client (no real calls): the context builder
// (lesson practice passed as "avoid"), the question schema and local validation (good and bad
// payloads), the key never in what the page sees, and the answer-key check: local arithmetic, an
// independent re-solve, a repaired key, and a check that ends flagged.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { buildLessonContext } from '../src/lesson-context.js';
import { prerequisiteIndex } from '../src/learner.js';

const require = createRequire(import.meta.url);
const SDK = require('@anthropic-ai/sdk');
const cg = require('../desktop/check-gen.cjs');
import { fixture, mockClient } from './check-helpers.mjs';

const node = (id, extra = {}) => ({ id, name: `Skill ${id}`, domain: 'Robotics', description: `About ${id}.`, position: [0, 0, 0], proficiency80: null, ...extra });
const graph = { layout: { type: 'helix', topLevel: 244 }, metadata: {},
  nodes: [node('a', { proficiency80: true }), node('c', { name: 'Ohm\'s law', courseCode: 'ELX', helixLevel: 7, helixTier: 'Core', helixType: 'QUANT', helixPractice: 'hands-on' })],
  edges: [{ source: 'a', target: 'c', type: 'prerequisite' }] };
const lessonCtx = () => buildLessonContext(graph, graph.nodes[1], { index: prerequisiteIndex(graph) });
const aiLesson = { ai: { content: { objectives: ['Relate V, I and R.', 'Measure safely.'], keyTerms: [{ term: 'Resistance', definition: 'x' }], workedExample: { problem: 'A 12 V source drives 3 A through a resistor. Find R.' },
  guidedPractice: [{ prompt: 'A 24 V supply feeds a 6 Ω load. Find the current.' }], independentPractice: [{ prompt: 'Find the power in a 10 Ω resistor carrying 2 A of current through it.' }], checkForUnderstanding: [{ question: 'What happens to current when resistance doubles at fixed voltage?' }] } } };
export const context = (extra = {}) => cg.buildCheckContext(lessonCtx(), { lessons: aiLesson, handsOn: true, previousStems: ['An old stem about something entirely different here.'], ...extra });

test('context: skill, prerequisite names only, lesson objectives and key terms, practice to avoid, recent stems and the mix', () => {
  const c = context();
  assert.equal(c.skill.name, 'Ohm\'s law'); assert.equal(c.skill.type, 'QUANT'); assert.deepEqual(c.prerequisites, ['Skill a']);
  assert.deepEqual(c.lesson, { source: 'ai', objectives: ['Relate V, I and R.', 'Measure safely.'], keyTerms: ['Resistance'] });
  assert.deepEqual(c.avoid, ['A 12 V source drives 3 A through a resistor. Find R.', 'A 24 V supply feeds a 6 Ω load. Find the current.', 'Find the power in a 10 Ω resistor carrying 2 A of current through it.', 'What happens to current when resistance doubles at fixed voltage?']);
  assert.deepEqual(c.doNotRepeat, ['An old stem about something entirely different here.']);
  assert.deepEqual(c.questionMix, { mcq: 3, numeric: 5, short: 2 }); assert.equal(c.handsOn, true); assert.equal(c.handsOnSafetyQuestions, 2);
  const noLesson = cg.buildCheckContext({ ...lessonCtx(), skill: { ...lessonCtx().skill, type: 'QUAL' } }, {});
  assert.equal(noLesson.lesson, null); assert.deepEqual(noLesson.avoid, []); assert.deepEqual(noLesson.questionMix, { mcq: 4, numeric: 2, short: 4 }); assert.equal(noLesson.handsOnSafetyQuestions, 0);
  const archive = cg.buildCheckContext(lessonCtx(), { lessons: { archive: { content: { lesson: { practice: { question: 'Archive practice question about voltage dividers here.' } } } } } });
  assert.deepEqual(archive.avoid, ['Archive practice question about voltage dividers here.']); assert.equal(archive.lesson.source, 'reviewed');
  assert.equal(cg.inputHash(c), cg.inputHash({ ...c, learner: 'someone', doNotRepeat: [] }), 'profile and recent stems do not change the hash');
});

test('schema and validation: the fixture passes; bad payloads are caught', () => {
  assert.deepEqual(cg.validateCheck(fixture(), context()), []);
  const bad = (change, pattern, ctx = context()) => { const f = fixture(); change(f.questions); assert.match(cg.validateCheck(f, ctx).join(' '), pattern); };
  bad(q => { q[0].choices = q[0].choices.slice(0, 3); }, /4 distinct choices/);
  bad(q => { q[0].choices[1] = q[0].choices[0]; }, /4 distinct choices/);
  bad(q => { q[0].correctIndex = 4; }, /correctIndex/);
  bad(q => { q[3].tolerance = null; }, /tolerance/);
  bad(q => { q[3].tolerance = { mode: 'relative', value: 25 }; }, /tolerance/);
  bad(q => { q[3].answer = null; }, /numeric answer/);
  bad(q => { q[8].rubric.points = ['one']; }, /rubric/);
  bad(q => { q[8].rubric.required = 5; }, /rubric/);
  bad(q => { q[9].type = 'numeric'; }, /Expected 5 numeric|tolerance/);
  bad(q => { q.pop(); }, /Expected 10 questions/);
  bad(q => { q[1].id = 'q1'; }, /unique/);
  bad(q => { q[1].focus = 'concept'; q[2].focus = 'concept'; q[8].focus = 'concept'; }, /safety or procedure/);
  bad(q => { q[3].prompt = 'A 24 V supply feeds a 6 Ω load. Find the current.'; }, /repeats a lesson practice item/);
  bad(q => { q[3].prompt = 'An old stem about something entirely different here.'; }, /repeats a recent check/);
  bad(q => { q[3].prompt = 'Using the circuit shown in the figure below, find the current.'; }, /needs a picture/);
  assert.deepEqual(cg.validateCheck(fixture(), context({ handsOn: false })), [], 'safety questions are allowed anywhere');
  // QUAL: exactly 4 short, numeric up to 2, mcq for the rest.
  const qual = { ...context(), skill: { ...context().skill, type: 'QUAL' }, questionMix: { mcq: 4, numeric: 2, short: 4 } };
  const f = fixture(); f.questions[3].type = 'mcq'; Object.assign(f.questions[3], { choices: ['1 A', '2 A', '3 A', '4 A'], correctIndex: 2, explanation: '12/4' });
  f.questions[4] = { ...f.questions[8], id: 'q5', prompt: 'Explain why a fuse goes in series with the load in a robot harness.' }; f.questions[5] = { ...f.questions[9], id: 'q6', prompt: 'Explain why current rises when parallel branches are added at fixed voltage.' };
  f.questions[6].type = 'mcq'; Object.assign(f.questions[6], { choices: ['650 Ω', '100 Ω', '330 Ω', '55 Ω'], correctIndex: 0, explanation: 'add' });
  assert.deepEqual(cg.validateCheck(f, qual), [], '4 short, 2 numeric, 4 mcq');
  f.questions[7].type = 'mcq'; Object.assign(f.questions[7], { choices: ['2 Ω', '9 Ω', '18 Ω', '3 Ω'], correctIndex: 0, explanation: 'parallel' });
  assert.deepEqual(cg.validateCheck(f, qual), [], '4 short, 1 numeric, 5 mcq: fewer numeric is fine for QUAL');
});

test('what the page sees before submitting carries no key, no explanation and no rubric', () => {
  const pub = cg.publicQuestions(fixture().questions), text = JSON.stringify(pub);
  for (const q of pub) for (const k of Object.keys(q)) assert.ok(['id', 'type', 'focus', 'prompt', 'objective', 'choices', 'unit'].includes(k), `${k} must not reach the page`);
  for (const secret of ['correctIndex', 'checkExpression', 'modelAnswer', 'rubric', 'tolerance', 'solution', 'explanation', '"answer"', 'opens or breaks the circuit', '0.05^2*220']) assert.ok(!text.includes(secret), `${secret} leaked`);
  assert.deepEqual(pub[3], { id: 'q4', type: 'numeric', focus: 'concept', prompt: fixture().questions[3].prompt, objective: 'Relate V, I and R.', unit: 'A' });
});

// --- Generation with a mocked client ------------------------------------------------------------
const json = v => ({ text: JSON.stringify(v) });

test('a check whose numeric keys all hold locally takes one request, with the request shape the docs require', async () => {
  const client = mockClient([json(fixture())]), stages = [];
  const r = await cg.generateCheck({ client, SDK, context: context(), onProgress: p => stages.push(p.stage) });
  assert.equal(r.status, 'ready'); assert.equal(r.questions.length, 10); assert.equal(client.requests.length, 1);
  assert.deepEqual([r.verification.numeric, r.verification.local, r.verification.model, r.verification.mismatches.length], [5, 5, 0, 0]);
  assert.equal(r.genModel, 'claude-haiku-5-5'); assert.equal(r.promptVersion, cg.PROMPT_VERSION); assert.deepEqual(stages, ['writing', 'checking']);
  const p = client.requests[0].params;
  assert.equal(p.model, 'claude-haiku-5-5'); assert.equal(p.output_config.format.type, 'json_schema'); assert.deepEqual(p.cache_control, { type: 'ephemeral' });
  assert.equal(p.system, cg.SYSTEM_PROMPT); assert.equal(p.fallbacks, undefined, 'Haiku has no server-side fallback');
  assert.match(p.messages[0].content, /<check_context>/); assert.match(p.messages[0].content, /A 24 V supply feeds a 6 Ω load/, 'the practice to avoid is sent');
  assert.deepEqual(r.usage.byStep, { generation: { in: 1000, out: 500 }, keyCheck: { in: 0, out: 0 } });
});

test('a key with no expression is re-solved by the grading model without seeing the key', async () => {
  const f = fixture(); f.questions[4].checkExpression = null; f.questions[5].checkExpression = 'not math';
  const client = mockClient([json(f), json({ answers: [{ id: 'q5', value: 0.02, unit: 'A' }, { id: 'q6', value: 0.55, unit: 'W' }] })]);
  const r = await cg.generateCheck({ client, SDK, context: context() });
  assert.equal(r.status, 'ready'); assert.deepEqual([r.verification.local, r.verification.model], [3, 2]);
  const solve = client.requests[1].params;
  assert.equal(solve.model, 'claude-sonnet-5-5'); assert.equal(solve.fallbacks, 'default'); assert.equal(solve.system, cg.SOLVE_PROMPT);
  const sent = solve.messages[0].content;
  assert.match(sent, /450 Ω/); assert.ok(!/"answer"|0\.55|9\/450/.test(sent), 'the key is not in the re-solve request');
});

test('a wrong key is rewritten once and checked again', async () => {
  const f = fixture(); f.questions[3].answer = 4;   // 12 V / 4 Ω is 3 A, not 4 A
  const repaired = { question: { ...fixture().questions[3], prompt: 'A 12 V supply is connected across a 4 Ω heater element. What current flows?' } };
  const client = mockClient([json(f), json(repaired)]), stages = [];
  const r = await cg.generateCheck({ client, SDK, context: context(), onProgress: p => stages.push(p.stage) });
  assert.equal(r.status, 'ready'); assert.deepEqual(r.verification.mismatches, ['q4']); assert.deepEqual(r.verification.repaired, ['q4']);
  assert.equal(r.questions.find(q => q.id === 'q4').answer, 3); assert.ok(stages.includes('repairing'));
  assert.match(client.requests[1].params.system, /fixing one question/);
});

test('a key that still fails after a rewrite and a replacement is dropped; the other 9 stay and the check is still shown', async () => {
  const f = fixture(); f.questions[5].answer = 5.5;  // 0.05² × 220 is 0.55 W
  const wrong = prompt => json({ question: { ...f.questions[5], prompt } });
  const client = mockClient([json(f), wrong('A current of 0.05 A flows through a 220 Ω load resistor. Find its power.'), wrong('A 220 Ω resistor carries 50 mA. What power does it dissipate as heat?')]);
  const r = await cg.generateCheck({ client, SDK, context: context() });
  assert.equal(r.status, 'ready', '9 sound questions are enough'); assert.equal(r.questions.length, 9); assert.deepEqual(r.verification.dropped, ['q6']);
  assert.match(client.requests[2].params.system, /writing one replacement question/);
  assert.equal(r.verification.log.filter(l => l.id === 'q6').length, 3);
});

test('a check left with fewer than 8 sound questions after repair is flagged', async () => {
  const f = fixture(); for (const i of [3, 5, 6]) f.questions[i].answer *= 10;   // three wrong keys
  const keep = i => json({ question: { ...f.questions[i], prompt: `${f.questions[i].prompt} (rewritten ${i})` } });
  const client = mockClient([json(f), keep(3), keep(3), keep(5), keep(5), keep(6), keep(6)]);
  const r = await cg.generateCheck({ client, SDK, context: context() });
  assert.equal(r.status, 'flagged'); assert.equal(r.questions.length, 7); assert.deepEqual(r.verification.dropped, ['q4', 'q6', 'q7']);
});

test('invalid JSON gets one retry of the whole request; then a clear error and nothing returned', async () => {
  const f = fixture();
  const r = await cg.generateCheck({ client: mockClient([{ text: '{not json' }, json(f)]), SDK, context: context() });
  assert.equal(r.status, 'ready');
  await assert.rejects(cg.generateCheck({ client: mockClient([{ text: '{not json' }, { text: '{"questions": []}' }]), SDK, context: context() }), e => e.kind === 'invalid');
  const rate = () => ({ error: new SDK.RateLimitError(429, {}, 'rate limited', new Headers()) });
  await assert.rejects(cg.generateCheck({ client: mockClient([rate(), rate()]), SDK, context: context() }), e => e.kind === 'busy');
  await assert.rejects(cg.generateCheck({ client: mockClient([{ text: '{}', stop: 'refusal' }]), SDK, context: context() }), e => e.kind === 'refusal');
});

// --- Exact answers and per-question repair (check-v2) -------------------------------------------
test('tolerance 0 is valid and means an exact match after reading the number', async () => {
  const { gradeNumeric } = await import('../desktop/check-grade.cjs').then(m => m.default ?? m);
  const q = { ...fixture().questions[6], answer: 12, unit: '', tolerance: { mode: 'absolute', value: 0 } };
  assert.deepEqual(cg.validateQuestion(q), []);
  for (const v of ['12', '12.0', '1.2e1', '1.2×10^1', '+12', '24/2']) assert.equal(gradeNumeric(q, { value: v }).correct, true, v);
  for (const v of ['12.1', '11.9999', '13', '-12']) assert.equal(gradeNumeric(q, { value: v }).correct, false, v);
  assert.equal(cg.localCheck({ ...q, checkExpression: '5+7' }), true); assert.equal(cg.localCheck({ ...q, checkExpression: '5+7.01' }), false);
});

test('tolerance repairs are local: missing or negative becomes exact (integer) or 0.5% (decimal); over 10% is clamped', () => {
  const n = (answer, tolerance) => cg.normalizeQuestion({ ...fixture().questions[3], answer, tolerance });
  assert.deepEqual(n(12, null).question.tolerance, { mode: 'absolute', value: 0 });
  assert.deepEqual(n(12, { mode: 'relative', value: -1 }).question.tolerance, { mode: 'absolute', value: 0 });
  assert.deepEqual(n(3.25, null).question.tolerance, { mode: 'relative', value: 0.5 });
  assert.deepEqual(n(3.25, { mode: 'absolute', value: NaN }).question.tolerance, { mode: 'relative', value: 0.5 });
  assert.deepEqual(n(3.25, { mode: 'sideways', value: 1 }).question.tolerance, { mode: 'relative', value: 0.5 });
  assert.deepEqual(n(3.25, { mode: 'relative', value: 25 }).question.tolerance, { mode: 'relative', value: 10 });
  const fine = n(12, { mode: 'absolute', value: 0 });
  assert.deepEqual(fine.question.tolerance, { mode: 'absolute', value: 0 }); assert.deepEqual(fine.repairs, [], 'an exact tolerance is left alone');
  assert.equal(n(3.25, null).repairs.length, 1);
  assert.deepEqual(cg.validateQuestion({ ...fixture().questions[3], tolerance: { mode: 'absolute', value: -1 } }).length, 1, 'validation itself still refuses a negative tolerance');
});

test('a missing tolerance is repaired locally, with no extra request', async () => {
  const f = fixture(); f.questions[6].tolerance = null; f.questions[4].tolerance = { mode: 'relative', value: 40 };
  const client = mockClient([json(f)]);
  const r = await cg.generateCheck({ client, SDK, context: context() });
  assert.equal(r.status, 'ready'); assert.equal(client.requests.length, 1); assert.equal(r.questions.length, 10);
  assert.deepEqual(r.questions[6].tolerance, { mode: 'absolute', value: 0 }); assert.deepEqual(r.questions[4].tolerance, { mode: 'relative', value: 10 });
  assert.equal(r.verification.localRepairs.length, 2);
});

test('one question that repeats a lesson practice item is rewritten alone; the other 9 are kept exactly', async () => {
  const f = fixture(); f.questions[3].prompt = 'A 24 V supply feeds a 6 Ω load. Find the current.';   // the lesson's own guided practice
  const rewritten = { ...fixture().questions[3], prompt: 'A 12 V bench supply drives a 4 Ω heating element. What current flows?' };
  const client = mockClient([json(f), json({ question: rewritten })]);
  const r = await cg.generateCheck({ client, SDK, context: context() });
  assert.equal(r.status, 'ready'); assert.equal(r.questions.length, 10); assert.equal(client.requests.length, 2, 'one generation, one repair');
  assert.deepEqual(r.questions.filter(q => q.id !== 'q4'), f.questions.filter(q => q.id !== 'q4'), 'the other 9 are untouched');
  assert.equal(r.questions[3].prompt, rewritten.prompt); assert.deepEqual(r.verification.repaired, ['q4']);
  assert.deepEqual(r.verification.failed, [{ id: 'q4', problems: ['q4 repeats a lesson practice item.'], prompt: f.questions[3].prompt }]);
  const sent = client.requests[1].params.messages[0].content;
  assert.match(sent, /<problems>\n\["q4 repeats a lesson practice item\."\]/);
  const others = JSON.parse(sent.split('<other_questions>\n')[1].split('\n</other_questions>')[0]);
  assert.equal(others.length, 9, 'the repair request lists the other 9 questions'); assert.ok(!others.includes(f.questions[3].prompt));
});

test('a repair that repeats again is replaced; a bad schema in one question is fixed the same way', async () => {
  const f = fixture(); f.questions[0].prompt = 'A 24 V supply feeds a 6 Ω load. Find the current.'; f.questions[1].choices = ['only', 'three', 'choices'];
  const again = json({ question: { ...f.questions[0] } });
  const replacement = json({ question: { ...fixture().questions[0], prompt: 'Which formula gives the voltage across a resistor of resistance R carrying current I?' } });
  const fixedSchema = json({ question: fixture().questions[1] });
  const client = mockClient([json(f), again, replacement, fixedSchema]);
  const r = await cg.generateCheck({ client, SDK, context: context() });
  assert.equal(r.status, 'ready'); assert.equal(r.questions.length, 10);
  assert.deepEqual(r.verification.replaced, ['q1']); assert.deepEqual(r.verification.repaired, ['q2']);
  assert.equal(client.requests.length, 4);
});

test('a question over its type quota is rewritten as the type that is short', async () => {
  const f = fixture(); f.questions[9] = { ...f.questions[0], id: 'q10', prompt: 'Which unit is resistance measured in, on a component datasheet?', choices: ['ohm', 'volt', 'ampere', 'watt'], correctIndex: 0 };
  const short = json({ question: fixture().questions[9] });
  const client = mockClient([json(f), short]);
  const r = await cg.generateCheck({ client, SDK, context: context() });
  assert.equal(r.status, 'ready'); assert.equal(r.questions.filter(q => q.type === 'short').length, 2);
  assert.deepEqual(JSON.parse(client.requests[1].params.messages[0].content.split('<want>\n')[1].split('\n</want>')[0]), { type: 'short' });
});

test('near-duplicates: the same wording with the same numbers repeats; new numbers make a new question', () => {
  assert.equal(cg.similar('On a number line, what is the distance between the points -4 and 6, in units?', 'On a number line, what is the distance between the points -4 and 6?'), true);
  assert.equal(cg.similar('On a number line, what is the distance between the points -4 and 6, in units?', 'On a number line, what is the distance between the points -3 and 8, in units?'), false);
  assert.equal(cg.similar('A 24 V supply feeds a 6 Ω load. Find the current.', 'A 24 V supply feeds a 6 Ω load resistor. Find the current through it.'), true);
  assert.equal(cg.similar('Explain why the absolute value of a number is never negative.', 'Explain why absolute value of any number is never negative.'), true, 'wording alone, no numbers');
  assert.equal(cg.similar('Evaluate $|-15| - |4|$ as a pure number.', 'Evaluate $|-15| - |4|$ and give a pure number.'), true);
  assert.equal(cg.similar('Evaluate $|-15| - |4|$ as a pure number.', 'Evaluate $|-9| - |12|$ as a pure number.'), false);
});
