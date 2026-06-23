"use strict";

const { WebSocketServer } = require("ws");
const crypto = require("crypto");
const moment = require("moment");

const Ticket = require("../../models/TicketModel");
const Shop = require("../../models/shopModel");
const Player = require("../../models/playerModel");
const PlayerReport = require("../../models/playerportModel");
const AdminModel = require("../../models/adminModel");

// optional JWT auth
let jwt = null;
try { jwt = require("jsonwebtoken"); } catch { jwt = null; }

// debug toggle
const DICE_DEBUG = String(process.env.DICE_DEBUG || "").toLowerCase();
const debugEnabled = DICE_DEBUG === "1" || DICE_DEBUG === "true" || DICE_DEBUG === "yes";
let _connSeq = 0;
function dlog(...a){ if(debugEnabled) console.log("[dice]", ...a); }
function dwarn(...a){ if(debugEnabled) console.warn("[dice]", ...a); }

function peerInfo(req){
  return {
    ip: req?.socket?.remoteAddress || req?.headers?.["x-forwarded-for"] || "unknown",
    ua: req?.headers?.["user-agent"] || "unknown"
  };
}

function normalizeTokenString(raw){
  if (raw == null) return null;
  let t = String(raw).trim();
  if (!t) return null;
  if (t.startsWith('"') && t.endsWith('"') && t.length > 2) t = t.slice(1,-1).trim();
  const m = t.match(/^Bearer\s+(.+)$/i);
  if (m && m[1]) t = m[1].trim();
  return t || null;
}

function readTokenFromReqMeta(req){
  try{
    const u = new URL(req.url, "http://localhost");
    const t = u.searchParams.get("token");
    if (t) return { token: t, source: "query.token" };
  }catch{}
  const auth = req?.headers?.authorization || req?.headers?.Authorization;
  if (typeof auth === "string"){
    const m = auth.match(/^Bearer\s+(.+)$/i);
    if (m && m[1]) return { token: m[1].trim(), source: "header.authorization" };
  }
  const proto = req?.headers?.["sec-websocket-protocol"];
  if (typeof proto === "string"){
    const parts = proto.split(",").map(s=>s.trim()).filter(Boolean);
    const idx = parts.findIndex(p => p.toLowerCase() === "token");
    if (idx >= 0 && parts[idx+1]) return { token: parts[idx+1], source: "sec-websocket-protocol.token" };
    if (parts.length === 1 && parts[0].split(".").length === 3) return { token: parts[0], source: "sec-websocket-protocol" };
  }
  return { token: null, source: "none" };
}

function getJwtSecret(){
  return process.env.JWT_SECRET || process.env.ACCESS_TOKEN_SECRET || process.env.SECRET_KEY || null;
}
function verifyAuthToken(token){
  if (!token) return null;
  if (!jwt) throw new Error("jsonwebtoken not installed");
  const secret = getJwtSecret();
  if (!secret) throw new Error("JWT secret missing on server");
  return jwt.verify(token, secret, { algorithms: ["HS256"] });
}

// read token from ws message
function readTokenFromMsg(msg){
  if (!msg || typeof msg !== "object") return null;
  const t = msg.token ?? msg.jwt ?? msg.accessToken ?? msg.authorization ?? msg.Authorization ?? null;
  return normalizeTokenString(t);
}

function normalizeAuthPayload(payload){
  if (!payload || typeof payload !== "object") return null;
  const agent = payload.agent || payload.username || null;
  const player = payload.player || payload.phone || null;
  const company = payload.company || null;
  if (!agent || !player) return null;
  return { agent: String(agent), player: String(player), company };
}

function requirePlayerAuth(ws, context=""){
  if (!ws?.auth?.agent || !ws?.auth?.player){
    dwarn(`unauthorized ${context}`.trim(), { connId: ws?._connId, hasAuth: Boolean(ws?.auth), auth: ws?.auth || null });
    safeSend(ws, { type: "error", message: "Unauthorized (missing/invalid token)" });
    return false;
  }
  return true;
}

const DICE_BETTING_SECONDS = Number(process.env.DICE_BETTING_SECONDS || 8);
const DICE_MIN_BET = Number(process.env.DICE_MIN_BET || 1);
const DICE_MAX_BET = Number(process.env.DICE_MAX_BET || 50000);
const DICE_DEFAULT_EDGE_PCT = Number(process.env.DICE_HOUSE_EDGE_PCT || 1.5);
const MAX_MESSAGE_BYTES = Number(process.env.DICE_MAX_MESSAGE_BYTES || 64 * 1024);
const WS_OPEN = 1;

// rate limiting
const DICE_RATE_WINDOW_MS = Number(process.env.DICE_RATE_WINDOW_MS || 1000);
const DICE_RATE_MAX = Number(process.env.DICE_RATE_MAX || 25);
function rateLimitOk(ws){
  const now = Date.now();
  if (!ws._rl) ws._rl = { ts: now, count: 0 };
  if (now - ws._rl.ts > DICE_RATE_WINDOW_MS) ws._rl = { ts: now, count: 0 };
  ws._rl.count += 1;
  return ws._rl.count <= DICE_RATE_MAX;
}

function safeSend(ws, obj){
  try { if (ws && ws.readyState === WS_OPEN) ws.send(JSON.stringify(obj)); } catch {}
}
function sha256Hex(s){ return crypto.createHash("sha256").update(String(s)).digest("hex"); }

function maskPlayerLabel(s){
  const v = String(s || "");
  if (v.length <= 4) return v;
  return `${v.slice(0,2)}***${v.slice(-2)}`;
}

function ticketToHistoryItem(t){
  const stake = Number(t?.stake || 0);
  const type = String(t?.type || "Placed");
  const persistedMult = Number(t?.data?.[0]?.payoutMultiplier);
  const cashoutMultiplier = Number.isFinite(persistedMult) ? persistedMult : 0;
  const payoutField = Number(t?.Payout || 0);
  const totalWin = Number(t?.TotalWin || 0);
  const payout = type === "Won" ? Math.max(0, totalWin || Math.max(0, payoutField - stake)) : 0;
  let time = null;
  try {
    const m = moment(t?.placedOn, "YYYY-MM-DD HH:mm:ss", true);
    if (m.isValid()) time = m.toISOString();
    else if (t?.createdAt) time = new Date(t.createdAt).toISOString();
  } catch {}
  return {
    playerLabel: maskPlayerLabel(t?.player),
    stake,
    payoutMultiplier: cashoutMultiplier || 0,
    payout,
    time
  };
}

// -------------------- UI-compatible bet catalog (matches dice_game_screen.dart) --------------------
const BET_CATALOG = (() => {
  const sumMult = (s) => {
    if (s === 2 || s === 12) return 30;
    if (s === 3 || s === 11) return 15;
    if (s === 4 || s === 10) return 10;
    if (s === 5 || s === 9) return 6;
    if (s === 6 || s === 8) return 5;
    if (s === 7) return 4;
    return 4;
  };

  const m = Object.create(null);

  // range
  m["range_low"] = { multiplier: 1, checkWin: (d1, d2) => { const s = d1 + d2; return s >= 2 && s <= 6; } };
  m["range_high"] = { multiplier: 1, checkWin: (d1, d2) => { const s = d1 + d2; return s >= 8 && s <= 12; } };

  // parity
  m["parity_odd"] = { multiplier: 1, checkWin: (d1, d2) => ((d1 + d2) % 2) === 1 };
  m["parity_even"] = { multiplier: 1, checkWin: (d1, d2) => ((d1 + d2) % 2) === 0 };

  // sums 2..12
  for (let s = 2; s <= 12; s++) {
    m[`sum_${s}`] = { multiplier: sumMult(s), checkWin: (d1, d2) => (d1 + d2) === s };
  }

  // doubles 1..6
  for (let v = 1; v <= 6; v++) {
    m[`double_${v}`] = { multiplier: 5, checkWin: (d1, d2) => d1 === v && d2 === v };
  }

  return m;
})();

function clampNumber(x, min, max) {
  const n = Number(x);
  if (!Number.isFinite(n)) return null;
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

function normalizeBetsMap(bets) {
  if (!bets || typeof bets !== "object") return null;
  const out = [];
  for (const [betId, amtRaw] of Object.entries(bets)) {
    if (!BET_CATALOG[betId]) continue;
    const amt = Math.floor(Number(amtRaw));
    if (!Number.isFinite(amt) || amt <= 0) continue;
    out.push([betId, amt]);
  }
  return out.length ? out : null;
}

// -------------------- provably fair: per-player commit/reveal --------------------
function newServerSeed() {
  return crypto.randomBytes(32).toString("hex");
}

function hmacBuf(serverSeed, msg) {
  return crypto.createHmac("sha256", serverSeed).update(String(msg)).digest();
}

// unbiased die 1..6 from bytes via rejection sampling
function dieFromBytes(nextByte) {
  while (true) {
    const b = nextByte();          // 0..255
    if (b < 252) return (b % 6) + 1; // 252 = 6 * 42
  }
}

function dicePairFromSeeds({ serverSeed, clientSeed, nonce, player }) {
  // include player in message to prevent cross-player replay with same nonce
  const msg = `${clientSeed}:${nonce}:${player}`;
  let buf = hmacBuf(serverSeed, msg);
  let i = 0;

  const nextByte = () => {
    if (i >= buf.length) { buf = crypto.createHash("sha256").update(buf).digest(); i = 0; }
    return buf[i++];
  };

  const d1 = dieFromBytes(nextByte);
  const d2 = dieFromBytes(nextByte);
  return [d1, d2];
}

// -------------------- rooms + per-player round state --------------------
const rooms = new Map();

function handleDisconnect(ws) {
  try {
    const agent = ws?.diceAgent || ws?.agent || ws?.auth?.agent || null;
    const player = ws?.player || ws?.auth?.player || null;
    if (!agent) return;

    const room = rooms.get(agent);
    if (!room) return;

    // remove socket from room client set
    room.clients.delete(ws);

    // if this socket is the current player socket, remove mapping
    if (player) {
      const cur = room.playerSockets.get(player);
      if (cur === ws) room.playerSockets.delete(player);

      // free per-player round state only if no active socket remains
      if (!room.playerSockets.has(player)) room.playerRounds.delete(player);
    }

    // cleanup room if empty
    if (room.clients.size === 0) rooms.delete(agent);
  } catch {}
}

function getOrCreateRoom(agent) {
  if (rooms.has(agent)) return rooms.get(agent);

  const room = {
    agent,
    shop: null,
    clients: new Set(),
    playerSockets: new Map(),

    // NEW: per-player next-round commitment (so UI can call roll anytime)
    playerRounds: new Map(), // player -> { nonce, clientSeed, serverSeed, serverHash }
  };

  rooms.set(agent, room);
  return room;
}

function ensurePlayerRound(room, player, clientSeed) {
  let st = room.playerRounds.get(player);
  if (!st) {
    const ss = newServerSeed();
    st = {
      nonce: 1,
      clientSeed: String(clientSeed || sha256Hex(`agent:${room.agent}`)),
      serverSeed: ss,
      serverHash: sha256Hex(ss),
    };
    room.playerRounds.set(player, st);
    return st;
  }

  // allow updating clientSeed (optional)
  if (clientSeed) st.clientSeed = String(clientSeed);
  return st;
}

function rotatePlayerRound(room, player) {
  const st = room.playerRounds.get(player);
  if (!st) return null;
  st.nonce += 1;
  st.serverSeed = newServerSeed();
  st.serverHash = sha256Hex(st.serverSeed);
  return st;
}

// -------------------- settings (keep existing helper, but used for clientSeed default) --------------------
async function getDiceSetting(agent, shopName){
  let shop = shopName || null;
  let edgePct = DICE_DEFAULT_EDGE_PCT;
  let clientSeed = sha256Hex(`agent:${agent}`);
  try {
    const shopDoc = shop ? await Shop.findOne({ agent, shopName: shop }).lean() : await Shop.findOne({ agent }).lean();
    if (shopDoc) {
      if (!shop && shopDoc.shopName) shop = shopDoc.shopName;
      const d = shopDoc.DiceSetting instanceof Map ? Object.fromEntries(shopDoc.DiceSetting) : (shopDoc.DiceSetting || null);
      if (d) {
        if (d.houseEdge != null) edgePct = Number(d.houseEdge);
        if (d.clientSeed) clientSeed = String(d.clientSeed);
      } else if (shopDoc.BingoSetting) {
        const b = shopDoc.BingoSetting instanceof Map ? Object.fromEntries(shopDoc.BingoSetting) : (shopDoc.BingoSetting || {});
        if (b.shopEdge != null) edgePct = Number(b.shopEdge);
      }
    }
  } catch (e) {}
  edgePct = Number.isFinite(edgePct) ? edgePct : DICE_DEFAULT_EDGE_PCT;
  return { shop, edge: Math.min(Math.max(edgePct,0),20)/100, clientSeed };
}

// -------------------- tickets + reports (single ticket per roll) --------------------
async function createTicketAndDebit({ company, agent, shopName, player, stake, betsObj, roundCommit }) {
  const date = moment().format("YYYY-MM-DD");
  const moneyKey = `money.0.${agent}`;

  const updatedPlayer = await Player.findOneAndUpdate(
    { agent, phone: player, [moneyKey]: { $gte: stake } },
    { $inc: { [moneyKey]: -stake } },
    { new: true }
  );
  if (!updatedPlayer) throw new Error("Not enough money or player not found");

  const balanceAfterDebit = Number(updatedPlayer?.money?.[0]?.[agent] || 0);
  const prevBalanceBeforeDebit = Math.max(0, balanceAfterDebit + Number(stake || 0));

  const ticketData = {
    company,
    agent,
    player,
    game: "Dice",
    type: "Placed",
    shopName,
    gameID: String(roundCommit?.nonce || 1),
    placedOn: `${date} ${moment().format("HH:mm:ss")}`,
    Date: date,
    stake,
    bet: stake,
    Payout: 0,
    TotalWin: 0,
    order: String(roundCommit?.nonce || 1),
    Win: [],
    data: [{
      bets: betsObj,                 // { betId: amount, ... }
      serverHash: roundCommit?.serverHash,
      clientSeed: roundCommit?.clientSeed,
      nonce: roundCommit?.nonce,
    }],
  };

  const saved = await new Ticket(ticketData).save();

  await Player.updateOne(
    { agent, phone: player },
    {
      $push: {
        transaction: {
          $each: [{
            company,
            agent,
            shop: shopName || "",
            cashier: null,
            money: stake,
            prevBalance: prevBalanceBeforeDebit,
            balance: balanceAfterDebit,
            date,
            time: moment().format("HH:mm:ss"),
            state: "ticket",
            game: "Dice",
            ticketId: saved._id,
          }],
          $slice: -30,
        },
      },
    }
  );

  await PlayerReport.findOneAndUpdate(
    { company, agent, player, Date: date },
    { $inc: { tickets: 1, Stake: stake, GGR: stake, NetBalance: stake }, $setOnInsert: { shop: shopName, Cashier: null, state: "Normal" } },
    { upsert: true }
  );

  return { ticketId: saved._id, playerDoc: updatedPlayer };
}

// -------------------- handlers --------------------
async function handleSubscribe(ws, data) {
  const { agent, shop, clientSeed } = data || {};
  if (!agent) return safeSend(ws, { type: "error", message: "Agent required" });

  // enforce token identity if authenticated
  if (ws?.auth?.agent && ws.auth.agent !== String(agent)) {
    return safeSend(ws, { type: "error", message: "Unauthorized (agent mismatch)" });
  }

  const room = getOrCreateRoom(agent);

  // load settings best-effort (for shop + default clientSeed)
  const setting = await getDiceSetting(agent, shop || room.shop);
  room.shop = setting.shop || room.shop;

  // bind socket
  ws.diceAgent = agent;
  ws.agent = agent;
  ws.player = ws.auth?.player || null;

  room.clients.add(ws);

  if (ws.player) {
    const prev = room.playerSockets.get(ws.player);
    if (prev && prev !== ws && prev.readyState === 1) {
      try { prev.close(4001, "Replaced by a new connection"); } catch {}
    }
    room.playerSockets.set(ws.player, ws);

    const st = ensurePlayerRound(room, ws.player, clientSeed || setting.clientSeed);

    return safeSend(ws, {
      type: "diceState",
      agent: room.agent,
      shop: room.shop,
      nonce: st.nonce,
      serverHash: st.serverHash,   // commit BEFORE roll
      clientSeed: st.clientSeed,
    });
  }

  // allow unauthenticated subscribe (demo UI), but no rolling
  return safeSend(ws, {
    type: "diceState",
    agent: room.agent,
    shop: room.shop,
    nonce: 0,
    serverHash: null,
    clientSeed: null,
  });
}

async function handleRoll(ws, data) {
  if (!requirePlayerAuth(ws, "diceRoll")) return;

  const agent = ws.auth.agent;
  const player = ws.auth.player;
  const company = ws.auth.company || (data ? data.company : null);

  // if client sends agent, ensure it matches token agent (frontend does send it)
  if (data?.agent && String(data.agent) !== String(agent)) {
    return safeSend(ws, { type: "error", message: "Unauthorized (agent mismatch)" });
  }

  const room = getOrCreateRoom(agent);
  room.clients.add(ws);

  // enforce single socket per player
  const existing = room.playerSockets.get(player);
  if (existing && existing !== ws && existing.readyState === 1) {
    return safeSend(ws, { type: "error", message: "This player is already connected for Dice" });
  }
  room.playerSockets.set(player, ws);

  // validate agent/shop exists
  const agentDoc = await AdminModel.findOne({ username: agent }).lean();
  if (!agentDoc) return safeSend(ws, { type: "error", message: "Agent not found" });
  if (!agentDoc?.OnlineShop) return safeSend(ws, { type: "error", message: "Virtual shop not created" });
  room.shop = agentDoc.OnlineShop;

  // bets map comes from UI at roll-time
  const betsArr = normalizeBetsMap(data?.bets);
  if (!betsArr) return safeSend(ws, { type: "error", message: "No valid bets" });

  // total stake is sum of all selected bet amounts (UI chips are 10/20/50/100)
  const totalStake = betsArr.reduce((a, [, amt]) => a + amt, 0);
  const stakeClamped = clampNumber(totalStake, DICE_MIN_BET, DICE_MAX_BET);
  if (stakeClamped == null || stakeClamped !== totalStake) {
    return safeSend(ws, { type: "error", message: "Invalid total stake" });
  }

  // ensure we have a committed round for this player, then roll using that seed
  const setting = await getDiceSetting(agent, room.shop);
  const st = ensurePlayerRound(room, player, data?.clientSeed || setting.clientSeed);

  // create ticket + debit player first (like Aviator)
  const betsObj = Object.fromEntries(betsArr);
  const created = await createTicketAndDebit({
    company,
    agent,
    shopName: room.shop,
    player,
    stake: totalStake,
    betsObj,
    roundCommit: st,
  });

  // roll 2 dice
  const [d1, d2] = dicePairFromSeeds({ serverSeed: st.serverSeed, clientSeed: st.clientSeed, nonce: st.nonce, player });
  const sum = d1 + d2;

  // settle winnings using UI’s exact rule:
  // winnings += betAmount * multiplier + betAmount  (=> payoutTotal = betAmount * (multiplier + 1))
  let payoutTotal = 0;
  const wonBetIds = [];
  for (const [betId, amt] of betsArr) {
    const opt = BET_CATALOG[betId];
    if (!opt) continue;
    if (opt.checkWin(d1, d2)) {
      payoutTotal += (amt * (opt.multiplier + 1));
      wonBetIds.push(betId);
    }
  }

  const profit = Math.max(0, payoutTotal - totalStake);

  // update ticket + credit player if win
  const now = new Date();
  if (payoutTotal > 0) {
    await Ticket.updateOne(
      { _id: created.ticketId, game: "Dice", type: "Placed" },
      {
        $set: {
          type: "Won",
          Payout: payoutTotal,
          TotalWin: profit,
          Win: wonBetIds,
          "data.0.d1": d1,
          "data.0.d2": d2,
          "data.0.sum": sum,
          "data.0.serverSeed": st.serverSeed, // reveal for verification
          updatedAt: now,
        },
      }
    );

    const moneyKey = `money.0.${agent}`;
    const playerBefore = await Player.findOne({ agent, phone: player }).lean();
    const currentBalance = Number(playerBefore?.money?.[0]?.[agent] || 0);
    const newBalance = currentBalance + payoutTotal;
    await Player.updateOne(
      { agent, phone: player },
      {
        $set: { [moneyKey]: newBalance },
        $push: {
          transaction: {
            $each: [{
              company,
              agent,
              shop: room.shop || "",
              cashier: null,
              money: payoutTotal,
              prevBalance: currentBalance,
              balance: newBalance,
              date: moment().format("YYYY-MM-DD"),
              time: moment().format("HH:mm:ss"),
              state: "win",
              game: "Dice",
              ticketId: created.ticketId,
            }],
            $slice: -30,
          },
        },
      }
    );

    await PlayerReport.findOneAndUpdate(
      { company, agent, player, Date: moment().format("YYYY-MM-DD") },
      { $inc: { UnclaimedAmount: payoutTotal, UnclaimedCount: 1, GGR: -payoutTotal }, $setOnInsert: { shop: room.shop || "", Cashier: null, state: "Normal" } },
      { upsert: true }
    );
  } else {
    await Ticket.updateOne(
      { _id: created.ticketId, game: "Dice", type: "Placed" },
      {
        $set: {
          type: "Lost",
          Payout: 0,
          TotalWin: 0,
          Win: [],
          "data.0.d1": d1,
          "data.0.d2": d2,
          "data.0.sum": sum,
          "data.0.serverSeed": st.serverSeed, // reveal for verification
          updatedAt: now,
        },
      }
    );
  }

  // load updated balance (authoritative) + normalize
  const pDoc = await Player.findOne({ agent, phone: player }).lean();
  const rawBal = pDoc?.money?.[0]?.[agent];
  const balance = Number.isFinite(Number(rawBal)) ? Number(rawBal) : 0;

  // prepare next round commitment immediately
  rotatePlayerRound(room, player);
  const next = room.playerRounds.get(player);

  return safeSend(ws, {
    type: "diceResult",
    agent,
    ticketId: String(created.ticketId),

    // roll outcome
    d1, d2, sum,

    // settlement
    stake: totalStake,
    payout: payoutTotal,   // total returned to player (stake + profit) on wins; 0 on loss
    profit,                // profit only (UI shows +win)
    balance,

    // provably-fair reveal + next commitment
    nonce: st.nonce,
    serverHash: st.serverHash,
    serverSeed: st.serverSeed,
    clientSeed: st.clientSeed,

    nextNonce: next?.nonce ?? null,
    nextServerHash: next?.serverHash ?? null,
  });
}

async function handleGetHistory(ws, data) {
  try {
    const { agent, player, limitAll, limitMy, limitTop, date } = data || {};
    if (!agent) return safeSend(ws, { type: "error", message: "Agent required" });

    const d = (typeof date === "string" && date) ? date : moment().format("YYYY-MM-DD");
    const allN = Math.max(1, Math.min(200, Number(limitAll || 50)));
    const myN = Math.max(1, Math.min(200, Number(limitMy || 50)));
    const topN = Math.max(1, Math.min(200, Number(limitTop || 20)));

    let myPlayer = null;
    if (player != null) {
      if (!requirePlayerAuth(ws)) return;
      if (ws.auth.agent !== agent || ws.auth.player !== player) return safeSend(ws, { type: "error", message: "Unauthorized (identity mismatch)" });
      myPlayer = ws.auth.player;
    }

    const baseQ = { agent, game: "Dice", Date: d };

    const [allRows, myRows, topRows] = await Promise.all([
      Ticket.find(baseQ).sort({ placedOn: -1, createdAt: -1 }).limit(allN).lean(),
      myPlayer ? Ticket.find({ ...baseQ, player: myPlayer }).sort({ placedOn: -1, createdAt: -1 }).limit(myN).lean() : Promise.resolve([]),
      Ticket.find({ ...baseQ, type: "Won" }).sort({ TotalWin: -1, Payout: -1, placedOn: -1 }).limit(topN).lean()
    ]);

    return safeSend(ws, {
      type: "diceHistory",
      agent,
      date: d,
      allBets: (allRows || []).map(ticketToHistoryItem),
      myBets: (myRows || []).map(ticketToHistoryItem),
      topBets: (topRows || []).map(ticketToHistoryItem)
    });
  } catch (e) {
    return safeSend(ws, { type: "error", message: "Failed to load dice history" });
  }
}

// -------------------- ws message routing --------------------
function createDiceNamespace() {
  const wssDice = new WebSocketServer({ noServer: true });

  const pingInterval = setInterval(() => {
    for (const room of rooms.values()) {
      for (const ws of room.clients.values()) {
        if (!ws || ws.readyState !== WS_OPEN) continue;
        if (ws.isAlive === false) {
          try { ws.terminate(); } catch {}
          room.clients.delete(ws);
          continue;
        }
        ws.isAlive = false;
        try { ws.ping(); } catch {}
      }
    }
  }, 30000);

  wssDice.on("close", () => clearInterval(pingInterval));

  wssDice.on("connection", (ws, req) => {
    ws._connId = ++_connSeq;
    ws.auth = null;
    try {
      const meta = readTokenFromReqMeta(req);
      const tok = normalizeTokenString(meta.token);
      dlog("connection", { connId: ws._connId, ...peerInfo(req), tokenSource: meta.source });

      const payload = tok ? verifyAuthToken(tok) : null;
      const normalized = payload ? normalizeAuthPayload(payload) : null;
      ws.auth = normalized;
      if (!tok) dwarn("no token provided on WS connect", { connId: ws._connId });
      else if (!normalized) dwarn("token verified but missing required claims (agent/player)", { connId: ws._connId, claims: payload || null });
      else dlog("ws authenticated", { connId: ws._connId, auth: ws.auth });
    } catch (e) {
      ws.auth = null;
      dwarn("ws auth failed on connect", { connId: ws._connId, err: e?.message || String(e) });
    }

    ws.isAlive = true;
    ws.on("pong", () => { ws.isAlive = true; });

    ws.on("message", async (raw) => {
      try {
        if (!rateLimitOk(ws)) { dwarn("rate limit", { connId: ws._connId }); try { ws.close(1013, "Rate limit"); } catch {} return; }
        const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw || ""), "utf8");
        if (buf.length > MAX_MESSAGE_BYTES) { dwarn("message too large", { connId: ws._connId, bytes: buf.length }); try { ws.close(1009, "Message too large"); } catch {} return; }
        let msg = JSON.parse(buf.toString("utf8"));
        if (typeof msg === "string") { try { msg = JSON.parse(msg); } catch {} }

        const msgToken = readTokenFromMsg(msg);
        if (msgToken) {
          try {
            const payload = verifyAuthToken(msgToken);
            const normalized = normalizeAuthPayload(payload);
            if (normalized) { ws.auth = normalized; dlog("ws authenticated from message", { connId: ws._connId }); }
            else dwarn("token verified but missing required claims (agent/player)", { connId: ws._connId });
          } catch (e) {
            dwarn("ws auth failed from message token", { connId: ws._connId, err: e?.message || String(e) });
          }
        }

        switch (msg.type) {
          case "diceSubscribe": return await handleSubscribe(ws, msg);

          // NEW: UI-fit roll (send all bets at once)
          case "diceRoll": return await handleRoll(ws, msg);

          // BACKCOMPAT: if old clients still call dicePlaceBet with {bets:{...}}, treat it as roll
          case "dicePlaceBet":
            if (msg && typeof msg.bets === "object") return await handleRoll(ws, msg);
            return safeSend(ws, { type: "error", message: "Use diceRoll with bets" });

          case "diceGetHistory": return await handleGetHistory(ws, msg);
          default:
            if (debugEnabled) dlog("ignored message", { connId: ws._connId, type: msg?.type });
            return;
        }
      } catch (e) {
        dwarn("invalid message format", { connId: ws._connId, err: e?.message || String(e) });
        safeSend(ws, { type: "error", message: "Invalid message format" });
      }
    });

    ws.on("close", (code, reason) => {
      dlog("connection closed", { connId: ws._connId, code, reason: reason?.toString?.() || "" });
      handleDisconnect(ws);
    });
  });

  return { wss: wssDice };
}

module.exports = { createDiceNamespace };
