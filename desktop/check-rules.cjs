// The Proficiency Check pass rule and a skill's check status, from its saved attempts. Pure, so it is
// tested without Electron. A status is evidence shown on the card; nothing here sets proficiency.
const CONFIG = require('./check-config.json');

const DAY = 86_400_000;
// Calendar day on this computer, as a number of days, so "2 days apart" means two dates apart.
const dayNumber = iso => { const d = new Date(iso); return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY); };
const dateOf = n => new Date(n * DAY).toISOString().slice(0, 10);

// The score of a graded attempt: correct answers out of the questions kept. Questions the learner
// flagged as having a wrong key are left out of the adjusted score; the original stays on record.
function scoreOf(attempt) {
  const results = attempt?.perQuestionResult || [];
  const flagged = new Set(Object.entries(attempt?.flags || {}).filter(([, f]) => f?.excluded).map(([id]) => id));
  const kept = results.filter(r => !flagged.has(r.id));
  return { score: results.filter(r => r.correct).length, outOf: results.length, adjusted: kept.filter(r => r.correct).length, adjustedOutOf: kept.length, excluded: flagged.size };
}

const isPass = (attempt, rule = CONFIG) => {
  if (attempt?.status !== 'graded') return false;
  const s = scoreOf(attempt);
  return s.adjustedOutOf > 0 && s.adjusted / s.adjustedOutOf >= rule.passThreshold - 1e-9;
};

// The passes that count: the earliest pass, then each next pass at least minDaysBetweenPasses
// calendar days after the last one counted.
function countedPasses(attempts, rule = CONFIG) {
  const passes = attempts.filter(a => isPass(a, rule)).sort((a, b) => String(a.submittedAt).localeCompare(String(b.submittedAt)));
  const counted = [];
  for (const a of passes) if (!counted.length || dayNumber(a.submittedAt) - dayNumber(counted.at(-1).submittedAt) >= rule.minDaysBetweenPasses) counted.push(a);
  return { passes, counted };
}

// status: 'ready' | 'needs-demonstration' | 'failed-last' | 'passed-once' | 'none'.
// handsOn: the skill needs a real demonstration; demoDone: its checklist is complete.
function getCheckStatus(attempts = [], { handsOn = false, demoDone = false, rule = CONFIG } = {}) {
  const graded = attempts.filter(a => a.status === 'graded').sort((a, b) => String(a.submittedAt).localeCompare(String(b.submittedAt)));
  const last = graded.at(-1) || null, { passes, counted } = countedPasses(graded, rule);
  const enough = counted.length >= rule.requiredPasses;
  const lastScore = last ? scoreOf(last) : null;
  const out = {
    status: 'none', attempts: attempts.length, graded: graded.length, passes: passes.length, counted: counted.length, required: rule.requiredPasses,
    lastScore, lastAt: last?.submittedAt ?? null, lastPassed: last ? isPass(last, rule) : null,
    evidenceAttemptIds: enough ? counted.slice(0, rule.requiredPasses).map(a => a.attemptId) : [],
    retakeAfter: counted.length && !enough ? dateOf(dayNumber(counted.at(-1).submittedAt) + rule.minDaysBetweenPasses) : null,
    handsOn, demoDone
  };
  if (enough) out.status = handsOn && !demoDone ? 'needs-demonstration' : 'ready';
  else if (last && !out.lastPassed) out.status = 'failed-last';
  else if (passes.length) out.status = 'passed-once';
  return out;
}

// Settings may override the defaults; only known keys with sane values are taken.
function ruleFrom(settings = {}) {
  const r = { ...CONFIG };
  const n = (v, lo, hi) => Number.isFinite(Number(v)) && Number(v) >= lo && Number(v) <= hi ? Number(v) : null;
  const t = n(settings.passThreshold, 0.5, 1); if (t !== null) r.passThreshold = t;
  const p = n(settings.requiredPasses, 1, 5); if (p !== null) r.requiredPasses = Math.round(p);
  const d = n(settings.minDaysBetweenPasses, 0, 30); if (d !== null) r.minDaysBetweenPasses = Math.round(d);
  return r;
}

module.exports = { getCheckStatus, scoreOf, isPass, countedPasses, ruleFrom, dayNumber, CONFIG };
