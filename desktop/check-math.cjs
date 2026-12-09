// Numbers, units and arithmetic for the Proficiency Check, all local: reading a learner's number,
// converting between compatible units, comparing within a tolerance, and evaluating the arithmetic
// expression that comes with each numeric question (a small parser, never eval).

// --- Numbers ------------------------------------------------------------------------------------
// Accepts "1234.5", "1,234.5", "−5", "1.2e-3", "1.2E3", "1.2×10^-3", "1.2 x 10^3", "1.2*10^3",
// "3/4" and "-1 1/2" is not accepted. Returns a finite number or null.
function parseNumber(input) {
  let t = String(input ?? '').trim().replace(/[−–—]/g, '-').replace(/\s+/g, ' ');
  if (!t) return null;
  t = t.replace(/^\+/, '');
  // Thousands separators: only well-formed groups of three.
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) t = t.replace(/,/g, '');
  const sci = /^(-?\d*\.?\d+)\s*(?:[×x*·⋅]\s*10\s*\^\s*\(?\s*([+-]?\d+)\s*\)?|[eE]([+-]?\d+))$/.exec(t);
  if (sci) { const v = Number(sci[1]) * 10 ** Number(sci[2] ?? sci[3]); return Number.isFinite(v) ? v : null; }
  const frac = /^(-?\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/.exec(t);
  if (frac) { const d = Number(frac[2]); return d ? Number(frac[1]) / d : null; }
  if (/^-?(\d+\.?\d*|\.\d+)$/.test(t)) return Number(t);
  return null;
}

// "12.5 kV" -> { value: 12.5, unit: 'kV' }; "3e-3 A" -> { value: 0.003, unit: 'A' }. The unit is
// whatever follows the number; null value when no number can be read.
function parseQuantity(input) {
  const t = String(input ?? '').trim().replace(/[−]/g, '-');
  const m = /^([+-]?[\d.,]+(?:\s*(?:[eE][+-]?\d+|[×x*·⋅]\s*10\s*\^\s*\(?\s*[+-]?\d+\s*\)?))?(?:\s*\/\s*\d+(?:\.\d+)?)?)\s*(.*)$/.exec(t);
  if (!m) return { value: null, unit: '' };
  return { value: parseNumber(m[1]), unit: m[2].trim() };
}

// --- Units --------------------------------------------------------------------------------------
// Dimensions: [m, kg, s, A, K, mol, cd]. Angles are dimensionless (rad = 1), like percent.
const D = (m = 0, kg = 0, s = 0, A = 0, K = 0, mol = 0, cd = 0) => [m, kg, s, A, K, mol, cd];
const NONE = D();
const BASE = {
  m: [1, D(1)], g: [1e-3, D(0, 1)], s: [1, D(0, 0, 1)], A: [1, D(0, 0, 0, 1)], K: [1, D(0, 0, 0, 0, 1)], mol: [1, D(0, 0, 0, 0, 0, 1)], cd: [1, D(0, 0, 0, 0, 0, 0, 1)],
  Hz: [1, D(0, 0, -1)], N: [1, D(1, 1, -2)], Pa: [1, D(-1, 1, -2)], J: [1, D(2, 1, -2)], W: [1, D(2, 1, -3)], C: [1, D(0, 0, 1, 1)],
  V: [1, D(2, 1, -3, -1)], 'Ω': [1, D(2, 1, -3, -2)], S: [1, D(-2, -1, 3, 2)], F: [1, D(-2, -1, 4, 2)], H: [1, D(2, 1, -2, -2)], T: [1, D(0, 1, -2, -1)], Wb: [1, D(2, 1, -2, -1)],
  L: [1e-3, D(3)], Wh: [3600, D(2, 1, -2)], Ah: [3600, D(0, 0, 1, 1)], eV: [1.602176634e-19, D(2, 1, -2)], bar: [1e5, D(-1, 1, -2)],
  min: [60, D(0, 0, 1)], h: [3600, D(0, 0, 1)], rad: [1, NONE], sr: [1, NONE], deg: [Math.PI / 180, NONE], rev: [2 * Math.PI, NONE], rpm: [2 * Math.PI / 60, D(0, 0, -1)],
  '%': [0.01, NONE], in: [0.0254, D(1)], ft: [0.3048, D(1)], yd: [0.9144, D(1)], mi: [1609.344, D(1)], lb: [0.45359237, D(0, 1)], lbf: [4.4482216152605, D(1, 1, -2)],
  psi: [6894.757293168, D(-1, 1, -2)], atm: [101325, D(-1, 1, -2)], t: [1000, D(0, 1)]
};
// Units that take SI prefixes (others, like min, h, in, ft, %, deg, are matched only as written).
const PREFIXABLE = new Set(['m', 'g', 's', 'A', 'K', 'mol', 'cd', 'Hz', 'N', 'Pa', 'J', 'W', 'C', 'V', 'Ω', 'S', 'F', 'H', 'T', 'Wb', 'L', 'Wh', 'Ah', 'eV', 'bar', 'rad']);
const PREFIX = { Y: 1e24, Z: 1e21, E: 1e18, P: 1e15, T: 1e12, G: 1e9, M: 1e6, k: 1e3, h: 1e2, da: 1e1, d: 1e-1, c: 1e-2, m: 1e-3, 'µ': 1e-6, 'μ': 1e-6, u: 1e-6, n: 1e-9, p: 1e-12, f: 1e-15, a: 1e-18 };
// Spelled-out names and common variants, matched case-insensitively.
const WORDS = { ohm: 'Ω', ohms: 'Ω', volt: 'V', volts: 'V', amp: 'A', amps: 'A', ampere: 'A', amperes: 'A', watt: 'W', watts: 'W', joule: 'J', joules: 'J', newton: 'N', newtons: 'N',
  hertz: 'Hz', meter: 'm', meters: 'm', metre: 'm', metres: 'm', second: 's', seconds: 's', sec: 's', secs: 's', hour: 'h', hours: 'h', hr: 'h', hrs: 'h', minute: 'min', minutes: 'min', mins: 'min',
  degree: 'deg', degrees: 'deg', '°': 'deg', radian: 'rad', radians: 'rad', percent: '%', pct: '%', gram: 'g', grams: 'g', kilogram: 'kg', kilograms: 'kg', liter: 'L', liters: 'L', litre: 'L', litres: 'L', l: 'L',
  farad: 'F', farads: 'F', henry: 'H', coulomb: 'C', coulombs: 'C', pascal: 'Pa', pascals: 'Pa', inch: 'in', inches: 'in', foot: 'ft', feet: 'ft', revolution: 'rev', revolutions: 'rev', revs: 'rev', kph: 'km/h', mph: 'mi/h' };

function symbol(token) {
  let t = token.replace(/^omega$/i, 'Ω');
  if (WORDS[t.toLowerCase()] !== undefined) t = WORDS[t.toLowerCase()];
  if (t.includes('/')) return unitOf(t);
  if (BASE[t]) return { factor: BASE[t][0], dims: BASE[t][1] };
  for (const [p, f] of Object.entries(PREFIX)) if (t.startsWith(p) && PREFIXABLE.has(t.slice(p.length))) { const b = BASE[t.slice(p.length)]; return { factor: f * b[0], dims: b[1] }; }
  // A spelled-out prefixed word: "kilovolts", "milliamps".
  const words = { kilo: 1e3, mega: 1e6, giga: 1e9, milli: 1e-3, micro: 1e-6, nano: 1e-9, pico: 1e-12, centi: 1e-2 };
  for (const [w, f] of Object.entries(words)) if (t.toLowerCase().startsWith(w) && t.length > w.length) { const rest = symbol(t.slice(w.length)); if (rest) return { factor: f * rest.factor, dims: rest.dims }; }
  return null;
}
// Parses a unit expression: "m/s^2", "N·m", "kg m^2", "m/s²", "V/A", "kW h", "%". Returns
// { factor, dims } in SI, or null when any part is unknown. An empty unit is dimensionless.
function unitOf(text) {
  let t = String(text ?? '').trim().replace(/²/g, '^2').replace(/³/g, '^3').replace(/⁻¹/g, '^-1').replace(/[·⋅×]/g, '*').replace(/\s*\^\s*/g, '^').replace(/°\s*/g, 'deg ').trim();
  if (!t) return { factor: 1, dims: NONE };
  if (/^(?:deg)?\s*[CF]$/i.test(t.replace(/\s/g, '')) && /deg|°/i.test(String(text))) return null; // °C/°F: handled as temperatures
  const parts = t.split('/');
  let factor = 1, dims = [...NONE];
  for (let i = 0; i < parts.length; i++) {
    const sign = i === 0 ? 1 : -1;
    for (const raw of parts[i].split(/[*\s]+/).filter(Boolean)) {
      const m = /^(.+?)(?:\^\(?([+-]?\d+)\)?)?$/.exec(raw);
      if (!m) return null;
      if (m[1] === '1') continue;
      const u = symbol(m[1]);
      if (!u) return null;
      const power = Number(m[2] ?? 1) * sign;
      factor *= u.factor ** power; dims = dims.map((d, k) => d + u.dims[k] * power);
    }
  }
  return { factor, dims };
}
const TEMPS = { k: [1, 0], degc: [1, 273.15], c: [1, 273.15], degf: [5 / 9, 459.67 * 5 / 9], f: [5 / 9, 459.67 * 5 / 9] };
const tempKey = text => String(text ?? '').toLowerCase().replace(/[°\s]|deg(?:rees?)?\s*/g, m => /deg/.test(m) ? 'deg' : '').replace(/^celsius$/, 'degc').replace(/^fahrenheit$/, 'degf').replace(/^kelvin$/, 'k');

// Converts a value from one unit to another. { ok: true, value } when the dimensions match;
// { ok: false, reason: 'unit' } when they do not; { ok: false, reason: 'unknown' } when a unit is
// not recognised. Temperatures convert absolutely between K, °C and °F.
function convert(value, from, to) {
  const f = String(from ?? '').trim(), t = String(to ?? '').trim();
  if (f === t) return { ok: true, value };
  const tf = TEMPS[tempKey(f)], tt = TEMPS[tempKey(t)];
  if (tf && tt && (/[°C]|deg|celsius|fahrenheit|kelvin/i.test(f + t))) { const kelvin = (value + tf[1] / tf[0]) * tf[0]; return { ok: true, value: kelvin / tt[0] - tt[1] / tt[0] }; }
  const a = unitOf(f), b = unitOf(t);
  if (!a || !b) return { ok: false, reason: 'unknown' };
  if (a.dims.some((d, i) => Math.abs(d - b.dims[i]) > 1e-9)) return { ok: false, reason: 'unit' };
  return { ok: true, value: value * a.factor / b.factor };
}

// Within tolerance: { mode: 'absolute', value } or { mode: 'relative', value } (value in percent).
function within(value, answer, tolerance) {
  if (!Number.isFinite(value) || !Number.isFinite(answer)) return false;
  const tol = tolerance?.mode === 'absolute' ? Math.abs(tolerance.value) : Math.abs(answer) * Math.abs(tolerance?.value ?? 1) / 100;
  return Math.abs(value - answer) <= Math.max(tol, 1e-12 * Math.max(1, Math.abs(answer)));
}

// --- Expressions --------------------------------------------------------------------------------
// Numbers, + - * / ^, parentheses, pi and e, and the functions below. Trig in radians, or the
// d-suffixed versions in degrees. Throws on anything else.
const FUNCS = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan,
  sind: x => Math.sin(x * Math.PI / 180), cosd: x => Math.cos(x * Math.PI / 180), tand: x => Math.tan(x * Math.PI / 180),
  asind: x => Math.asin(x) * 180 / Math.PI, acosd: x => Math.acos(x) * 180 / Math.PI, atand: x => Math.atan(x) * 180 / Math.PI,
  atan2: Math.atan2, atan2d: (y, x) => Math.atan2(y, x) * 180 / Math.PI, sqrt: Math.sqrt, cbrt: Math.cbrt, ln: Math.log, log10: Math.log10, log2: Math.log2, exp: Math.exp, abs: Math.abs,
  pow: Math.pow, min: Math.min, max: Math.max, hypot: Math.hypot
};
const CONSTS = { pi: Math.PI, e: Math.E };
function evaluate(source) {
  const text = String(source ?? '').replace(/[×·⋅]/g, '*').replace(/[−]/g, '-').replace(/π/g, 'pi');
  if (text.length > 400) throw Error('Expression too long.');
  const tokens = [];
  for (let i = 0; i < text.length;) {
    const c = text[i];
    if (/\s/.test(c)) { i++; continue; }
    const num = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(text.slice(i));
    if (num) { tokens.push({ t: 'num', v: Number(num[0]) }); i += num[0].length; continue; }
    const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(i));
    if (id) { tokens.push({ t: 'id', v: id[0] }); i += id[0].length; continue; }
    if ('+-*/^(),'.includes(c)) { tokens.push({ t: c }); i++; continue; }
    throw Error(`Unexpected "${c}".`);
  }
  let p = 0;
  const peek = () => tokens[p], take = t => { if (tokens[p]?.t !== t) throw Error(`Expected ${t}.`); return tokens[p++]; };
  function primary() {
    const tok = tokens[p++];
    if (!tok) throw Error('Unexpected end.');
    if (tok.t === 'num') return tok.v;
    if (tok.t === '(') { const v = sum(); take(')'); return v; }
    if (tok.t === '-') return -power();
    if (tok.t === '+') return power();
    if (tok.t === 'id') {
      const name = tok.v.toLowerCase();
      if (peek()?.t === '(') {
        if (!FUNCS[name]) throw Error(`Unknown function ${tok.v}.`);
        p++; const args = [];
        if (peek()?.t !== ')') { args.push(sum()); while (peek()?.t === ',') { p++; args.push(sum()); } }
        take(')'); return FUNCS[name](...args);
      }
      if (name in CONSTS) return CONSTS[name];
      throw Error(`Unknown name ${tok.v}.`);
    }
    throw Error('Unexpected token.');
  }
  // ^ binds tighter than unary minus on its left operand's base and is right-associative.
  function power() { const base = primary(); if (peek()?.t === '^') { p++; return base ** unary(); } return base; }
  function unary() { if (peek()?.t === '-') { p++; return -unary(); } if (peek()?.t === '+') { p++; return unary(); } return power(); }
  function product() { let v = unary(); while (peek()?.t === '*' || peek()?.t === '/') { const op = tokens[p++].t, r = unary(); v = op === '*' ? v * r : v / r; } return v; }
  function sum() { let v = product(); while (peek()?.t === '+' || peek()?.t === '-') { const op = tokens[p++].t, r = product(); v = op === '+' ? v + r : v - r; } return v; }
  const value = sum();
  if (p !== tokens.length) throw Error('Unexpected input after the expression.');
  if (!Number.isFinite(value)) throw Error('The expression has no finite value.');
  return value;
}
// evaluate(), or null when the expression cannot be read.
const tryEvaluate = source => { try { return evaluate(source); } catch { return null; } };

module.exports = { parseNumber, parseQuantity, unitOf, convert, within, evaluate, tryEvaluate };
