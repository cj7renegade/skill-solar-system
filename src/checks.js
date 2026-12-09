// The page's side of Proficiency Checks: which skills are hands-on, what a check status says on the
// card, and the per-map index of statuses kept by the main process. Pure helpers plus a small cache;
// nothing here reads a key or writes proficiency.
import { practiceOf } from './lesson-context.js';
import { lessonKey } from './lessons.js';

// Hands-on: practised hands-on, or about batteries, mains, soldering, welding, cutting, machining or
// power tools. These checks cover knowledge only, and Mark proficient also needs the demonstration
// checklist. Electrical theory on paper (Ohm's law, circuit analysis) is not hands-on by itself.
export const HANDS_ON_TOPICS = /\b(batter(y|ies)|lithium|li-?ion|li-?po|lipo|mains|high[- ]voltage|solder\w*|weld\w*|braz\w*|torch|grind\w*|lathe|mill(ing)?|drill\w*|saw|power tools?|machin(e|ing|ist)|cnc|press brake|crimp\w*|wiring harness|motor drivers?|inverters?|hoist\w*|lifting)\b/i;
export const isHandsOn = node => practiceOf(node) === 'hands-on' || HANDS_ON_TOPICS.test(`${node.name} ${node.description || ''}`);
// Milestones and checkpoints have a demonstration checklist instead of a check.
export const checkable = node => node.nodeKind !== 'milestone' && node.nodeKind !== 'checkpoint';

const day = iso => iso ? new Date(iso).toLocaleDateString('en-CA') : '';
// The demonstration checklist a hands-on skill starts with: the evidence its AI lesson asks for,
// else the reviewed lesson's demonstration, else one plain item. The learner ticks them; nothing else does.
export function demonstrationItems(node, lessons) {
  const evidence = lessons?.ai?.content?.demonstration?.evidence;
  if (Array.isArray(evidence) && evidence.length) return evidence.slice(0, 12).map((text, i) => ({ id: `d${i + 1}`, text: String(text), done: false }));
  const card = lessons?.archive?.content?.lessonCard?.demonstration;
  if (typeof card === 'string' && card.trim()) return [{ id: 'd1', text: card.trim().slice(0, 300), done: false }];
  return [{ id: 'd1', text: `Demonstrated ${node.name} for real, safely, and recorded the evidence (photo, measurement or log).`, done: false }];
}

// What the card's check badge says. status: from the main process (desktop/check-rules.cjs).
export function checkBadge(status) {
  const s = status || { status: 'none' };
  const score = s.lastScore ? `${s.lastScore.adjusted}/${s.lastScore.adjustedOutOf}` : '';
  switch (s.status) {
    case 'ready': return { kind: 'ready', label: 'Ready to mark proficient', title: `${s.counted} passing checks on different days. Mark proficient when you agree.` };
    case 'needs-demonstration': return { kind: 'demo', label: 'Checks passed · demonstration to do', title: 'The checks cover knowledge only. Complete the demonstration checklist to mark proficient.' };
    case 'passed-once': return { kind: 'passed', label: s.retakeAfter ? `Passed ${s.counted} of ${s.required} (retake after ${s.retakeAfter})` : `Passed ${s.counted} of ${s.required}`, title: `A pass needs another on a later day: ${s.required} passes at least a few days apart.` };
    case 'failed-last': return { kind: 'failed', label: `Last check: ${score}`, title: `Last taken ${day(s.lastAt)}. Not yet a pass.` };
    default: return { kind: 'none', label: 'Not checked', title: 'No Proficiency Check taken yet.' };
  }
}

// bridge: window.desktop.checks. The index of a map key: nodeId -> { plain, handsOn, demonstration }.
export function createCheckIndex(bridge) {
  let key = null, entries = {}, loading = null;
  // Resolves after a new key's statuses arrive; returns null when nothing new is loaded, so a caller
  // that re-renders on completion (render itself calls load) never loops.
  function load(graph, force = false) {
    const next = lessonKey(graph);
    if (!bridge || (next === key && !force)) return null;
    key = next;
    loading = bridge.list(key).then(list => { if (key === next) entries = list || {}; }, () => { entries = {}; });
    return loading;
  }
  // The status that applies to this node (hands-on or not) and its checklist.
  function state(graph, node) {
    const entry = lessonKey(graph) === key ? entries[node.id] : null, handsOn = isHandsOn(node);
    const status = entry ? (handsOn ? entry.handsOn : entry.plain) : { status: 'none', attempts: 0, graded: 0, counted: 0, required: 2, handsOn, demoDone: false, evidenceAttemptIds: [] };
    return { status, handsOn, demonstration: entry?.demonstration ?? null, attempts: entry ? status.attempts : 0 };
  }
  // Skills with questions missed in graded checks: the guided review can go through just these.
  const missedIds = graph => lessonKey(graph) === key ? graph.nodes.filter(n => entries[n.id]?.missed > 0).map(n => n.id) : [];
  const readyCount = (graph, nodes = graph.nodes) => nodes.filter(n => n.proficiency80 !== true && checkable(n) && state(graph, n).status.status === 'ready').length;
  return { load, state, readyCount, missedIds, invalidate: graph => load(graph, true), key: () => key };
}
