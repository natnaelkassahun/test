// bingoSettingUtils.js
const Shop = require("../../models/shopModel");

// Only these keys are allowed to leave this util (ignore all other DB fields)
const ALLOWED_KEYS = [
  "bingoSetting",
  "Result",
  "background",
  "bellEnabled",
  "cartelaPrice",
  "cartella",
  "cartellaMode",
  "cartellaPrice",
  "drawlength",
  "language",
  "numberOfCartela",
  "primaryPattern",
  "secondaryEnabled",
  "secondaryPattern",
  "shopEdge",
  "startBingo",
  "timeGap",
];

// Minimal defaults (values don’t matter; they just stabilize shape)
function defaultSettingShape() {
  return {
    bingoSetting: {},
    Result: [],
    background: null,
    bellEnabled: false,
    cartelaPrice: null,
    cartella: null,
    cartellaMode: null,
    cartellaPrice: null,
    drawlength: null,
    language: null,
    numberOfCartela: null,
    primaryPattern: null,
    secondaryEnabled: false,
    secondaryPattern: null,
    shopEdge: null,
    startBingo: false,
    timeGap: null,
  };
}

function toPlain(objOrMap) {
  if (!objOrMap) return {};
  return objOrMap instanceof Map ? Object.fromEntries(objOrMap) : objOrMap;
}

function pickAllowedKeys(src) {
  const out = defaultSettingShape();
  for (const k of ALLOWED_KEYS) {
    if (Object.prototype.hasOwnProperty.call(src, k)) out[k] = src[k];
  }
  return out;
}

async function getBingoSetting(agent, shop) {
  const shopDoc = await Shop.findOne({ agent, shopName: shop }).lean();
  if (!shopDoc) throw new Error("Shop not found");

  // NOTE: your project uses Shop.BingoSetting in other places; keep same source.
  const raw = toPlain(shopDoc.BingoSetting);

  // Some DBs store nested "bingoSetting" plus duplicated flat keys; merge them.
  // Flat keys win if present (so edits on top-level override nested).
  const nested = toPlain(raw.bingoSetting);
  const merged = { ...nested, ...raw };

  // Return ONLY allowed keys
  const picked = pickAllowedKeys(merged);

  // Keep bingoSetting object present (and also limited to allowed keys)
  // so frontend can safely read either "bingoSetting.primaryPattern" or "primaryPattern".
  picked.bingoSetting = pickAllowedKeys({ ...nested, ...picked });

  return picked;
}

module.exports = { getBingoSetting };
