// Proficiency Checks in the main process: the check store behind IPC, generating a check with the
// Guide's Claude client (the key never leaves this process), grading a submitted attempt, flags,
// abandoning, the demonstration checklist and review items. Settings live in
// userData/checks-settings.json; usage and the monthly cap are shared with lessons.
//
// The page receives questions without their key while an attempt is open, and the key only in the
// result after it submits. Nothing here writes proficiency: a pass only makes Mark proficient
// available on the card, and the learner still presses it.
const path = require('node:path');
const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const { createCheckStore, demoDone } = require('./check-store.cjs');
const { getCheckStatus, isPass, scoreOf, ruleFrom, CONFIG } = require('./check-rules.cjs');
const { writeFileAtomic } = require('./save.cjs');
const cg = require('./check-gen.cjs');
const gr = require('./check-grade.cjs');
const { costOf } = require('./lessons.cjs');
const PRICING = require('./claude-pricing.json');

const DEFAULTS = { genModel: CONFIG.genModel, gradeModel: CONFIG.gradeModel, passThreshold: CONFIG.passThreshold, requiredPasses: CONFIG.requiredPasses,
  minDaysBetweenPasses: CONFIG.minDaysBetweenPasses, askBeforeGenerating: CONFIG.askBeforeGenerating, mix: CONFIG.mix };
const round4 = n => Math.round(n * 10000) / 10000;
const newId = () => `chk_${Date.now().toString(36)}_${crypto.randomBytes(5).toString('hex')}`;

// An attempt as the page may see it. Before it is graded: questions without their key. After: the
// whole record, with scores.
function view(attempt, rule) {
  const graded = attempt.status === 'graded';
  const base = { attemptId: attempt.attemptId, nodeId: attempt.nodeId, status: attempt.status, createdAt: attempt.createdAt, submittedAt: attempt.submittedAt ?? null,
    handsOn: !!attempt.handsOn, noLesson: !!attempt.noLesson, genModel: attempt.genModel, gradeModel: attempt.gradeModel, questionCount: attempt.questions.length };
  if (!graded) return { ...base, questions: cg.publicQuestions(attempt.questions) };
  return { ...base, questions: attempt.questions, responses: attempt.responses, perQuestionResult: attempt.perQuestionResult, flags: attempt.flags || {},
    ...scoreOf(attempt), passed: isPass(attempt, rule), threshold: rule.passThreshold };
}

// The questions a learner got wrong in graded checks (not flagged as a wrong key), newest first,
// each prompt once.
function missedOf(attempts) {
  const seen = new Set(), out = [];
  for (const a of [...attempts].filter(a => a.status === 'graded').sort((x, y) => String(y.submittedAt).localeCompare(String(x.submittedAt)))) {
    const wrong = new Set((a.perQuestionResult || []).filter(r => !r.correct).map(r => r.id));
    for (const q of a.questions) if (wrong.has(q.id) && !a.flags?.[q.id] && !seen.has(q.prompt)) { seen.add(q.prompt); out.push(q); }
  }
  return out;
}

// lessons: the lesson system (availability, the lesson store, shared usage and cap).
function createChecks({ dir, guide = null, SDK = null, lessons, now = () => new Date(), store: given = null }) {
  const store = given || createCheckStore(path.join(dir, 'checks'));
  const settingsFile = path.join(dir, 'checks-settings.json');
  let settings = { ...DEFAULTS };
  const jobs = new Map();
  const ready = (async () => { try { settings = { ...settings, ...JSON.parse(await fs.readFile(settingsFile, 'utf8')) }; } catch {} })();
  const rule = () => ruleFrom(settings);

  // Whether a check can be generated (or graded) now, and if not, why: shown on the card.
  function availability() {
    const s = guide?.status?.();
    if (!s || !s.hasKey) return { ok: false, reason: 'Add an Anthropic API key in Guide ▸ Settings to take a Proficiency Check. Past checks still open.' };
    if (!s.enabled) return { ok: false, reason: 'The Guide is turned off (Guide ▸ Settings), so nothing goes online. Past checks still open.' };
    if (s.state === 'disconnected' || s.state === 'connecting') return { ok: false, reason: 'Offline: no connection to Claude. Past checks still open; checks work again when the connection returns.' };
    if (s.state === 'key-rejected') return { ok: false, reason: 'Claude refused the API key. Check it in Guide ▸ Settings.' };
    const b = lessons.budget();
    if (b.reached) return { ok: false, reason: `This month's AI budget ($${b.cap.toFixed(2)}, shared by lessons and checks) is used up. Raise it in File ▸ Lessons, or wait for next month.` };
    if (!guide.client()) return { ok: false, reason: 'No Claude client is available.' };
    return { ok: true, reason: null };
  }
  async function status() { await ready; return { availability: availability(), settings: { ...settings }, rule: rule(), models: cg.MODELS, promptVersion: cg.PROMPT_VERSION, pricingChecked: PRICING.checked }; }
  async function setSettings(next = {}) {
    await ready;
    const s = { ...settings };
    for (const key of ['genModel', 'gradeModel']) if (next[key] !== undefined) { if (!cg.MODELS.includes(next[key])) throw Error('Unknown model.'); s[key] = next[key]; }
    if (next.passThreshold !== undefined) { const t = Number(next.passThreshold); if (!(t >= 0.5 && t <= 1)) throw Error('Choose a pass threshold from 50% to 100%.'); s.passThreshold = Math.round(t * 100) / 100; }
    if (next.requiredPasses !== undefined) { const n = Number(next.requiredPasses); if (!Number.isInteger(n) || n < 1 || n > 5) throw Error('Choose 1 to 5 required passes.'); s.requiredPasses = n; }
    if (next.minDaysBetweenPasses !== undefined) { const n = Number(next.minDaysBetweenPasses); if (!Number.isInteger(n) || n < 0 || n > 30) throw Error('Choose 0 to 30 days between passes.'); s.minDaysBetweenPasses = n; }
    if (next.askBeforeGenerating !== undefined) s.askBeforeGenerating = !!next.askBeforeGenerating;
    if (next.mix !== undefined) {
      const ok = m => m && ['mcq', 'numeric', 'short'].every(k => Number.isInteger(m[k]) && m[k] >= 0 && m[k] <= 10) && m.mcq + m.numeric + m.short === 10;
      if (!ok(next.mix.QUANT) || !ok(next.mix.QUAL)) throw Error('Each question mix needs whole numbers that add up to 10.');
      s.mix = { QUANT: { ...next.mix.QUANT }, QUAL: { ...next.mix.QUAL } };
    }
    settings = s;
    await writeFileAtomic(settingsFile, JSON.stringify(settings, null, 2));
    return status();
  }
  async function charge(usage, extra = {}) {
    const cost = costOf(usage.byModel);
    await lessons.addUsage({ requests: usage.requests, tokensIn: usage.tokensIn, tokensOut: usage.tokensOut, cost, ...extra });
    return cost;
  }

  // An in-progress attempt left behind (the window closed, the app quit) counts as abandoned.
  async function abandonOpen(mapKey, nodeId, except = null) {
    for (const a of await store.getAttempts(mapKey, nodeId)) if (a.status === 'in-progress' && a.attemptId !== except) await store.saveAttempt(mapKey, { ...a, status: 'abandoned', abandonedAt: now().toISOString() });
  }

  // Generates a check. lessonContext: built by the page from the map (src/lesson-context.js).
  // Returns { ok, attemptId, questions (no key), handsOn, noLesson } or { ok: false, kind, message }.
  async function start(jobId, mapKey, nodeId, lessonContext, { handsOn = false } = {}, onProgress = () => {}) {
    await ready;
    if (typeof jobId !== 'string' || jobs.has(jobId)) throw Error('Invalid check request.');
    if (!lessonContext?.skill?.name || !Array.isArray(lessonContext.prerequisites)) throw Error('Invalid check context.');
    const available = availability();
    if (!available.ok) return { ok: false, kind: 'unavailable', message: available.reason };
    await abandonOpen(mapKey, nodeId);
    const previous = (await store.getAttempts(mapKey, nodeId)).filter(a => a.questions?.length).slice(-2);
    const lessonRecords = await lessons.get(mapKey, nodeId).catch(() => null);
    const context = cg.buildCheckContext({ ...lessonContext, learner: (await lessons.status()).settings.learnerProfile }, {
      lessons: lessonRecords, handsOn, previousStems: previous.flatMap(a => a.questions.map(q => q.prompt)), config: { ...CONFIG, mix: settings.mix } });
    const controller = new AbortController();
    jobs.set(jobId, controller);
    try {
      const result = await cg.generateCheck({ client: guide.client(), SDK, genModel: settings.genModel, gradeModel: settings.gradeModel, context, signal: controller.signal, onProgress });
      const cost = await charge(result.usage, { checks: 1 });
      const attempt = { attemptId: newId(), nodeId, mapKey, createdAt: now().toISOString(), submittedAt: null, promptVersion: result.promptVersion,
        genModel: result.genModel, gradeModel: settings.gradeModel, inputHash: result.inputHash, handsOn: !!handsOn, noLesson: !context.lesson,
        questions: result.questions, responses: null, perQuestionResult: null, score: null, outOf: null, passed: null,
        tokensIn: result.usage.tokensIn, tokensOut: result.usage.tokensOut, cost: round4(cost), usageSteps: { generation: result.usage.byStep.generation, keyCheck: result.usage.byStep.keyCheck, grading: { in: 0, out: 0 } },
        costSteps: { generation: round4(costOf(result.usage.byStepModel.generation)), keyCheck: round4(costOf(result.usage.byStepModel.keyCheck)), grading: 0 }, byStepModel: result.usage.byStepModel,
        seconds: { generation: result.seconds }, status: result.status === 'flagged' ? 'flagged' : 'in-progress', verification: result.verification, flags: {} };
      await store.saveAttempt(mapKey, attempt);
      if (attempt.status === 'flagged') return { ok: false, kind: 'flagged', attemptId: attempt.attemptId,
        message: `The answer key could not be verified for ${result.verification.dropped.length || 'some'} question${result.verification.dropped.length === 1 ? '' : 's'}, so this check was not shown. It is saved as flagged; try again for a fresh check.` };
      return { ok: true, attemptId: attempt.attemptId, questions: cg.publicQuestions(attempt.questions), handsOn: attempt.handsOn, noLesson: attempt.noLesson, seconds: result.seconds };
    } catch (error) {
      return { ok: false, kind: error.kind || 'failed', message: error.message || String(error) };
    } finally { jobs.delete(jobId); }
  }
  function cancel(jobId) { jobs.get(jobId)?.abort(); }

  async function openAttempt(mapKey, nodeId, attemptId) {
    const a = await store.getAttempt(mapKey, nodeId, attemptId);
    if (!a) throw Error('There is no such check.');
    return a;
  }
  // Grades a submitted attempt. responses: { [questionId]: { choice } | { value, unit } | { text } | { dontKnow: true } }.
  async function submit(jobId, mapKey, nodeId, attemptId, responses) {
    await ready;
    const a = await openAttempt(mapKey, nodeId, attemptId);
    if (a.status !== 'in-progress') return { ok: false, kind: 'closed', message: 'This check is no longer open.' };
    if (!responses || typeof responses !== 'object') throw Error('Invalid answers.');
    const clean = {};
    for (const q of a.questions) {
      const r = responses[q.id];
      if (!r || typeof r !== 'object') return { ok: false, kind: 'incomplete', message: 'Answer every question, or choose "I don\'t know".' };
      clean[q.id] = r.dontKnow === true ? { dontKnow: true } : q.type === 'mcq' ? { choice: Number.isInteger(r.choice) ? r.choice : null } : q.type === 'numeric' ? { value: String(r.value ?? '').slice(0, 80), unit: String(r.unit ?? '').slice(0, 40) } : { text: String(r.text ?? '').slice(0, 4000) };
    }
    const needsModel = a.questions.some(q => q.type === 'short' && !clean[q.id].dontKnow && clean[q.id].text.trim());
    if (needsModel) { const available = availability(); if (!available.ok) return { ok: false, kind: 'unavailable', message: `${available.reason} Your answers are still on screen; submit again when it is back.` }; }
    const controller = new AbortController();
    if (typeof jobId === 'string') jobs.set(jobId, controller);
    try {
      const g = await gr.gradeAttempt({ client: needsModel ? guide.client() : null, SDK, gradeModel: a.gradeModel, questions: a.questions, responses: clean, signal: controller.signal });
      const cost = g.usage.requests ? await charge(g.usage) : 0;
      const graded = { ...a, status: 'graded', submittedAt: now().toISOString(), responses: clean, perQuestionResult: g.perQuestionResult, score: g.score, outOf: g.outOf,
        tokensIn: a.tokensIn + g.usage.tokensIn, tokensOut: a.tokensOut + g.usage.tokensOut, cost: round4(a.cost + cost),
        usageSteps: { ...a.usageSteps, grading: { in: g.usage.tokensIn, out: g.usage.tokensOut } }, costSteps: { ...a.costSteps, grading: round4(cost) },
        byStepModel: { ...a.byStepModel, grading: g.usage.byModel }, seconds: { ...a.seconds, grading: g.seconds } };
      graded.passed = isPass(graded, rule());
      await store.saveAttempt(mapKey, graded);
      return { ok: true, result: view(graded, rule()) };
    } catch (error) {
      return { ok: false, kind: error.kind || 'failed', message: `${error.message || String(error)} Your answers are still on screen; try submitting again.` };
    } finally { if (typeof jobId === 'string') jobs.delete(jobId); }
  }
  async function abandon(mapKey, nodeId, attemptId) {
    const a = await openAttempt(mapKey, nodeId, attemptId);
    if (a.status !== 'in-progress') return view(a, rule());
    const next = { ...a, status: 'abandoned', abandonedAt: now().toISOString() };
    await store.saveAttempt(mapKey, next);
    return view(next, rule());
  }
  // The learner says a question's key is wrong: the note is kept and the question leaves the
  // adjusted score. The original score stays on the record.
  async function flag(mapKey, nodeId, attemptId, questionId, note) {
    const a = await openAttempt(mapKey, nodeId, attemptId);
    if (a.status !== 'graded') throw Error('Only a graded check can have a question flagged.');
    if (!a.questions.some(q => q.id === questionId)) throw Error('There is no such question.');
    const flags = { ...(a.flags || {}), [questionId]: { excluded: true, note: String(note ?? '').trim().slice(0, 2000), at: now().toISOString() } };
    const next = { ...a, flags };
    next.passed = isPass(next, rule());
    await store.saveAttempt(mapKey, next);
    return view(next, rule());
  }

  async function get(mapKey, nodeId) { await ready; return (await store.getAttempts(mapKey, nodeId)).map(a => view(a, rule())); }
  async function getOne(mapKey, nodeId, attemptId) { await ready; return view(await openAttempt(mapKey, nodeId, attemptId), rule()); }
  // Card statuses for a whole map key. The page knows which skills are hands-on, so both readings
  // come back: plain and hands-on (which also needs the demonstration checklist).
  async function list(mapKey) {
    await ready;
    const out = {};
    for (const [nodeId, { attempts, demonstration }] of Object.entries(await store.list(mapKey))) {
      const done = demoDone(demonstration);
      out[nodeId] = { plain: getCheckStatus(attempts, { rule: rule() }), handsOn: getCheckStatus(attempts, { handsOn: true, demoDone: done, rule: rule() }), demonstration, missed: missedOf(attempts).length };
    }
    return out;
  }

  // The learner's own record of a hands-on demonstration: items they tick when the real work is done.
  // A check or a lesson never ticks one.
  async function setDemonstration(mapKey, nodeId, items) {
    if (!Array.isArray(items) || !items.length || items.length > 20) throw Error('A checklist needs 1 to 20 items.');
    const at = now().toISOString(), before = (await store.getDemonstration(mapKey, nodeId))?.items || [];
    const clean = items.map((i, n) => {
      if (!i || typeof i.text !== 'string' || !i.text.trim()) throw Error('Each checklist item needs text.');
      const id = typeof i.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(i.id) ? i.id : `d${n + 1}`, old = before.find(b => b.id === id);
      return { id, text: i.text.trim().slice(0, 300), done: i.done === true, doneAt: i.done === true ? (old?.done ? old.doneAt : at) : null };
    });
    await store.setDemonstration(mapKey, nodeId, { items: clean, updatedAt: at });
    return list(mapKey).then(all => all[nodeId]);
  }

  // Missed questions from graded checks, as review items ({ question, answer }) for guided review:
  // newest first, each question once, flagged keys left out.
  async function reviewItems(mapKey, nodeId) {
    const letter = i => String.fromCharCode(65 + i);
    return missedOf(await store.getAttempts(mapKey, nodeId)).slice(0, 6).map(q => ({
      question: q.type === 'mcq' ? [q.prompt, q.choices.map((c, i) => `- ${letter(i)}. ${c}`).join('\n')].join('\n\n') : q.prompt,
      answer: [`**Answer:** ${q.type === 'mcq' ? `${letter(q.correctIndex)}. ${q.choices[q.correctIndex]}` : q.type === 'numeric' ? `${q.answer}${q.unit ? ` ${q.unit}` : ''}` : q.modelAnswer}`,
        q.type === 'numeric' ? q.solution : q.explanation].join('\n\n'),
      source: 'check' }));
  }

  return { store, ready, availability, status, setSettings, start, cancel, submit, abandon, flag, get, getOne, list, setDemonstration, reviewItems, view: a => view(a, rule()) };
}

module.exports = { createChecks, view, DEFAULTS };
