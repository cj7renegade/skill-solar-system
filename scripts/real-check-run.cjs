// One real end-to-end Proficiency Check run (docs/proficiency-check-plan.md, Verification): a check on
// three skills of the helix map with the default models, through the same main-process code the app
// uses, with the key the app saved (decrypted by Electron safeStorage in this process; never printed
// or written). Everything it writes goes to a temporary folder: the checks, their usage, and copies of
// the three skills' lessons. The learner's own check store, lessons, proficiency and maps are only
// read, and their hashes are compared before and after. The scripted answers are mostly right, with
// a few deliberate misses, so every grading path runs. Records go to docs/samples/checks/.
//
//   npx electron scripts/real-check-run.cjs [skill ids…]
const { app, safeStorage, net } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

const root = path.resolve(__dirname, '..');
const realData = path.join(process.env.APPDATA, 'skill-solar-system');
app.setPath('userData', realData);
// Skill ids may be given after the script; the default is one MTH QUANT, one hands-on ELX and one AIL QUAL skill.
const ARGS = process.argv.slice(2).filter(a => /^[a-z0-9][\w:-]*$/i.test(a) && !a.endsWith('.cjs'));
const SKILLS = ARGS.length ? ARGS.map(id => [id, id]) : [['MTH QUANT', 'm-trig'], ['hands-on ELX', 'hx-elx-soldering-tht'], ['AIL QUAL', 'hx-ai-python-ml-env']];

// Hashes of every file under the given folders (missing folders hash as missing).
function snapshot(dirs) {
  const out = {};
  const walk = d => { if (!fs.existsSync(d)) { out[d] = 'missing'; return; } for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else out[p] = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); } };
  for (const d of dirs) walk(d);
  return out;
}

app.whenReady().then(async () => {
  try {
    const SDK = require('@anthropic-ai/sdk');
    const { createGuide } = require('../desktop/guide.cjs');
    const { createLessons } = require('../desktop/lessons.cjs');
    const { createChecks } = require('../desktop/checks.cjs');
    const { convert } = require('../desktop/check-math.cjs');
    const watched = [path.join(root, 'Maps'), path.join(realData, 'lessons'), path.join(realData, 'proficiency'), path.join(realData, 'checks')];
    const before = snapshot(watched);

    const guide = createGuide({ dir: path.join(realData, 'guide'), secure: safeStorage, SDK, online: () => net.isOnline(), createClient: apiKey => new SDK.default({ apiKey, maxRetries: 1, timeout: 180_000 }) });
    const status = await guide.load();
    console.log(`Guide connection: ${status.state} (key ${status.hasKey ? 'found' : 'missing'})`);
    if (status.state !== 'online') throw Error('The Guide is not online, so no check can be generated.');

    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'helixskill-real-checks-'));
    const lessons = createLessons({ dir: work, guide, SDK });
    const realLessons = createLessons({ dir: realData });
    const checks = createChecks({ dir: work, guide, SDK, lessons });
    const { buildLessonContext } = await import(pathToFileURL(path.join(root, 'src', 'lesson-context.js')));
    const { prerequisiteIndex } = await import(pathToFileURL(path.join(root, 'src', 'learner.js')));
    const { isHandsOn } = await import(pathToFileURL(path.join(root, 'src', 'checks.js')));
    const graph = JSON.parse(fs.readFileSync(path.join(root, 'Maps', 'Humanoid-Helix-Atlas.json'), 'utf8'));
    const index = prerequisiteIndex(graph), mapKey = graph.metadata.atlasFamily;
    const outDir = path.join(root, 'docs', 'samples', 'checks');
    fs.mkdirSync(outDir, { recursive: true });
    const summary = { runAt: new Date().toISOString(), settings: (await checks.status()).settings, pricingChecked: (await checks.status()).pricingChecked, skills: [] };

    for (const [label, id] of SKILLS) {
      const node = graph.nodes.find(n => n.id === id);
      const realLesson = await realLessons.get(mapKey, id);
      for (const record of [realLesson.ai, realLesson.archive]) if (record) await lessons.store.put(record);   // copies, in the temporary folder
      const handsOn = isHandsOn(node), context = buildLessonContext(graph, node, { index });
      console.log(`\n${label}: ${node.name} (${id}) · ${context.skill.type} · practice ${context.skill.practice} · hands-on ${handsOn} · lesson ${realLesson.ai ? 'AI' : realLesson.archive ? 'reviewed' : 'none'}`);
      const t0 = Date.now(), stages = [];
      const started = await checks.start(`real-${id}`, mapKey, id, context, { handsOn }, p => { if (stages.at(-1) !== p.stage) stages.push(p.stage); });
      const genSeconds = (Date.now() - t0) / 1000;
      const stored = () => checks.store.getAttempts(mapKey, id).then(list => list.at(-1));
      if (!started.ok) {
        const a = await stored();
        console.log(`  not shown: ${started.kind}: ${started.message}`);
        fs.writeFileSync(path.join(outDir, `${id}.json`), JSON.stringify({ label, skill: { id, name: node.name, type: context.skill.type, practice: context.skill.practice, handsOn }, generationSeconds: genSeconds, stages, outcome: started, attempt: a || null }, null, 2) + '\n');
        summary.skills.push({ label, id, name: node.name, outcome: started.kind, generationSeconds: genSeconds, stages });
        continue;
      }
      const attempt = await stored();
      // Scripted answers: the key, except the second mcq (a wrong choice), the last numeric (50 % off)
      // and the second short answer (too vague); the first numeric is given in a prefixed unit when one converts.
      const responses = {}, expected = {};
      const mcqs = attempt.questions.filter(q => q.type === 'mcq'), nums = attempt.questions.filter(q => q.type === 'numeric'), shorts = attempt.questions.filter(q => q.type === 'short');
      for (const q of mcqs) { const wrong = q === mcqs[1]; responses[q.id] = { choice: wrong ? (q.correctIndex + 1) % 4 : q.correctIndex }; expected[q.id] = !wrong; }
      for (const q of nums) {
        const wrong = q === nums.at(-1) && nums.length > 1;
        let value = wrong ? q.answer * 1.5 : q.answer, unit = '';
        if (q === nums[0] && q.unit && /^[A-Za-zΩ]+$/.test(q.unit)) { const c = convert(value, q.unit, `m${q.unit}`); if (c.ok && Math.abs(c.value / value - 1000) < 1e-6) { value = c.value; unit = `m${q.unit}`; } }
        responses[q.id] = { value: String(Number(value.toPrecision(6))), unit }; expected[q.id] = !wrong;
      }
      for (const q of shorts) { const vague = q === shorts[1]; responses[q.id] = { text: vague ? 'It depends on the situation and on what you are doing at the time.' : q.modelAnswer }; expected[q.id] = !vague; }
      const t1 = Date.now();
      const graded = await checks.submit(`grade-${id}`, mapKey, id, started.attemptId, responses);
      const gradeSeconds = (Date.now() - t1) / 1000;
      if (!graded.ok) throw Error(`Grading failed for ${id}: ${graded.message}`);
      const record = await stored();
      const disagreements = record.perQuestionResult.filter(r => r.correct !== expected[r.id]).map(r => ({ id: r.id, expected: expected[r.id], graded: r.correct, note: r.note || null, feedback: r.feedback || null }));
      const v = record.verification;
      console.log(`  generated in ${genSeconds.toFixed(1)} s (${stages.join(' → ')}); graded in ${gradeSeconds.toFixed(1)} s`);
      console.log(`  numeric keys: ${v.numeric} (${v.local} checked locally, ${v.model} by re-solve); key mismatches [${v.mismatches.join(', ')}]; failed first pass ${JSON.stringify(v.failed)}; local repairs ${JSON.stringify(v.localRepairs)}; repaired [${v.repaired.join(', ')}], replaced [${v.replaced.join(', ')}], dropped [${v.dropped.join(', ')}], kept ${v.kept}`);
      console.log(`  score ${graded.result.score}/${graded.result.outOf} · ${graded.result.passed ? 'pass' : 'not a pass'} · expected ${Object.values(expected).filter(Boolean).length}/${attempt.questions.length} · grader disagreed on ${disagreements.length}`);
      console.log(`  tokens: generation ${record.usageSteps.generation.in}/${record.usageSteps.generation.out}, key check ${record.usageSteps.keyCheck.in}/${record.usageSteps.keyCheck.out}, grading ${record.usageSteps.grading.in}/${record.usageSteps.grading.out} · cost $${record.cost.toFixed(4)} (${JSON.stringify(record.costSteps)})`);
      fs.writeFileSync(path.join(outDir, `${id}.json`), JSON.stringify({ label, skill: { id, name: node.name, course: node.courseCode, type: context.skill.type, practice: context.skill.practice, handsOn }, lessonUsed: realLesson.ai ? 'ai' : realLesson.archive ? 'reviewed' : null,
        generationSeconds: genSeconds, gradingSeconds: gradeSeconds, stages, expected, disagreements, attempt: record }, null, 2) + '\n');
      summary.skills.push({ label, id, name: node.name, type: context.skill.type, handsOn, lessonUsed: realLesson.ai ? 'ai' : realLesson.archive ? 'reviewed' : null, generationSeconds: genSeconds, gradingSeconds: gradeSeconds, stages,
        mix: Object.fromEntries(['mcq', 'numeric', 'short'].map(t => [t, record.questions.filter(q => q.type === t).length])), safetyOrProcedure: record.questions.filter(q => q.focus !== 'concept').length,
        verification: { numeric: v.numeric, local: v.local, model: v.model, mismatches: v.mismatches, failed: v.failed, localRepairs: v.localRepairs, repaired: v.repaired, replaced: v.replaced, dropped: v.dropped, kept: v.kept },
        score: `${graded.result.score}/${graded.result.outOf}`, passed: graded.result.passed, graderDisagreements: disagreements, tokens: record.usageSteps, cost: record.cost, costSteps: record.costSteps, byStepModel: record.byStepModel });
    }
    const after = snapshot(watched);
    const changed = Object.keys({ ...before, ...after }).filter(k => before[k] !== after[k]);
    summary.unchanged = { watched: watched.map(d => path.relative(root, d).startsWith('..') ? d.replace(process.env.APPDATA, '%APPDATA%') : path.relative(root, d)), files: Object.keys(before).length, changed };
    fs.writeFileSync(path.join(outDir, 'run-summary.json'), JSON.stringify(summary, null, 2) + '\n');
    console.log(`\nMaps, lessons, proficiency and the real check store: ${changed.length ? `CHANGED: ${changed.join(', ')}` : `unchanged (${Object.keys(before).length} files hashed before and after)`}`);
    console.log(`Records: docs/samples/checks/ · temporary store: ${work}`);
  } catch (error) { console.error(`Run failed: ${error.message}`); process.exitCode = 1; }
  finally { app.quit(); }
});
