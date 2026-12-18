// Fixture symbol inference and colour assignment.

export const SYMBOLS = {
  par: 'PAR / Dimmer',
  wash: 'Wash',
  spot: 'Spot / Profile mover',
  beam: 'Beam',
  profile: 'Profile (ERS)',
  bar: 'Batten / Bar',
  strobe: 'Strobe',
  blinder: 'Blinder',
  panel: 'LED panel',
  effect: 'Effect (haze, fan…)',
};

const RULES = [
  ['effect', /haze|hazer|fog|smoke|fan\b|spark|co2|flame|bubble/],
  ['strobe', /strobe|atomic|jdc|sparkle/],
  ['blinder', /blinder|mole ?fay|audience|dwe|8 ?lite|4 ?lite|2 ?lite/],
  ['bar', /\bbar\b|batten|strip|pixel ?line|linear|cyc ?light|pixbar|sunstrip|x4 ?bar|stick/],
  ['panel', /panel|matrix|tile|led ?wall|video|sceptron/],
  ['profile', /source ?four|\bs4\b|leko|\bers\b|ellipsoidal|profile(?!.*(spot|mover|moving))|\betc\b.*(lustr|series ?2)/],
  ['beam', /\bbeam|sharpy|pointe(?!.*hybrid)|hybrid ?beam|mythos/],
  ['spot', /spot|bmfl|hybrid|axiom|mac ?viper|mac ?encore|tetra|esprite|forte|mega ?pointe|ghibli|scenius/],
  ['wash', /wash|aura|b-?eye|bee ?eye|quantum|rush ?par|led ?par|solar|zoom ?par|mac ?101|par ?zoom/],
  ['par', /dimmer|generic|par|fresnel|\bpc\b|conventional|tungsten|halogen|flood/],
];

export function inferSymbol(head) {
  if (!head) return 'par';
  // The fixture type decides; the head name (e.g. "Front wash" on a dimmer) is only a fallback.
  const clean = (s) => s.toLowerCase().replace(/_/g, ' ');
  for (const s of [clean(`${head.manufacturer || ''} ${head.type || ''} ${head.mode || ''}`), clean(head.name || '')]) {
    if (!s.trim()) continue;
    for (const [sym, re] of RULES) if (re.test(s)) return sym;
  }
  return 'par';
}

// A palette of distinct, readable hues for dark backgrounds.
const PALETTE = ['#4cc9f0', '#f72585', '#ffd166', '#06d6a0', '#f4a261', '#b388ff', '#90e0ef', '#ef476f', '#a7c957', '#ff9f1c', '#7bdff2', '#e0aaff', '#c5d86d', '#ff70a6', '#70d6ff', '#ffbf69'];

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export function typeKey(head) {
  if (!head) return 'Unknown';
  return [head.manufacturer, head.type].filter(Boolean).join(' ').replace(/_/g, ' ') || 'Unknown';
}

/** Stable colour for a fixture type: types sorted alphabetically take palette slots in order. */
export function buildTypeColours(heads) {
  const types = [...new Set(heads.map(typeKey))].sort();
  const map = new Map();
  types.forEach((t, i) => map.set(t, PALETTE[i % PALETTE.length]));
  return map;
}

export function universeColour(universe) {
  if (!universe) return '#777';
  return PALETTE[(universe - 1) % PALETTE.length];
}

export function stableColour(key) {
  return PALETTE[hash(String(key)) % PALETTE.length];
}
