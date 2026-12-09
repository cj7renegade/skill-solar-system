// The Proficiency Check view: generating a check with an honest progress view, the 10 questions on
// one page, grading, results grouped by lesson objective (with the key, the explanation and the
// grader's feedback), flagging a question whose key is wrong, and the list of past checks.
// The page never holds a key before submitting: the main process sends questions only, then the
// graded result. Closing an open check saves it as abandoned. Nothing here writes proficiency.
import { askConfirm, askDanger } from './theme/confirm.js';
import { SegmentedProgress } from './theme/components.js';
import { renderMarkdown } from './lesson-render.js';
import { buildLessonContext } from './lesson-context.js';
import { lessonKey } from './lessons.js';
import { isHandsOn } from './checks.js';
import { modelName } from './lesson-ui.js';

const TYPE_LABEL = { mcq: 'Multiple choice', numeric: 'Numeric', short: 'Short answer' };
const pct = t => `${Math.round(t * 100)}%`;
export const HANDS_ON_NOTE = 'This check covers knowledge only. Complete the demonstration checklist to mark proficient.';
export const NO_LESSON_NOTE = 'No lesson yet. The check is based on the skill description only.';
const clean = m => String(m || '').replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

// How a response reads in the results.
export function answerText(q, response) {
  if (!response || response.dontKnow) return "I don't know";
  if (q.type === 'mcq') return Number.isInteger(response.choice) ? `${String.fromCharCode(65 + response.choice)}. ${q.choices[response.choice]}` : 'No choice';
  if (q.type === 'numeric') return `${response.value}${response.unit ? ` ${response.unit}` : ''}`.trim() || 'No answer';
  return response.text?.trim() || 'No answer';
}
export function keyText(q) {
  if (q.type === 'mcq') return `${String.fromCharCode(65 + q.correctIndex)}. ${q.choices[q.correctIndex]}`;
  if (q.type === 'numeric') { const t = q.tolerance; return `${q.answer}${q.unit ? ` ${q.unit}` : ''} (${t.mode === 'relative' ? `±${t.value}%` : `±${t.value}${q.unit ? ` ${q.unit}` : ''}`})`; }
  return q.modelAnswer;
}
// Questions grouped by the objective they test, in the order objectives first appear.
export function byObjective(questions) {
  const groups = new Map();
  questions.forEach((q, i) => { if (!groups.has(q.objective)) groups.set(q.objective, []); groups.get(q.objective).push({ q, number: i + 1 }); });
  return [...groups].map(([objective, items]) => ({ objective, items }));
}

// bridge: window.desktop.checks. getStatus(): the checks status (availability, settings, rule).
// getCheckState(node): the card's check state, after the index reloads. onChanged(): re-render.
export function createCheckUI({ bridge, el, dialog, title, body, getGraph, getLearner, getStatus, getLessonProfile = () => null, getCheckState = () => null, onChanged = async () => {}, beforeOpen = () => {} }) {
  let openId = null, phase = null, job = null, current = null, sequence = 0;
  const progress = new Map();
  bridge?.onProgress((jobId, p) => progress.get(jobId)?.(p));
  const nodeById = id => getGraph().nodes.find(n => n.id === id);
  function show(node) { beforeOpen(); openId = node.id; title.textContent = `Proficiency Check · ${node.name}`; if (!dialog.open) dialog.showModal(); }
  const say = (cls, text, id = null) => el('p', { class: cls, text, ...(id ? { id } : {}) });

  async function start(id) {
    const node = nodeById(id), status = getStatus();
    if (!node || job || !bridge) return;
    if (!status?.availability.ok) { show(node); phase = 'message'; body.replaceChildren(say('lesson-flag', status?.availability.reason || 'Checks are not available.', 'check-unavailable')); return; }
    const gen = modelName(status.settings.genModel), grade = modelName(status.settings.gradeModel);
    if (status.settings.askBeforeGenerating && !await askConfirm(`Take a 10-question Proficiency Check on "${node.name}"? ${gen} writes it (usually 20–60 seconds) and ${grade} grades the short answers. It costs about a cent or two. A check is evidence for you; it never marks proficiency.`)) return;
    const graph = getGraph(), context = buildLessonContext(graph, node, { index: getLearner().index, learnerProfile: getLessonProfile() || undefined });
    const handsOn = isHandsOn(node);
    show(node); phase = 'generating';
    const jobId = `C${Date.now()}-${++sequence}`; job = jobId;
    const stage = say('lesson-stage', 'Writing the questions…', 'check-stage'), clock = el('span', { class: 'edge-note', id: 'check-clock' }), started = Date.now();
    const timer = setInterval(() => { clock.textContent = `${Math.round((Date.now() - started) / 1000)} s · usually 20–60 s, longer when an answer key is rechecked`; }, 500);
    body.replaceChildren(el('div', { class: 'lesson-generating', id: 'check-generating' },
      el('h3', { text: 'Writing your check…' }), stage, clock,
      SegmentedProgress({ label: 'Writing', scanning: true }),
      el('button', { id: 'check-cancel', text: 'Cancel', onclick: () => bridge.cancel(jobId) }),
      say('edge-note', `${gen} writes 10 new questions from this skill${handsOn ? ' (knowledge only: it is hands-on)' : ''}, then every numeric answer key is checked before you see anything. Nothing is shown until the whole check is ready.`)));
    progress.set(jobId, p => {
      stage.textContent = p.stage === 'checking' ? 'Checking every numeric answer key…' : p.stage === 'repairing' ? `Rewriting question ${p.question}, whose answer key did not hold…`
        : p.stage === 'replacing' ? `Replacing question ${p.question}…` : p.stage === 'retrying' ? 'Something went wrong; trying once more…' : 'Writing the questions…';
    });
    let result;
    try { result = await bridge.start(jobId, lessonKey(graph), id, context, { handsOn }); }
    catch (error) { result = { ok: false, kind: 'failed', message: clean(error.message) }; }
    finally { clearInterval(timer); progress.delete(jobId); job = null; }
    await onChanged();
    if (openId !== id) return;
    if (result.ok) { current = { node, attemptId: result.attemptId, questions: result.questions, handsOn: result.handsOn, noLesson: result.noLesson, responses: {} }; return quiz(); }
    phase = 'message';
    body.replaceChildren(say(result.kind === 'cancelled' ? 'edge-note' : 'lesson-flag', result.kind === 'cancelled' ? 'Cancelled. Nothing was saved.' : result.kind === 'flagged' ? result.message : `The check could not be written: ${result.message} Nothing was saved.`, 'check-error'),
      el('div', { class: 'button-row' }, el('button', { id: 'check-try-again', text: 'Try again', onclick: () => start(id) }), el('button', { text: 'Close', onclick: close })));
  }

  // One page, every question numbered. Submit is enabled once each has an answer or "I don't know".
  function quiz() {
    phase = 'quiz';
    const { questions, responses } = current;
    const submit = el('button', { id: 'check-submit', class: 'primary', text: 'Submit answers', disabled: true, onclick: () => send() });
    const left = el('span', { class: 'edge-note', id: 'check-left' });
    const answered = q => { const r = responses[q.id]; return !!r && (r.dontKnow || (q.type === 'mcq' ? Number.isInteger(r.choice) : q.type === 'numeric' ? String(r.value ?? '').trim() !== '' : String(r.text ?? '').trim() !== '')); };
    const refresh = () => { const n = questions.filter(answered).length; submit.disabled = n < questions.length; left.textContent = `${n} of ${questions.length} answered`; };
    const items = questions.map((q, i) => {
      const r = responses[q.id] ??= {};
      const inputs = [];
      let fields;
      if (q.type === 'mcq') {
        fields = el('div', { class: 'check-choices', role: 'radiogroup', ariaLabel: `Question ${i + 1} choices` }, ...q.choices.map((c, k) => {
          const radio = el('input', { type: 'radio', name: `check-${q.id}`, id: `check-${q.id}-${k}`, value: String(k), checked: r.choice === k, onchange: () => { r.choice = k; refresh(); } });
          inputs.push(radio);
          return el('label', { class: 'check-choice', htmlFor: `check-${q.id}-${k}` }, radio, el('span', { class: 'check-letter', text: `${String.fromCharCode(65 + k)}.` }), renderMarkdown(el, c));
        }));
      } else if (q.type === 'numeric') {
        const value = el('input', { type: 'text', inputMode: 'decimal', id: `check-${q.id}-value`, class: 'check-number', value: r.value ?? '', placeholder: 'e.g. 3.2 or 1.5e-3', ariaLabel: `Question ${i + 1} value`, oninput: e => { r.value = e.target.value; refresh(); } });
        const unit = el('input', { type: 'text', id: `check-${q.id}-unit`, class: 'check-unit', value: r.unit ?? '', placeholder: q.unit || 'no unit', ariaLabel: `Question ${i + 1} unit`, oninput: e => { r.unit = e.target.value; } });
        inputs.push(value, unit);
        fields = el('div', { class: 'check-numeric' }, value, unit, say('edge-note', q.unit ? `Unit: leave blank for ${q.unit}, or type another compatible unit.` : 'A pure number (no unit).'));
      } else {
        const area = el('textarea', { id: `check-${q.id}-text`, rows: 3, maxLength: 4000, value: r.text ?? '', ariaLabel: `Question ${i + 1} answer`, oninput: e => { r.text = e.target.value; refresh(); } });
        inputs.push(area);
        fields = area;
      }
      const unsure = el('input', { type: 'checkbox', id: `check-${q.id}-dontknow`, checked: !!r.dontKnow, onchange: e => { r.dontKnow = e.target.checked; for (const x of inputs) x.disabled = r.dontKnow; refresh(); } });
      for (const x of inputs) x.disabled = !!r.dontKnow;
      return el('li', { class: 'check-question', id: `check-item-${q.id}` },
        el('div', { class: 'check-question-head' }, el('span', { class: 'check-number-label', text: `${i + 1}` }), el('span', { class: 'edge-note', text: `${TYPE_LABEL[q.type]}${q.focus !== 'concept' ? ` · ${q.focus}` : ''}` })),
        renderMarkdown(el, q.prompt), fields, el('label', { class: 'check-dontknow' }, unsure, document.createTextNode(" I don't know (counts as wrong)")));
    });
    body.replaceChildren(el('div', { class: 'check-quiz', id: 'check-quiz' },
      current.noLesson ? say('lesson-flag', NO_LESSON_NOTE, 'check-no-lesson') : null,
      current.handsOn ? say('lesson-note', HANDS_ON_NOTE, 'check-hands-on') : null,
      say('edge-note', 'Answer on your own, without notes. Numbers may use scientific notation (1.5e-3 or 1.5×10^-3).'),
      el('ol', { class: 'check-questions' }, ...items),
      el('div', { class: 'button-row check-actions' }, submit, left, el('button', { id: 'check-abandon', text: 'Abandon check', onclick: abandon }))));
    refresh();
    body.querySelector('input, textarea')?.focus();
  }

  async function send() {
    if (phase !== 'quiz' || !current) return;
    phase = 'grading';
    const graph = getGraph(), jobId = `G${Date.now()}-${++sequence}`, quizView = [...body.childNodes];
    const status = getStatus(), shorts = current.questions.filter(q => q.type === 'short').length;
    body.replaceChildren(el('div', { class: 'lesson-generating', id: 'check-grading' }, el('h3', { text: 'Grading…' }), SegmentedProgress({ label: 'Grading', scanning: true }),
      say('edge-note', `Multiple choice and numbers are graded here at once${shorts ? `; ${modelName(status?.settings.gradeModel)} grades the ${shorts} short answer${shorts === 1 ? '' : 's'} against their rubric (usually 5–20 s)` : ''}.`)));
    let result;
    try { result = await bridge.submit(jobId, lessonKey(graph), current.node.id, current.attemptId, current.responses); }
    catch (error) { result = { ok: false, message: clean(error.message) }; }
    if (!result.ok) { phase = 'quiz'; body.replaceChildren(...quizView); body.prepend(say('lesson-flag', result.message, 'check-submit-error')); return; }
    const node = current.node; current = null;
    await onChanged();
    results(node, result.result);
  }

  async function abandon() {
    if (!current || !await askDanger('Abandon this check? It is saved as abandoned, with no score.')) return;
    const { node, attemptId } = current; current = null; phase = null;
    try { await bridge.abandon(lessonKey(getGraph()), node.id, attemptId); } catch {}
    await onChanged(); close();
  }

  // The graded check: score, pass or not, and every question grouped by objective.
  function results(node, a) {
    show(node); phase = 'results';
    const state = getCheckState(node), excluded = a.excluded > 0;
    const scoreLine = excluded ? `${a.adjusted} / ${a.adjustedOutOf} after ${a.excluded} flagged question${a.excluded === 1 ? '' : 's'} (original score ${a.score} / ${a.outOf})` : `${a.score} / ${a.outOf}`;
    const out = [
      el('div', { class: 'check-score' }, el('span', { class: 'check-score-number', id: 'check-score', text: scoreLine }),
        el('span', { class: `lesson-badge ${a.passed ? 'lesson-reviewed' : 'lesson-flagged'}`, id: 'check-pass', text: a.passed ? `Pass (${pct(a.threshold)} needed)` : `Not yet a pass (${pct(a.threshold)} needed)` })),
      say('edge-note', `Taken ${new Date(a.submittedAt).toLocaleString()} · written by ${modelName(a.genModel)}${a.questions.some(q => q.type === 'short') ? `, short answers graded by ${modelName(a.gradeModel)}` : ''}.`),
      state ? say('edge-note', `Your checks for this skill: ${state}.`, 'check-state') : null,
      a.handsOn ? say('lesson-flag', HANDS_ON_NOTE, 'check-hands-on-result') : null,
      a.noLesson ? say('edge-note', NO_LESSON_NOTE) : null,
      say('edge-note', 'A check is evidence for your own judgment. It never marks proficiency: you do, on the card.')];
    const result = new Map(a.perQuestionResult.map(r => [r.id, r]));
    for (const group of byObjective(a.questions)) {
      const right = group.items.filter(({ q }) => result.get(q.id)?.correct && !a.flags[q.id]).length, counted = group.items.filter(({ q }) => !a.flags[q.id]).length;
      out.push(el('section', { class: 'check-objective' }, el('h3', { text: group.objective }), say('edge-note', `${right} of ${counted} correct`),
        el('ol', { class: 'check-results' }, ...group.items.map(({ q, number }) => resultItem(node, a, q, number, result.get(q.id))))));
    }
    out.push(el('div', { class: 'button-row' }, el('button', { id: 'check-history-open', text: 'All checks for this skill', onclick: () => history(node.id) }), el('button', { id: 'check-done', text: 'Close', onclick: close })));
    body.replaceChildren(el('div', { class: 'check-result', id: 'check-result' }, ...out));
  }
  function resultItem(node, a, q, number, r) {
    const flagged = a.flags[q.id];
    const li = el('li', { class: `check-result-item ${flagged ? 'flagged' : r.correct ? 'right' : 'wrong'}`, value: number, id: `check-result-${q.id}` },
      el('div', { class: 'check-question-head' }, el('span', { class: 'check-mark', text: flagged ? '⚑' : r.correct ? '✓' : '✗', ariaLabel: flagged ? 'Flagged' : r.correct ? 'Correct' : 'Wrong' }),
        el('span', { class: 'edge-note', text: `${number}. ${TYPE_LABEL[q.type]}${q.focus !== 'concept' ? ` · ${q.focus}` : ''}` })),
      renderMarkdown(el, q.prompt),
      el('div', { class: 'check-given' }, el('strong', { text: 'Your answer: ' }), q.type === 'mcq' ? renderMarkdown(el, answerText(q, a.responses[q.id])) : document.createTextNode(answerText(q, a.responses[q.id]))),
      r.note ? say('lesson-flag', r.note) : null,
      el('div', { class: 'check-key' }, el('strong', { text: 'Correct answer: ' }), renderMarkdown(el, keyText(q))),
      q.type === 'numeric' ? el('details', { class: 'check-explain' }, el('summary', { text: 'Worked solution' }), renderMarkdown(el, q.solution)) : el('div', { class: 'check-explain' }, renderMarkdown(el, q.explanation)),
      q.type === 'short' && r.feedback ? el('p', { class: 'check-feedback' }, el('strong', { text: `Grader (${r.pointsMatched} of ${q.rubric.points.length} key points; ${r.required} needed): ` }), document.createTextNode(r.feedback)) : null,
      q.type === 'short' ? el('details', { class: 'check-explain' }, el('summary', { text: 'Rubric' }), el('ul', {}, ...q.rubric.points.map(p => el('li', { text: p })))) : null);
    if (flagged) li.append(say('lesson-notes', `You flagged this key as wrong${flagged.note ? `: ${flagged.note}` : '.'} It is left out of the adjusted score.`));
    else {
      const note = el('textarea', { rows: 2, maxLength: 2000, placeholder: 'What is wrong with this answer key? (kept with the check)', ariaLabel: `What is wrong with question ${number}` });
      const form = el('div', { class: 'lesson-flag-form', hidden: true }, note, el('div', { class: 'button-row' },
        el('button', { text: 'Save flag', class: 'check-flag-save', onclick: async () => {
          try { const next = await bridge.flag(lessonKey(getGraph()), node.id, a.attemptId, q.id, note.value); await onChanged(); results(node, next); }
          catch (error) { form.append(say('lesson-flag', clean(error.message))); } } }),
        el('button', { text: 'Cancel', onclick: () => { form.hidden = true; } })));
      li.append(el('button', { class: 'link-button check-flag', id: `check-flag-${q.id}`, text: 'Flag: the answer key is wrong', title: 'Leaves this question out of the adjusted score. The original score is kept on record.', onclick: () => { form.hidden = false; note.focus(); } }), form);
    }
    return li;
  }

  // Every check taken for a skill, newest first. Works offline: past checks are stored locally.
  async function history(id) {
    const node = nodeById(id); if (!node || !bridge) return;
    show(node); phase = 'history';
    body.replaceChildren(say('edge-note', 'Opening your checks…'));
    let attempts = [];
    try { attempts = await bridge.get(lessonKey(getGraph()), id); } catch (error) { body.replaceChildren(say('lesson-flag', clean(error.message))); return; }
    if (openId !== id) return;
    const label = a => a.status === 'graded' ? `${a.excluded ? `${a.adjusted}/${a.adjustedOutOf} (adjusted)` : `${a.score}/${a.outOf}`} · ${a.passed ? 'pass' : 'not a pass'}`
      : a.status === 'abandoned' ? 'Abandoned · no score' : a.status === 'flagged' ? 'Not shown: the answer key could not be verified' : 'Open';
    const state = getCheckState(node);
    body.replaceChildren(el('div', { class: 'check-history', id: 'check-history' },
      state ? say('edge-note', `Status: ${state}.`) : null,
      attempts.length ? el('ul', { class: 'check-history-list' }, ...[...attempts].reverse().map(a => el('li', {},
        el('span', { class: 'check-history-date', text: new Date(a.submittedAt || a.createdAt).toLocaleString() }), el('span', { text: label(a) }),
        a.status === 'graded' ? el('button', { class: 'link-button', text: 'Open results', onclick: () => results(node, a) }) : null)))
        : say('edge-note', 'No checks taken yet.'),
      el('div', { class: 'button-row' }, el('button', { text: 'Close', onclick: close }))));
  }

  function close() { if (dialog.open) dialog.close(); }
  // Closing while a check is open saves it as abandoned; closing while one is being written cancels it.
  dialog.addEventListener('close', () => {
    if (job) bridge.cancel(job);
    if (phase === 'quiz' && current) { const { node, attemptId } = current; bridge.abandon(lessonKey(getGraph()), node.id, attemptId).catch(() => {}).then(() => onChanged()); }
    current = null; phase = null; openId = null;
  });
  return { start, history, results, close, isBusy: () => !!job || phase === 'quiz' || phase === 'grading' };
}
