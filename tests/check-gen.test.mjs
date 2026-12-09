// Proficiency Check generation with a mocked Claude client (no real calls): the context builder
// (lesson practice passed as "avoid"), the question schema and local validation (good and bad
// payloads), the key never in what the page sees, and the answer-key check: local arithmetic, an
// independent re-solve, a repaired key, and a check that ends flagged.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { buildLessonContext } from '../src/lesson-context.js';
import { prerequisiteIndex } from '../src/learner.js';

const require = createRequire(import.meta.url);
const SDK = require('@anthropic-ai/sdk');
const cg = require('../desktop/check-gen.cjs');
export const fixture = () => JSON.parse(readFileSync(new URL('./fixtures/check-quant.json', import.meta.url), 'utf8'));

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
export function mockClient(replies) {
  const requests = [];
  return { requests, beta: { messages: { stream: (params, options) => {
    requests.push({ params, options });
    const next = replies.shift();
    return { on: () => {}, finalMessage: async () => {
      if (options?.signal?.aborted) throw new SDK.APIUserAbortError();
      if (next === undefined) throw Error('No more scripted replies.');
      const r = typeof next === 'function' ? next(params) : next;
      if (r.error) throw r.error;
      return { content: [{ type: 'text', text: r.text }], stop_reason: r.stop || 'end_turn', model: params.model, usage: { input_tokens: 1000, output_tokens: 500 } };
    } };
  } } } };
}
const json = v => ({ text: JSON.stringify(v) });

test('a check whose numeric keys all hold locally takes one request, with the request shape the docs require', async () => {
  const client = mockClient([json(fixture())]), stages = [];
  const r = await cg.generateCheck({ client, SDK, context: context(), onProgress: p => stages.push(p.stage) });
  assert.equal(r.status, 'ready'); assert.equal(r.questions.length, 10); assert.equal(client.requests.length, 1);
  assert.deepEqual([r.verification.numeric, r.verification.local, r.verification.model, r.verification.mismatches.length], [5, 5, 0, 0]);
  assert.equal(r.genModel, 'claude-haiku-5-5'); assert.equal(r.promptVersion, 'check-v1'); assert.deepEqual(stages, ['writing', 'checking']);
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
  assert.match(client.requests[1].params.system, /fixing one numeric question/);
});

test('a key that still fails after a rewrite and a replacement is dropped, and the check ends flagged', async () => {
  const f = fixture(); f.questions[5].answer = 5.5;  // 0.05² × 220 is 0.55 W
  const wrong = prompt => json({ question: { ...f.questions[5], prompt } });
  const client = mockClient([json(f), wrong('A current of 0.05 A flows through a 220 Ω load resistor. Find its power.'), wrong('A 220 Ω resistor carries 50 mA. What power does it dissipate as heat?')]);
  const r = await cg.generateCheck({ client, SDK, context: context() });
  assert.equal(r.status, 'flagged'); assert.equal(r.questions.length, 9); assert.deepEqual(r.verification.dropped, ['q6']);
  assert.match(client.requests[2].params.system, /writing one replacement question/);
  assert.equal(r.verification.log.filter(l => l.id === 'q6').length, 3);
});

test('invalid JSON and failed validation get one retry; then a clear error and nothing returned', async () => {
  const f = fixture(), bad = fixture(); bad.questions.pop();
  const r = await cg.generateCheck({ client: mockClient([{ text: '{not json' }, json(f)]), SDK, context: context() });
  assert.equal(r.status, 'ready');
  await assert.rejects(cg.generateCheck({ client: mockClient([json(bad), json(bad)]), SDK, context: context() }), e => e.kind === 'invalid' && /did not pass its checks/.test(e.message));
  const rate = () => ({ error: new SDK.RateLimitError(429, {}, 'rate limited', new Headers()) });
  await assert.rejects(cg.generateCheck({ client: mockClient([rate(), rate()]), SDK, context: context() }), e => e.kind === 'busy');
  await assert.rejects(cg.generateCheck({ client: mockClient([{ text: '{}', stop: 'refusal' }]), SDK, context: context() }), e => e.kind === 'refusal');
});
