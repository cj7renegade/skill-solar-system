// The check store: Proficiency Check attempts kept outside map files, one JSON file per node under
// <root>/<map>/ (the same folder naming as the lesson store). A node's file holds every attempt
// (questions with their key, responses, results) and the node's demonstration checklist. Map files,
// lessons and proficiency are never touched. Writes are atomic and run one at a time per file.
const fs = require('node:fs/promises');
const path = require('node:path');
const { writeFileAtomic } = require('./save.cjs');
const { folderFor, sha } = require('./lesson-store.cjs');
const { getCheckStatus } = require('./check-rules.cjs');

const FORMAT = 'helixskill-checks';
const STATUSES = ['in-progress', 'graded', 'flagged', 'abandoned'];
const KEY = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$/;
const MAX_BYTES = 5_000_000;
const readable = text => text.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80);

function fileFor(root, mapKey, nodeId) {
  if (typeof nodeId !== 'string' || !KEY.test(nodeId)) throw Error('Invalid node id.');
  return path.join(folderFor(root, mapKey), `${readable(nodeId)}-${sha(nodeId).slice(0, 12)}.checks.json`);
}
const empty = (mapKey, nodeId) => ({ format: FORMAT, version: 1, mapKey, nodeId, attempts: [], demonstration: null });

const validAttempt = a => a && typeof a.attemptId === 'string' && /^[A-Za-z0-9_-]{6,80}$/.test(a.attemptId) && STATUSES.includes(a.status) && Array.isArray(a.questions);
function validFile(record, mapKey, nodeId) {
  return record?.format === FORMAT && record.version === 1 && record.mapKey === mapKey && record.nodeId === nodeId
    && Array.isArray(record.attempts) && record.attempts.every(a => validAttempt(a) && a.nodeId === nodeId)
    && (record.demonstration === null || (typeof record.demonstration === 'object' && Array.isArray(record.demonstration.items)));
}
// A complete checklist: at least one item and every item ticked.
const demoDone = demonstration => !!demonstration?.items?.length && demonstration.items.every(i => i.done);

function createCheckStore(root) {
  const queues = new Map();
  const serial = (file, job) => { const run = (queues.get(file) || Promise.resolve()).catch(() => {}).then(job); queues.set(file, run); return run; };

  async function readFile(mapKey, nodeId) {
    const file = fileFor(root, mapKey, nodeId);
    let text;
    try { text = await fs.readFile(file, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return empty(mapKey, nodeId); throw error; }
    const record = JSON.parse(text);
    if (!validFile(record, mapKey, nodeId)) throw Error(`The stored checks for ${nodeId} are not valid.`);
    return record;
  }
  async function write(file, record) {
    const text = JSON.stringify(record, null, 2) + '\n';
    if (Buffer.byteLength(text) > MAX_BYTES) throw Error('Check record too large.');
    await fs.mkdir(path.dirname(file), { recursive: true });
    await writeFileAtomic(file, text);
    return record;
  }
  // Read, change and write one node's file as a single step.
  function update(mapKey, nodeId, change) {
    const file = fileFor(root, mapKey, nodeId);
    return serial(file, async () => {
      const next = await change(await readFile(mapKey, nodeId));
      if (!validFile(next, mapKey, nodeId)) throw Error('Invalid check record.');
      return write(file, next);
    });
  }

  const getAttempts = async (mapKey, nodeId) => (await readFile(mapKey, nodeId)).attempts;
  const getAttempt = async (mapKey, nodeId, attemptId) => (await getAttempts(mapKey, nodeId)).find(a => a.attemptId === attemptId) || null;
  // Adds the attempt, or replaces the stored one with the same attemptId.
  function saveAttempt(mapKey, attempt) {
    if (!validAttempt(attempt)) throw Error('Invalid check attempt.');
    return update(mapKey, attempt.nodeId, record => {
      const others = record.attempts.filter(a => a.attemptId !== attempt.attemptId);
      return { ...record, attempts: [...others, attempt].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt))) };
    }).then(() => attempt);
  }
  const setDemonstration = (mapKey, nodeId, demonstration) => update(mapKey, nodeId, record => ({ ...record, demonstration }));
  const getDemonstration = async (mapKey, nodeId) => (await readFile(mapKey, nodeId)).demonstration;
  async function getCheckStatusFor(mapKey, nodeId, { handsOn = false, rule } = {}) {
    const record = await readFile(mapKey, nodeId);
    return getCheckStatus(record.attempts, { handsOn, demoDone: demoDone(record.demonstration), rule });
  }

  // Every node with checks in one map key: nodeId -> { attempts, demonstration }. The caller adds
  // what only the map knows (whether the skill is hands-on) to work out each status.
  async function list(mapKey) {
    const dir = folderFor(root, mapKey), out = {};
    let names = [];
    try { names = await fs.readdir(dir); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    for (const name of names) {
      if (!name.endsWith('.checks.json')) continue;
      let record;
      try { record = JSON.parse(await fs.readFile(path.join(dir, name), 'utf8')); } catch { continue; }
      if (!validFile(record, mapKey, record?.nodeId)) continue;
      out[record.nodeId] = { attempts: record.attempts, demonstration: record.demonstration };
    }
    return out;
  }
  // Every check file under the root (for export), as [relative path, text].
  async function files() {
    const out = [];
    let dirs = [];
    try { dirs = await fs.readdir(root, { withFileTypes: true }); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    for (const d of dirs) if (d.isDirectory()) for (const name of await fs.readdir(path.join(root, d.name))) if (name.endsWith('.checks.json')) out.push([`${d.name}/${name}`, await fs.readFile(path.join(root, d.name, name), 'utf8')]);
    return out;
  }
  // Import: adds attempts this computer does not have (by attemptId) and keeps every existing one;
  // a demonstration checklist is taken only where none exists. Returns what changed.
  async function merge(record) {
    if (!record || record.format !== FORMAT || !validFile(record, record.mapKey, record.nodeId)) return { invalid: true };
    let added = 0;
    await update(record.mapKey, record.nodeId, current => {
      const have = new Set(current.attempts.map(a => a.attemptId)), extra = record.attempts.filter(a => !have.has(a.attemptId));
      added = extra.length;
      return { ...current, attempts: [...current.attempts, ...extra].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt))), demonstration: current.demonstration ?? record.demonstration };
    });
    return { added };
  }

  return { root, readFile, getAttempts, getAttempt, saveAttempt, update, setDemonstration, getDemonstration, getCheckStatus: getCheckStatusFor, list, files, merge, fileFor: (mapKey, nodeId) => fileFor(root, mapKey, nodeId) };
}

module.exports = { createCheckStore, validFile, validAttempt, demoDone, fileFor, FORMAT, STATUSES };
