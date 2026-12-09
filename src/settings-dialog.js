// File ▸ Settings…: Appearance (theme, atmosphere effects, reduced motion, glow), Proficiency Check
// (models, pass rule, question mix; kept by the main process) and Developer (the style guide).
// None of it touches a map, an answer or a lesson.
import { THEMES, GLOWS, readAppearance, saveAppearance, applyAppearance } from './theme/appearance.js';

// checks: { bridge, getStatus(), refresh() } for the Proficiency Check tab (desktop app only).
export function createSettingsDialog({ dialog, body, el, storage, root = document.documentElement, onStyleGuide = () => {}, onChange = () => {}, checks = null }) {
  let tab = 'appearance', checkNote = '';
  function set(change) {
    const next = { ...readAppearance(storage), ...change };
    saveAppearance(storage, next); applyAppearance(root, next); onChange(next); render();
  }
  function render() {
    const a = readAppearance(storage);
    const tabButton = (key, label) => { const b = el('button', { id: `settings-tab-${key}`, text: label, role: 'tab', onclick: () => { tab = key; render(); } }); b.setAttribute('aria-selected', String(tab === key)); return b; };
    // A choice of a few options as on-screen buttons (a radio group), not a native dropdown: its popup
    // list is drawn outside the page and did not take mouse clicks inside this dialog. Arrow keys move
    // between the options, as in any radio group.
    const select = (id, label, options, value, onchange) => {
      const group = el('div', { id, class: 'settings-choice', role: 'radiogroup', ariaLabel: label });
      options.forEach(([k, text], i) => {
        const b = el('button', { id: `${id}-${k}`, type: 'button', text, class: k === value ? 'chosen' : '', role: 'radio', tabIndex: k === value ? 0 : -1, onclick: () => { if (k !== value) onchange(k); } });
        b.setAttribute('aria-checked', String(k === value));
        b.addEventListener('keydown', e => {
          const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
          if (!step) return;
          e.preventDefault();
          const next = options[(i + step + options.length) % options.length][0];
          onchange(next); body.querySelector(`#${id}-${next}`)?.focus();
        });
        group.append(b);
      });
      return el('div', { class: 'row' }, el('span', { class: 'settings-label', text: label }), group);
    };
    const toggle = (id, label, checked, onchange, note) => el('label', { class: 'row', title: note || '' }, el('input', { id, type: 'checkbox', checked, onchange: e => onchange(e.target.checked) }), document.createTextNode(label));
    const appearance = el('section', { class: 'settings-section', id: 'settings-appearance', role: 'tabpanel' },
      select('settings-theme', 'Theme', THEMES, a.theme, theme => set({ theme })),
      toggle('settings-atmosphere', 'Atmosphere effects (faint scanlines; Cyberpunk HUD only)', a.atmosphere, atmosphere => set({ atmosphere })),
      toggle('settings-reduce-motion', 'Reduce motion', a.reduceMotion, reduceMotion => set({ reduceMotion }), 'Turns off panel reveals, scans and ring rotation. The system setting is followed too.'),
      select('settings-glow', 'Glow intensity', GLOWS, a.glow, glow => set({ glow })),
      toggle('settings-bloom', 'Bloom on bright 3D elements (quality; Cyberpunk HUD only)', a.bloom, bloom => set({ bloom }), 'Softly blooms the selection, the active milestone and frontier glow. Costs some speed on large maps.'),
      el('p', { class: 'edge-note', text: 'These change only how HelixSkill looks, never a map, an answer or a lesson. The component kit is shown in Developer ▸ Style guide.' }));
    const developer = el('section', { class: 'settings-section', id: 'settings-developer', role: 'tabpanel' },
      el('p', { text: 'The style guide shows every Cyberpunk HUD component in every state, with readouts taken from the open map.' }),
      el('button', { id: 'settings-styleguide', text: 'Open style guide', onclick: () => { dialog.close(); onStyleGuide(); } }));
    body.replaceChildren(el('div', { class: 'settings-tabs', role: 'tablist' }, tabButton('appearance', 'Appearance'), tabButton('checks', 'Proficiency Check'), tabButton('developer', 'Developer')),
      tab === 'appearance' ? appearance : tab === 'checks' ? checkPanel(select, toggle) : developer);
  }
  // Proficiency Check: models, the pass rule, the question mix and "Ask before generating".
  const MODEL_LABELS = { 'claude-haiku-5-5': 'Haiku 5.5', 'claude-sonnet-5-5': 'Sonnet 5.5', 'claude-opus-5-5': 'Opus 5.5' };
  async function applyChecks(next) {
    try { await checks.bridge.settings(next); await checks.refresh(); checkNote = 'Saved.'; }
    catch (error) { checkNote = String(error.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''); }
    render();
  }
  function checkPanel(select, toggle) {
    const s = checks?.getStatus?.();
    if (!s) return el('section', { class: 'settings-section', id: 'settings-checks', role: 'tabpanel' }, el('p', { class: 'edge-note', text: 'Proficiency Checks are set up in the desktop app.' }));
    const models = s.models.map(m => [m, MODEL_LABELS[m] || m]), set = s.settings;
    const num = (id, label, value, min, max, step, note) => el('label', { class: 'field', title: note }, document.createTextNode(label), el('input', { id, type: 'number', min, max, step, value: String(value) }));
    const mixRow = type => el('div', { class: 'check-mix-row' }, el('span', { class: 'settings-label', text: type }),
      ...['mcq', 'numeric', 'short'].map(k => el('label', { class: 'field' }, document.createTextNode(k === 'mcq' ? 'Multiple choice' : k === 'numeric' ? 'Numeric' : 'Short answer'),
        el('input', { id: `settings-mix-${type}-${k}`, type: 'number', min: 0, max: 10, step: 1, value: String(set.mix[type][k]) }))));
    const val = id => Number(body.querySelector(`#${id}`).value);
    return el('section', { class: 'settings-section', id: 'settings-checks', role: 'tabpanel' },
      select('settings-check-gen', 'Writes the questions', models, set.genModel, genModel => applyChecks({ genModel })),
      select('settings-check-grade', 'Re-solves keys and grades short answers', models, set.gradeModel, gradeModel => applyChecks({ gradeModel })),
      el('div', { class: 'check-rule-row' },
        num('settings-check-threshold', 'Pass threshold (%)', Math.round(s.rule.passThreshold * 100), 50, 100, 5, 'The share of questions a check needs right to count as a pass.'),
        num('settings-check-passes', 'Required passes', s.rule.requiredPasses, 1, 5, 1, 'How many passing checks make a skill ready to mark proficient.'),
        num('settings-check-days', 'Days between passes', s.rule.minDaysBetweenPasses, 0, 30, 1, 'Counted passes must be at least this many calendar days apart.')),
      el('div', { class: 'button-row' }, el('button', { id: 'settings-check-save-rule', text: 'Save pass rule', onclick: () => applyChecks({ passThreshold: val('settings-check-threshold') / 100, requiredPasses: val('settings-check-passes'), minDaysBetweenPasses: val('settings-check-days') }) })),
      toggle('settings-check-ask', 'Ask before generating a check', set.askBeforeGenerating, askBeforeGenerating => applyChecks({ askBeforeGenerating })),
      el('details', { class: 'check-mix', id: 'settings-check-mix' }, el('summary', { text: 'Question mix (advanced): 10 questions each' }),
        mixRow('QUANT'), mixRow('QUAL'),
        el('p', { class: 'edge-note', text: 'QUAL checks use numeric questions only where the topic has real quantities, and multiple choice otherwise. Hands-on skills always get at least 2 safety or procedure questions.' }),
        el('div', { class: 'button-row' }, el('button', { id: 'settings-check-save-mix', text: 'Save question mix', onclick: () => applyChecks({ mix: Object.fromEntries(['QUANT', 'QUAL'].map(t => [t, Object.fromEntries(['mcq', 'numeric', 'short'].map(k => [k, val(`settings-mix-${t}-${k}`)]))])) }) }))),
      el('p', { class: 'edge-note', text: `Checks count toward the same monthly AI budget as lessons (File ▸ Lessons shows the usage and sets the cap). Prices checked ${s.pricingChecked}. A check is evidence for your own judgment: passing never marks a skill; Mark proficient on the card does.` }),
      el('p', { class: 'edge-note', id: 'settings-check-message', role: 'status', text: checkNote }));
  }
  function open(at = 'appearance') { tab = at; render(); if (!dialog.open) dialog.showModal(); }
  return { open, render, close: () => dialog.open && dialog.close() };
}
