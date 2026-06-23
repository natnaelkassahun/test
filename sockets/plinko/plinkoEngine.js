// sockets/utils/plinkoEngine.js

function stretchMultipliers(base, count) {
  if (count <= 0) return [];
  if (base.length === count) return base.map((v) => round1(v));
  if (count === 1) return [round1(base[Math.floor((base.length - 1) / 2)])];

  const out = new Array(count).fill(1.0);
  const n = base.length;
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const idx = t * (n - 1);
    const i0 = Math.max(0, Math.min(n - 1, Math.floor(idx)));
    const i1 = Math.max(0, Math.min(n - 1, Math.ceil(idx)));
    const frac = idx - i0;
    const v = base[i0] * (1 - frac) + base[i1] * frac;
    out[i] = round1(v);
  }
  return out;
}

function round1(x) {
  return Math.round(x * 10) / 10;
}

function binomialIndex(rows) {
  const n = Math.max(1, rows);
  let k = 0;
  for (let i = 0; i < n; i++) {
    if (Math.random() < 0.5) k++;
  }
  return k;
}

function chooseMultiplier(stretched, idx) {
  if (!stretched.length) return 1.0;
  const i = Math.max(0, Math.min(stretched.length - 1, idx));
  return Number(stretched[i] || 1.0);
}

module.exports = {
  stretchMultipliers,
  binomialIndex,
  chooseMultiplier,
};
