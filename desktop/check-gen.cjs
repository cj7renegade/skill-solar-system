// Writing a Proficiency Check with Claude, in the main process. One generation request writes all
// ten questions (structured output, validated locally). Every numeric answer key is then checked:
// locally from the question's own arithmetic expression where it has one, otherwise by one short
// request to the grading model that solves the stems without the key. A question whose key does not
// hold is rewritten once, then replaced once; a check that still cannot reach its full set of
// verified questions comes back flagged and is never shown. Nothing here reads or writes
// proficiency, and nothing returned to the page carries a key before the learner submits.
const crypto = require('node:crypto');
const { structured, retryable, LessonError } = require('./lesson-gen.cjs');
const { tryEvaluate, within, convert } = require('./check-math.cjs');
const CONFIG = require('./check-config.json');

const PROMPT_VERSION = 'check-v1';
const MODELS = ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'];
const FUNCTIONS = 'sin cos tan asin acos atan (radians); sind cosd tand asind acosd atand atan2d (degrees); atan2 sqrt cbrt ln log10 log2 exp abs pow min max hypot';

const SYSTEM_PROMPT = `You are a precise technical examiner. You write one Proficiency Check: exactly 10 questions on a single skill from a learner's skill map. The learner studies alone toward building a humanoid robot. The check is evidence for the learner's own judgment of proficiency; it never decides proficiency.

You receive the skill, its immediate prerequisites, the lesson's objectives and key terms when a lesson exists, a list of practice items to avoid, the question stems of the learner's recent checks, and the question mix.

What to test:
- Test the skill's objectives: the lesson objectives when given, otherwise what the skill description says the learner can do. Every question's objective field names the objective it tests, copied word for word from the objectives list when one is given.
- Spread the questions across the objectives. No trivia: no history, names or dates unless the skill is about them.
- Pitch difficulty at the skill's level and helix level: a Core skill gets direct application, a Specialist skill gets multi-step reasoning.
- Never reuse, reword or lightly vary an item in avoid (the lesson's own practice) or doNotRepeat (recent checks). Use different situations, numbers and angles.

How to write:
- Original wording only. Do not reproduce textbook, standards or copyrighted text.
- Show units on every quantity, in every prompt, choice, answer and explanation. Use SI unless the skill is about another system.
- No question may need an image, diagram, file, tool, website or equipment. Describe anything visual in words.
- Each question has exactly one unambiguous correct answer under its own statement.
- Never state or imply that the learner is proficient or has passed.
- Math may use LaTeX between $...$. Code goes in fenced code blocks.

Question types (set every field that does not belong to the type to null):
- mcq: exactly 4 choices, plausible distractors drawn from common mistakes, no "all/none of the above", the correct position varied across questions. correctIndex is 0 to 3. explanation says why the answer is right and the main distractor wrong.
- numeric: answer is a plain number in unit (unit is "" for a pure number). tolerance is relative (percent, usually 1 to 2 for computed values) or absolute (for counts or values the learner rounds); never wider than needed. solution gives short worked steps with units. checkExpression is one arithmetic expression, using only numbers stated in the prompt (and pi or e), that evaluates to answer in unit. Allowed: + - * / ^ ( ) and the functions ${FUNCTIONS}. Set checkExpression to null only when the answer cannot be computed by plain arithmetic from the stated values.
- short: answerable in 1 to 3 sentences. modelAnswer is a complete correct answer. rubric lists 2 to 4 key points and required says how many must be present to count as correct. explanation teaches the point.

Hands-on skills (handsOn true): the check covers knowledge only. Never ask the learner to perform, build, measure or demonstrate anything. At least the number of questions given in handsOnSafetyQuestions have focus "safety" (hazards, protective measures, stop conditions) or "procedure" (correct order, correct technique, checks before and after). Elsewhere focus is "concept".

Follow questionMix exactly: QUANT skills use the stated numbers of mcq, numeric and short. QUAL skills use exactly the stated number of short questions; they use up to the stated number of numeric questions when the topic has real quantities, and mcq for the rest of the remaining questions.
Give the questions ids q1 to q10 in order. Follow the JSON schema exactly. Write only the JSON.`;

const str = { type: 'string' }, nstr = { type: ['string', 'null'] };
const QUESTION = {
  type: 'object', additionalProperties: false,
  required: ['id', 'type', 'focus', 'prompt', 'objective', 'choices', 'correctIndex', 'explanation', 'answer', 'unit', 'tolerance', 'solution', 'checkExpression', 'modelAnswer', 'rubric'],
  properties: {
    id: str, type: { type: 'string', enum: ['mcq', 'numeric', 'short'] }, focus: { type: 'string', enum: ['concept', 'safety', 'procedure'] }, prompt: str, objective: str,
    choices: { type: ['array', 'null'], items: str }, correctIndex: { type: ['integer', 'null'] }, explanation: nstr,
    answer: { type: ['number', 'null'] }, unit: nstr,
    tolerance: { anyOf: [{ type: 'null' }, { type: 'object', additionalProperties: false, required: ['mode', 'value'], properties: { mode: { type: 'string', enum: ['absolute', 'relative'] }, value: { type: 'number' } } }] },
    solution: nstr, checkExpression: nstr, modelAnswer: nstr,
    rubric: { anyOf: [{ type: 'null' }, { type: 'object', additionalProperties: false, required: ['points', 'required'], properties: { points: { type: 'array', items: str }, required: { type: 'integer' } } }] }
  }
};
const CHECK_SCHEMA = { type: 'object', additionalProperties: false, required: ['questions'], $defs: { question: QUESTION }, properties: { questions: { type: 'array', items: { $ref: '#/$defs/question' } } } };
const ONE_SCHEMA = { type: 'object', additionalProperties: false, required: ['question'], $defs: { question: QUESTION }, properties: { question: { $ref: '#/$defs/question' } } };

// The independent re-solve (answer-key check), sent to the grading model without the key.
const SOLVE_PROMPT = `You solve short technical problems independently and carefully. For each problem, work it out from its statement alone, with units. Report value as a plain number expressed in the unit given for that problem, or null if the statement does not determine a single number. Follow the JSON schema exactly. Write only the JSON.`;
const SOLVE_SCHEMA = { type: 'object', additionalProperties: false, required: ['answers'], properties: { answers: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'value', 'unit'], properties: { id: str, value: { type: ['number', 'null'] }, unit: nstr } } } } };
const REPAIR_PROMPT = `${SYSTEM_PROMPT}

You are now fixing one numeric question whose answer key failed an independent check. Write a corrected version: the same objective, type and difficulty, solvable from its statement, with a correct answer, tolerance, solution and checkExpression. Keep its id. Return it as {"question": ...}.`;
const REPLACE_PROMPT = `${SYSTEM_PROMPT}

You are now writing one replacement question for a check whose numeric question had to be dropped. Write a new numeric question (or an mcq if the objective has no sound numeric form) testing the same objective, different in situation and numbers from the dropped one and from every question listed. Keep the given id. Return it as {"question": ...}.`;

// --- Context ------------------------------------------------------------------------------------
// The context of one check, from the lesson context the page built from the map, the skill's
// lessons (for objectives, key terms and the practice to avoid) and the stems of recent checks.
function lessonParts(lessons) {
  const ai = lessons?.ai?.content, archive = lessons?.archive?.content?.lesson;
  const avoid = [];
  if (ai) {
    if (ai.workedExample?.problem) avoid.push(ai.workedExample.problem);
    for (const p of [...(ai.guidedPractice || []), ...(ai.independentPractice || [])]) if (p?.prompt) avoid.push(p.prompt);
    for (const q of ai.checkForUnderstanding || []) if (q?.question) avoid.push(q.question);
    return { lesson: { source: 'ai', objectives: ai.objectives || [], keyTerms: (ai.keyTerms || []).map(k => k.term) }, avoid };
  }
  if (archive) {
    for (const key of ['practice', 'boundary_case']) if (archive[key]?.question) avoid.push(archive[key].question);
    if (typeof archive.worked_example === 'string') avoid.push(archive.worked_example);
    else if (archive.worked_example?.problem) avoid.push(archive.worked_example.problem);
    return { lesson: { source: 'reviewed', objectives: Array.isArray(archive.objectives) ? archive.objectives : [], keyTerms: [] }, avoid };
  }
  return { lesson: null, avoid };
}
const mixFor = (type, mix = CONFIG.mix) => ({ ...(type === 'QUANT' ? mix.QUANT : mix.QUAL) });
function buildCheckContext(lessonContext, { lessons = null, previousStems = [], handsOn = false, config = CONFIG } = {}) {
  const { lesson, avoid } = lessonParts(lessons);
  const type = lessonContext.skill.type === 'QUANT' ? 'QUANT' : 'QUAL';
  return {
    skill: { ...lessonContext.skill, type }, handsOn: !!handsOn, safetyRequired: !!lessonContext.safetyRequired,
    prerequisites: (lessonContext.prerequisites || []).map(p => p.name),
    lesson, avoid, doNotRepeat: previousStems.slice(0, 40),
    questionMix: mixFor(type, config.mix), handsOnSafetyQuestions: handsOn ? config.handsOnSafetyQuestions : 0,
    learner: lessonContext.learner
  };
}
const sha256 = text => crypto.createHash('sha256').update(text).digest('hex');
// The hash of what the check was written from (the learner profile and recent stems are not part of it).
const inputHash = context => sha256(JSON.stringify({ ...context, learner: undefined, doNotRepeat: undefined }));

// --- Validation ---------------------------------------------------------------------------------
const text = v => typeof v === 'string' && v.trim().length > 0;
const words = s => new Set(String(s).toLowerCase().replace(/\$[^$]*\$/g, ' ').match(/[a-z0-9.]{3,}/g) || []);
// Near-duplicates: most of the words of the shorter text appear in the other.
function similar(a, b) {
  const x = words(a), y = words(b);
  if (x.size < 4 || y.size < 4) return false;
  let shared = 0; for (const w of x) if (y.has(w)) shared++;
  return shared / Math.min(x.size, y.size) >= 0.8;
}
const NEEDS_PICTURE = /\b(see|shown in|refer to|in) (the )?(figure|diagram|image|picture|photo|graph|schematic) (below|above|shown)|\b(the )?(figure|diagram|image|picture) (below|above)\b/i;

function validateQuestion(q) {
  const p = [];
  if (!q || typeof q !== 'object') return ['A question is not an object.'];
  const id = q.id || '?';
  if (!text(q.id) || !text(q.prompt) || !text(q.objective)) p.push(`${id}: id, prompt and objective are required.`);
  if (NEEDS_PICTURE.test(q.prompt || '')) p.push(`${id}: needs a picture.`);
  if (q.type === 'mcq') {
    if (!Array.isArray(q.choices) || q.choices.length !== 4 || !q.choices.every(text) || new Set(q.choices.map(c => c.trim().toLowerCase())).size !== 4) p.push(`${id}: an mcq needs 4 distinct choices.`);
    if (!Number.isInteger(q.correctIndex) || q.correctIndex < 0 || q.correctIndex > 3) p.push(`${id}: correctIndex must be 0 to 3.`);
    if (!text(q.explanation)) p.push(`${id}: an mcq needs an explanation.`);
  } else if (q.type === 'numeric') {
    if (!Number.isFinite(q.answer)) p.push(`${id}: a numeric question needs a numeric answer.`);
    if (typeof q.unit !== 'string' && q.unit !== null) p.push(`${id}: unit must be text.`);
    const t = q.tolerance;
    if (!t || !['absolute', 'relative'].includes(t.mode) || !(t.value > 0) || (t.mode === 'relative' && t.value > 10)) p.push(`${id}: tolerance must be positive (relative at most 10%).`);
    if (!text(q.solution)) p.push(`${id}: a numeric question needs a worked solution.`);
  } else if (q.type === 'short') {
    if (!text(q.modelAnswer)) p.push(`${id}: a short question needs a model answer.`);
    const r = q.rubric;
    if (!r || !Array.isArray(r.points) || r.points.length < 2 || r.points.length > 4 || !r.points.every(text) || !Number.isInteger(r.required) || r.required < 1 || r.required > r.points.length) p.push(`${id}: the rubric needs 2 to 4 points and a required count.`);
    if (!text(q.explanation)) p.push(`${id}: a short question needs an explanation.`);
  } else p.push(`${id}: unknown type ${q.type}.`);
  return p;
}
// The type counts a check must have: QUANT exactly; QUAL exactly the short count, numeric up to
// its count and mcq for the rest.
function mixProblems(questions, context) {
  const mix = context.questionMix, count = t => questions.filter(q => q.type === t).length;
  if (context.skill.type === 'QUANT') return ['mcq', 'numeric', 'short'].filter(t => count(t) !== mix[t]).map(t => `Expected ${mix[t]} ${t}, got ${count(t)}.`);
  const out = [];
  if (count('short') !== mix.short) out.push(`Expected ${mix.short} short, got ${count('short')}.`);
  if (count('numeric') > mix.numeric) out.push(`At most ${mix.numeric} numeric, got ${count('numeric')}.`);
  if (count('mcq') + count('numeric') !== mix.mcq + mix.numeric) out.push(`Expected ${mix.mcq + mix.numeric} mcq and numeric together.`);
  return out;
}
const total = context => Object.values(context.questionMix).reduce((a, b) => a + b, 0);
function validateCheck(check, context) {
  if (!check || !Array.isArray(check.questions)) return ['The check has no questions.'];
  const qs = check.questions, out = [];
  if (qs.length !== total(context)) out.push(`Expected ${total(context)} questions, got ${qs.length}.`);
  if (new Set(qs.map(q => q?.id)).size !== qs.length) out.push('Question ids must be unique.');
  for (const q of qs) out.push(...validateQuestion(q));
  out.push(...mixProblems(qs, context));
  if (context.handsOn && qs.filter(q => q.focus === 'safety' || q.focus === 'procedure').length < context.handsOnSafetyQuestions) out.push(`A hands-on skill needs at least ${context.handsOnSafetyQuestions} safety or procedure questions.`);
  for (const q of qs) {
    if (context.avoid.some(a => similar(q.prompt, a))) out.push(`${q.id} repeats a lesson practice item.`);
    if (context.doNotRepeat.some(a => similar(q.prompt, a))) out.push(`${q.id} repeats a recent check question.`);
  }
  return out;
}

// What the page may see while an attempt is open: the question, never its key.
const PUBLIC_FIELDS = ['id', 'type', 'focus', 'prompt', 'objective'];
function publicQuestion(q) {
  const out = Object.fromEntries(PUBLIC_FIELDS.map(k => [k, q[k]]));
  if (q.type === 'mcq') out.choices = [...q.choices];
  if (q.type === 'numeric') out.unit = q.unit || '';
  return out;
}
const publicQuestions = questions => questions.map(publicQuestion);

// --- The answer-key check -----------------------------------------------------------------------
// A question's own arithmetic, evaluated here: true (agrees), false (disagrees) or null (no
// expression, or one that cannot be read).
function localCheck(q) {
  if (q.type !== 'numeric' || !q.checkExpression) return null;
  const v = tryEvaluate(q.checkExpression);
  if (v === null) return null;
  return within(v, q.answer, widest(q.tolerance));
}
// The key check compares with at least 0.5 % room, so honest rounding in a stem never fails it.
const widest = t => t?.mode === 'absolute' ? t : { mode: 'relative', value: Math.max(0.5, t?.value ?? 1) };
// An independent answer against the key: converted to the key's unit when the units differ.
function agreesWith(q, answer) {
  if (!answer || answer.value == null || !Number.isFinite(answer.value)) return false;
  let v = answer.value;
  if (answer.unit && q.unit && answer.unit.trim() !== q.unit.trim()) { const c = convert(v, answer.unit, q.unit); if (c.ok) v = c.value; else if (c.reason === 'unit') return false; }
  return within(v, q.answer, widest(q.tolerance));
}

// --- Generation ---------------------------------------------------------------------------------
// Generates and verifies one check. Returns { questions, status ('ready' | 'flagged'),
// verification, usage, genModel, gradeModel, promptVersion, inputHash, seconds }. onProgress({ stage }).
async function generateCheck({ client, SDK, genModel = CONFIG.genModel, gradeModel = CONFIG.gradeModel, context, signal, onProgress = () => {} }) {
  if (!MODELS.includes(genModel) || !MODELS.includes(gradeModel)) throw new LessonError('invalid', 'Unknown model.');
  const usage = { tokensIn: 0, tokensOut: 0, requests: 0, byModel: {}, byStep: { generation: { in: 0, out: 0 }, keyCheck: { in: 0, out: 0 } }, byStepModel: { generation: {}, keyCheck: {} } };
  const count = (u, m, step) => {
    const inTok = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
    usage.tokensIn += inTok; usage.tokensOut += u.output_tokens || 0; usage.requests++;
    usage.byStep[step].in += inTok; usage.byStep[step].out += u.output_tokens || 0;
    for (const row of [usage.byModel[m] ??= { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 }, usage.byStepModel[step][m] ??= { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 }]) {
      row.input += u.input_tokens || 0; row.cacheRead += u.cache_read_input_tokens || 0; row.cacheWrite += u.cache_creation_input_tokens || 0; row.output += u.output_tokens || 0;
    }
  };
  async function attempt(fn) {
    for (let n = 1; ; n++) {
      try { return await fn(n); }
      catch (error) {
        if (signal?.aborted || error instanceof SDK.APIUserAbortError) throw new LessonError('cancelled', 'Cancelled.');
        const again = n < 2 && (error instanceof LessonError ? error.kind === 'invalid' : retryable(error, SDK));
        if (!again) throw error instanceof LessonError ? error : new LessonError(error instanceof SDK.APIConnectionError ? 'offline' : error instanceof SDK.RateLimitError ? 'busy' : 'failed', error.message || String(error));
        onProgress({ stage: 'retrying' });
      }
    }
  }
  const started = Date.now(), userContext = `<check_context>\n${JSON.stringify(context, null, 2)}\n</check_context>`;
  onProgress({ stage: 'writing' });
  const gen = await attempt(async () => {
    const r = await structured({ client, model: genModel, system: SYSTEM_PROMPT, schema: CHECK_SCHEMA, signal, maxTokens: 16000, user: `Write the Proficiency Check for this skill.\n\n${userContext}` });
    count(r.usage, r.model, 'generation');
    const problems = validateCheck(r.value, context);
    if (problems.length) throw new LessonError('invalid', `The check did not pass its checks: ${problems.slice(0, 3).join(' ')}`);
    return r;
  });
  let questions = gen.value.questions.map(q => ({ ...q, unit: q.type === 'numeric' ? (q.unit || '') : q.unit }));

  // Every numeric key: local arithmetic first, then one batched independent re-solve for the rest.
  onProgress({ stage: 'checking' });
  const log = [];
  async function solveRemotely(list) {
    if (!list.length) return new Map();
    const r = await attempt(async () => structured({ client, model: gradeModel, system: SOLVE_PROMPT, schema: SOLVE_SCHEMA, signal, maxTokens: 8000,
      user: `Skill: ${context.skill.name}\n\n<problems>\n${JSON.stringify(list.map(q => ({ id: q.id, prompt: q.prompt, unit: q.unit || '(a pure number)' })), null, 2)}\n</problems>` }));
    count(r.usage, r.model, 'keyCheck');
    return new Map((r.value.answers || []).map(a => [a.id, a]));
  }
  async function verify(list) {
    const results = new Map(), remote = [];
    for (const q of list) { const local = localCheck(q); if (local === null) remote.push(q); else results.set(q.id, { ok: local, how: 'local' }); }
    const solved = await solveRemotely(remote);
    for (const q of remote) results.set(q.id, { ok: agreesWith(q, solved.get(q.id)), how: 'model', independent: solved.get(q.id) ?? null });
    return results;
  }
  const numeric = () => questions.filter(q => q.type === 'numeric');
  const results = await verify(numeric());
  for (const q of numeric()) log.push({ id: q.id, step: 'first', ...results.get(q.id) });
  const others = id => questions.filter(q => q.id !== id).map(q => q.prompt);
  const valid = q => !validateQuestion(q).length && !context.avoid.some(a => similar(q.prompt, a)) && !context.doNotRepeat.some(a => similar(q.prompt, a));
  for (const bad of numeric().filter(q => !results.get(q.id).ok)) {
    let fixed = null;
    for (const [stage, prompt] of [['repairing', REPAIR_PROMPT], ['replacing', REPLACE_PROMPT]]) {
      onProgress({ stage, question: bad.id });
      const r = await attempt(async () => structured({ client, model: genModel, system: prompt, schema: ONE_SCHEMA, signal, maxTokens: 6000,
        user: `${userContext}\n\n<question id="${bad.id}">\n${JSON.stringify(stage === 'repairing' ? bad : { id: bad.id, objective: bad.objective, droppedPrompt: bad.prompt }, null, 2)}\n</question>\n\n<independent_check>\n${JSON.stringify(results.get(bad.id))}\n</independent_check>\n\n<other_questions>\n${JSON.stringify(others(bad.id))}\n</other_questions>` }));
      count(r.usage, r.model, 'keyCheck');
      const candidate = { ...r.value.question, id: bad.id, unit: r.value.question.type === 'numeric' ? (r.value.question.unit || '') : r.value.question.unit };
      if (!valid(candidate) || !(context.skill.type === 'QUANT' ? ['numeric'] : ['numeric', 'mcq']).includes(candidate.type)) { log.push({ id: bad.id, step: stage, ok: false, how: 'invalid' }); continue; }
      const check = candidate.type === 'numeric' ? (await verify([candidate])).get(bad.id) : { ok: true, how: 'mcq replacement' };
      log.push({ id: bad.id, step: stage, ...check });
      if (check.ok) { fixed = candidate; break; }
    }
    questions = fixed ? questions.map(q => q.id === bad.id ? fixed : q) : questions.filter(q => q.id !== bad.id);
  }
  const dropped = log.filter(l => l.step === 'first' && !l.ok).map(l => l.id).filter(id => !questions.some(q => q.id === id));
  // A QUAL replacement may turn a numeric question into an mcq; the mix stays within its rule.
  const status = dropped.length || mixProblems(questions, context).length ? 'flagged' : 'ready';
  const verification = { checkedAt: new Date().toISOString(), numeric: numeric().length, local: log.filter(l => l.step === 'first' && l.how === 'local').length,
    model: log.filter(l => l.step === 'first' && l.how === 'model').length, mismatches: log.filter(l => l.step === 'first' && !l.ok).map(l => l.id),
    repaired: log.filter(l => l.step === 'repairing' && l.ok).map(l => l.id), replaced: log.filter(l => l.step === 'replacing' && l.ok).map(l => l.id), dropped, log };
  return { questions, status, verification, usage, genModel: gen.model, gradeModel, promptVersion: PROMPT_VERSION, inputHash: inputHash(context), seconds: Math.round((Date.now() - started) / 100) / 10 };
}

module.exports = { generateCheck, buildCheckContext, validateCheck, validateQuestion, publicQuestions, publicQuestion, localCheck, agreesWith, similar, inputHash, mixFor,
  SYSTEM_PROMPT, SOLVE_PROMPT, CHECK_SCHEMA, ONE_SCHEMA, SOLVE_SCHEMA, QUESTION, PROMPT_VERSION, MODELS, PUBLIC_FIELDS };
