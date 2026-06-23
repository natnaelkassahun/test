"use strict";

const { WebSocketServer } = require("ws");
const crypto = require("crypto");
const moment = require("moment");

const Ticket = require("../../models/TicketModel");
const Shop = require("../../models/shopModel");
const Player = require("../../models/playerModel");
const PlayerReport = require("../../models/playerportModel");
const AdminModel = require("../../models/adminModel");

// NEW: optional JWT auth (prevents player impersonation)
let jwt = null;
try { jwt = require("jsonwebtoken"); } catch { jwt = null; }

// NEW: debug logging (set AVIATOR_DEBUG=1)
const AVIATOR_DEBUG = String(process.env.AVIATOR_DEBUG || "").toLowerCase();
const aviatorDebugEnabled = AVIATOR_DEBUG === "1" || AVIATOR_DEBUG === "true" || AVIATOR_DEBUG === "yes";
let _connSeq = 0;

function dlog(...args) { if (aviatorDebugEnabled) console.log("[aviator]", ...args); }
function dwarn(...args) { if (aviatorDebugEnabled) console.warn("[aviator]", ...args); }
function derr(...args) { if (aviatorDebugEnabled) console.error("[aviator]", ...args); }

function peerInfo(req) {
  return {
    ip: req?.socket?.remoteAddress || req?.headers?.["x-forwarded-for"] || "unknown",
    ua: req?.headers?.["user-agent"] || "unknown",
  };
}

function safeTypeOfMsg(msg) {
  try { return msg?.type ? String(msg.type) : "(no type)"; } catch { return "(unreadable)"; }
}

// log-only fingerprint (never log raw token)
function tokenFingerprint(token) {
  const t = normalizeTokenString(token);
  if (!t) return "none";
  const h = crypto.createHash("sha256").update(t).digest("hex").slice(0, 10);
  return `len=${t.length} sha256=${h}`;
}

// NEW: read token + source for better logs
function readTokenFromReqMeta(req) {
  // 1) querystring
  try {
    const u = new URL(req.url, "http://localhost");
    const t = u.searchParams.get("token");
    if (t) return { token: t, source: "query.token" };
  } catch {}

  // 2) Authorization header
  const auth = req?.headers?.authorization || req?.headers?.Authorization;
  if (typeof auth === "string") {
    const m = auth.match(/^Bearer\s+(.+)$/i);
    if (m && m[1]) return { token: m[1].trim(), source: "header.authorization" };
  }

  // 3) Sec-WebSocket-Protocol
  const proto = req?.headers?.["sec-websocket-protocol"];
  if (typeof proto === "string") {
    const parts = proto.split(",").map(s => s.trim()).filter(Boolean);
    const idx = parts.findIndex(p => p.toLowerCase() === "token");
    if (idx >= 0 && parts[idx + 1]) return { token: parts[idx + 1], source: "sec-websocket-protocol.token" };
    if (parts.length === 1 && parts[0].split(".").length === 3) return { token: parts[0], source: "sec-websocket-protocol" };
  }

  return { token: null, source: "none" };
}

// keep old function for compatibility
function readTokenFromReq(req) {
  return readTokenFromReqMeta(req).token;
}

function getJwtSecret() {
  return (
    process.env.JWT_SECRET ||
    process.env.ACCESS_TOKEN_SECRET ||
    process.env.SECRET_KEY ||
    null
  );
}

function verifyAuthToken(token) {
  if (!token) return null;
  if (!jwt) throw new Error("jsonwebtoken not installed");
  const secret = getJwtSecret();
  if (!secret) throw new Error("JWT secret missing on server");
  return jwt.verify(token, secret, { algorithms: ["HS256"] });
}

// NEW: normalize token strings ("Bearer xxx", quoted tokens, etc.)
function normalizeTokenString(raw) {
  if (raw == null) return null;
  let t = String(raw).trim();
  if (!t) return null;
  if (t.startsWith('"') && t.endsWith('"') && t.length > 2) t = t.slice(1, -1).trim();
  const m = t.match(/^Bearer\s+(.+)$/i);
  if (m && m[1]) t = m[1].trim();
  return t || null;
}

// NEW: extract token from WS message payload (supports multiple key names)
function readTokenFromMsg(msg) {
  if (!msg || typeof msg !== "object") return null;
  const t =
    msg.token ??
    msg.jwt ??
    msg.accessToken ??
    msg.authorization ??
    msg.Authorization ??
    null;
  return normalizeTokenString(t);
}

function normalizeAuthPayload(payload) {
  if (!payload || typeof payload !== "object") return null;
  const agent = payload.agent || payload.username || null;
  const player = payload.player || payload.phone || null;
  const company = payload.company || null;
  // NEW: require both agent + player to be present
  if (!agent || !player) return null;
  return { agent: String(agent), player: String(player), company };
}

function requirePlayerAuth(ws, context = "") {
  if (!ws?.auth?.agent || !ws?.auth?.player) {
    dwarn(`unauthorized ${context}`.trim(), {
      connId: ws?._connId,
      hasAuth: Boolean(ws?.auth),
      auth: ws?.auth || null,
    });
    safeSend(ws, { type: "error", message: "Unauthorized (missing/invalid token)" });
    return false;
  }
  return true;
}

// -------------------- config --------------------
const AVIATOR_BETTING_SECONDS = Number(process.env.AVIATOR_BETTING_SECONDS || 8);
const AVIATOR_TICK_MS = Number(process.env.AVIATOR_TICK_MS || 100);
const AVIATOR_MIN_BET = Number(process.env.AVIATOR_MIN_BET || 1);
const AVIATOR_MAX_BET = Number(process.env.AVIATOR_MAX_BET || 50000);
const AVIATOR_DEFAULT_EDGE_PCT = Number(process.env.AVIATOR_HOUSE_EDGE_PCT || 3); // fallback
const MAX_MESSAGE_BYTES = Number(process.env.AVIATOR_MAX_MESSAGE_BYTES || 64 * 1024);

const getDate = () => moment().format("YYYY-MM-DD");
const getTime = () => moment().format("HH:mm:ss");

const WS_OPEN = 1;

// NEW: basic per-socket rate limit (messages / window)
const AVIATOR_RATE_WINDOW_MS = Number(process.env.AVIATOR_RATE_WINDOW_MS || 1000);
const AVIATOR_RATE_MAX = Number(process.env.AVIATOR_RATE_MAX || 25);

function rateLimitOk(ws) {
  const now = Date.now();
  if (!ws._rl) ws._rl = { ts: now, count: 0 };
  if (now - ws._rl.ts > AVIATOR_RATE_WINDOW_MS) ws._rl = { ts: now, count: 0 };
  ws._rl.count += 1;
  return ws._rl.count <= AVIATOR_RATE_MAX;
}

function safeSend(ws, obj) {
  try {
    if (ws && ws.readyState === WS_OPEN) ws.send(JSON.stringify(obj));
  } catch {}
}

function sha256Hex(s) {
  return crypto.createHash("sha256").update(String(s)).digest("hex");
}

// NEW: mask player label for public lists
function maskPlayerLabel(s) {
  const v = String(s || "");
  if (v.length <= 4) return v;
  return `${v.slice(0, 2)}***${v.slice(-2)}`;
}

// NEW: normalize ticket -> drawer item
function ticketToHistoryItem(t) {
  const stake = Number(t?.stake || 0);
  const type = String(t?.type || "Placed");
  const typeLower = type.toLowerCase();
  const status = (typeLower === "lost")
    ? "lost"
    : (typeLower === "won" ? "won" : "pending");

  // multiplier: prefer persisted data.0.cashoutMultiplier, else derive from Payout/stake for Won
  const persistedMult = Number(t?.data?.[0]?.cashoutMultiplier);
  let cashoutMultiplier = Number.isFinite(persistedMult) ? persistedMult : 0;

  const payoutField = Number(t?.Payout || 0);    // in this backend, Payout is "payout total" while cashing out
  const totalWin = Number(t?.TotalWin || 0);     // profit
  if (!cashoutMultiplier && type === "Won" && stake > 0 && payoutField > 0) {
    cashoutMultiplier = Math.max(1, Math.floor((payoutField / stake) * 100) / 100);
  }

  // drawer "payout" should behave like win/profit in UI (+payout)
  const payout = type === "Won" ? Math.max(0, totalWin || Math.max(0, payoutField - stake)) : 0;

  // time ISO (Flutter can parse)
  let time = null;
  try {
    const m = moment(t?.placedOn, "YYYY-MM-DD HH:mm:ss", true);
    if (m.isValid()) time = m.toISOString();
    else if (t?.createdAt) time = new Date(t.createdAt).toISOString();
  } catch {}

  return {
    playerLabel: maskPlayerLabel(t?.player),
    stake,
    cashoutMultiplier: cashoutMultiplier || 0,
    payout,
    status,
    time,
  };
}

function clampNumber(x, min, max) {
  const n = Number(x);
  if (!Number.isFinite(n)) return null;
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

/**
 * Provably-fair crash point (Aviator/Bustabit style):
 * - Publish sha256(serverSeed) before round
 * - Reveal serverSeed after crash
 * - crash = f(HMAC_SHA256(serverSeed, clientSeed:nonce))
 * - Apply house edge as a multiplier discount (stable behavior per agent)
 */
function crashPointFromSeeds({ serverSeed, clientSeed, nonce, edge }) {
  const msg = `${clientSeed}:${nonce}`;
  const h = crypto.createHmac("sha256", serverSeed).update(msg).digest("hex");

  // "instant bust" rule (common pattern)
  const mod = parseInt(h.slice(0, 8), 16) % 101;
  if (mod === 0) return 1.0;

  // 52-bit extraction
  const r = parseInt(h.slice(0, 13), 16); // 52 bits
  const e = 2 ** 52;

  // Bustabit-style base (>=1)
  let base = Math.floor((100 * e) / (e - r)) / 100;

  // Edge application (keep per-agent RTP stable)
  const ed = Math.min(Math.max(Number(edge || 0), 0), 0.2);
  base = base * (1 - ed);

  // clamp to 2 decimals, >=1
  return Math.max(1, Math.floor(base * 100) / 100);
}

function growthMultiplierSince(startMs) {
  const t = Math.max(0, Date.now() - startMs);
  // smooth monotonic growth; server is authority
  const m = Math.exp(t / 8000);
  return Math.max(1, Math.floor(m * 100) / 100);
}

// -------------------- agent rooms --------------------
const rooms = new Map(); // agent -> room

function getOrCreateRoom(agent) {
  if (rooms.has(agent)) return rooms.get(agent);

  const room = {
    agent,
    shop: null,

    clients: new Set(), // ws subscribed to agent lobby/game
    playerSockets: new Map(), // player -> ws (enforce one active socket per player per agent)

    status: "betting", // betting | flying | crashed
    countdown: AVIATOR_BETTING_SECONDS,

    roundId: 1,
    nonce: 1,

    clientSeed: sha256Hex(`agent:${agent}`),
    edge: AVIATOR_DEFAULT_EDGE_PCT / 100,

    serverSeed: null,
    serverHash: null,
    crashPoint: 1.0,

    startMs: 0,
    currentMultiplier: 1.0,

    bets: new Map(), // ticketId -> bet
    _countdownTimer: null,
    _tickTimer: null,
    _resetTimer: null,
    _settling: false,
  };

  rooms.set(agent, room);
  return room;
}

function broadcast(room, payload) {
  const json = JSON.stringify(payload);
  for (const ws of room.clients.values()) {
    if (ws && ws.readyState === WS_OPEN) ws.send(json);
  }
}

// NEW: live history item shape (include ticketId so client can upsert rows)
function liveHistoryItem({ ticketId, player, stake, cashoutMultiplier = 0, payout = 0, status = "pending", timeIso = null }) {
  return {
    ticketId: String(ticketId),
    playerLabel: maskPlayerLabel(player),
    stake: Number(stake || 0),
    cashoutMultiplier: Number(cashoutMultiplier || 0),
    payout: Number(payout || 0),
    status: status || "pending",
    time: timeIso,
  };
}

// NEW: broadcast live delta to everyone watching this agent
function broadcastHistoryDelta(room, payload) {
  broadcast(room, { type: "aviatorHistoryDelta", agent: room.agent, ...payload });
}

// NEW: send live delta only to that player (for "My Bets" tab without polling)
function sendHistoryDeltaToPlayer(room, player, payload) {
  const ws = room.playerSockets.get(player);
  safeSend(ws, { type: "aviatorHistoryDelta", agent: room.agent, ...payload });
}

// -------------------- settings --------------------
async function getAviatorSetting(agent, shopName) {
  // Best-effort: use Shop.AviatorSetting if present; else fall back to BingoSetting.shopEdge; else env default.
  let shop = shopName || null;
  let edgePct = AVIATOR_DEFAULT_EDGE_PCT;
  let clientSeed = sha256Hex(`agent:${agent}`);

  try {
    const shopDoc = shop
      ? await Shop.findOne({ agent, shopName: shop }).lean()
      : await Shop.findOne({ agent }).lean();

    if (shopDoc) {
      if (!shop && shopDoc.shopName) shop = shopDoc.shopName;

      const avi = shopDoc.AviatorSetting instanceof Map
        ? Object.fromEntries(shopDoc.AviatorSetting)
        : (shopDoc.AviatorSetting || null);

      if (avi) {
        if (avi.houseEdge != null) edgePct = Number(avi.houseEdge);
        if (avi.clientSeed) clientSeed = String(avi.clientSeed);
      } else if (shopDoc.BingoSetting) {
        const b = shopDoc.BingoSetting instanceof Map
          ? Object.fromEntries(shopDoc.BingoSetting)
          : (shopDoc.BingoSetting || {});
        if (b.shopEdge != null) edgePct = Number(b.shopEdge);
      }
    }
  } catch (e) {
    // ignore; fallback already set
  }

  edgePct = Number.isFinite(edgePct) ? edgePct : AVIATOR_DEFAULT_EDGE_PCT;
  return { shop, edge: Math.min(Math.max(edgePct, 0), 20) / 100, clientSeed };
}

// -------------------- round lifecycle --------------------
function stopTimers(room) {
  if (room._countdownTimer) clearInterval(room._countdownTimer);
  if (room._tickTimer) clearInterval(room._tickTimer);
  if (room._resetTimer) clearTimeout(room._resetTimer);
  room._countdownTimer = room._tickTimer = null;
  room._resetTimer = null;
}

function startNewRound(room) {
  stopTimers(room);

  room.status = "betting";
  room.countdown = AVIATOR_BETTING_SECONDS;

  room.startMs = 0;
  room.currentMultiplier = 1;

  room.serverSeed = crypto.randomBytes(32).toString("hex");
  room.serverHash = sha256Hex(room.serverSeed);
  room.crashPoint = crashPointFromSeeds({
    serverSeed: room.serverSeed,
    clientSeed: room.clientSeed,
    nonce: room.nonce,
    edge: room.edge,
  });

  broadcast(room, {
    type: "aviatorRound",
    agent: room.agent,
    shop: room.shop,
    status: room.status,
    roundId: room.roundId,
    nonce: room.nonce,
    countdown: room.countdown,
    serverHash: room.serverHash,
    clientSeed: room.clientSeed,
    houseEdgePct: Math.round(room.edge * 10000) / 100,
  });

  room._countdownTimer = setInterval(() => {
    room.countdown -= 1;

    broadcast(room, {
      type: "aviatorCountdown",
      agent: room.agent,
      roundId: room.roundId,
      status: room.status,
      countdown: room.countdown,
    });

    if (room.countdown <= 0) {
      clearInterval(room._countdownTimer);
      room._countdownTimer = null;
      startFlying(room);
    }
  }, 1000);
}

function startFlying(room) {
  room.status = "flying";
  room.startMs = Date.now();
  room.currentMultiplier = 1;

  broadcast(room, {
    type: "aviatorStart",
    agent: room.agent,
    roundId: room.roundId,
    status: room.status,
  });

  room._tickTimer = setInterval(() => {
    room.currentMultiplier = growthMultiplierSince(room.startMs);

    // auto-cashouts
    for (const bet of room.bets.values()) {
      if (bet.roundId !== room.roundId) continue;
      if (bet.cashedOut || bet.cashingOut) continue;
      if (typeof bet.autoCashoutAt === "number" && bet.autoCashoutAt >= 1.01) {
        if (room.currentMultiplier >= bet.autoCashoutAt) {
          bet.cashingOut = true;
          setImmediate(() => cashoutInternal(room, bet, bet.autoCashoutAt).catch(() => {}));
        }
      }
    }

    broadcast(room, {
      type: "aviatorTick",
      agent: room.agent,
      roundId: room.roundId,
      multiplier: room.currentMultiplier,
    });

    if (room.currentMultiplier >= room.crashPoint) crash(room);
  }, AVIATOR_TICK_MS);
}

async function crash(room) {
  if (room.status !== "flying") return;

  clearInterval(room._tickTimer);
  room._tickTimer = null;

  room.status = "crashed";

  broadcast(room, {
    type: "aviatorCrash",
    agent: room.agent,
    roundId: room.roundId,
    status: room.status,
    crashPoint: room.crashPoint,
    // reveal for verification:
    serverSeed: room.serverSeed,
    serverHash: room.serverHash,
    clientSeed: room.clientSeed,
    nonce: room.nonce,
  });

  // DB settle all still "Placed" (exclude "CashingOut"/"Won")
  if (!room._settling) {
    room._settling = true;
    try {
      const losers = [];
      for (const [ticketId, bet] of room.bets.entries()) {
        if (bet.roundId === room.roundId && !bet.cashedOut) losers.push(String(ticketId));
      }
      if (losers.length) {
        await Ticket.updateMany(
          { _id: { $in: losers }, game: "Aviator", type: "Placed" },
          { $set: { type: "Lost", Payout: 0, updatedAt: new Date() } }
        );

        // NEW: live batch update so drawer marks these as Lost immediately
        broadcast(room, {
          type: "aviatorHistoryBatchLost",
          agent: room.agent,
          roundId: room.roundId,
          ticketIds: losers,
        });
      }
    } catch (e) {
      console.error("aviator crash settle error:", e);
    } finally {
      room._settling = false;
    }
  }

  room._resetTimer = setTimeout(() => {
    // remove finished-round bets from memory
    for (const [ticketId, bet] of room.bets.entries()) {
      if (bet.roundId === room.roundId) room.bets.delete(ticketId);
    }

    room.roundId += 1;
    room.nonce += 1;
    startNewRound(room);
  }, 2000);
}

// -------------------- tickets + reports --------------------
async function createTicketAndDebit({ company, agent, shopName, player, stake, autoCashoutAt, room }) {
  const date = getDate();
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
    game: "Aviator",
    type: "Placed",
    shopName,
    gameID: String(room.roundId),
    placedOn: `${date} ${getTime()}`,
    Date: date,
    stake,
    bet: stake,
    Payout: 0,
    Unclaimed: 0,
    Revoked: 0,
    TotalWin: 0,
    order: String(room.roundId),
    Win: [],
    data: [{
      autoCashoutAt: autoCashoutAt ?? null,
      serverHash: room.serverHash,
      clientSeed: room.clientSeed,
      nonce: room.nonce,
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
            shop: room.shop || "",
            cashier: null,
            money: stake,
            prevBalance: prevBalanceBeforeDebit,
            balance: balanceAfterDebit,
            date: date,
            time: getTime(),
            state: "ticket",
            game: "Aviator",
            ticketId: saved._id,
          }],
          $slice: -30,
        },
      },
    }
  );

  await PlayerReport.findOneAndUpdate(
    { company, agent, player, Date: date },
    {
      $inc: { tickets: 1, Stake: stake, GGR: stake, NetBalance: stake },
      $setOnInsert: { shop: shopName, Cashier: null, state: "Normal" },
    },
    { upsert: true }
  );

  return { ticketId: saved._id, playerDoc: updatedPlayer };
}

async function cashoutInternal(room, bet, requestedAt) {
  try {
    if (room.status !== "flying") return;
    if (bet.cashedOut) return;

    const mult = Math.max(1, Math.min(room.currentMultiplier, Number(requestedAt || room.currentMultiplier)));
    if (mult >= room.crashPoint) return; // too late

    // Step 1: lock ticket in DB (prevents double cashout)
    const date = getDate();
    const stake = Number(bet.stake || 0);
    const payout = Math.floor(stake * mult * 100) / 100; // total returned to player (stake+profit)
    const profit = Math.max(0, Math.floor((payout - stake) * 100) / 100);

    const locked = await Ticket.findOneAndUpdate(
      { _id: bet.ticketId, game: "Aviator", type: "Placed" },
      {
        $set: {
          type: "CashingOut",
          Payout: payout,
          TotalWin: profit,
          "data.0.cashoutMultiplier": Math.floor(mult * 100) / 100, // NEW: persist for history drawer
          updatedAt: new Date(),
        },
      },
      { new: true }
    ).lean();

    if (!locked) {
      bet.cashingOut = false;
      return;
    }

    // Step 2: credit player
    const moneyKey = `money.0.${room.agent}`;
    const playerBefore = await Player.findOne({ agent: room.agent, phone: bet.player }).lean();
    const currentBalance = Number(playerBefore?.money?.[0]?.[room.agent] || 0);
    const newBalance = currentBalance + payout;
    await Player.updateOne(
      { agent: room.agent, phone: bet.player },
      {
        $set: { [moneyKey]: newBalance },
        $push: {
          transaction: {
            $each: [{
              company: room.company,
              agent: room.agent,
              shop: room.shop || "",
              cashier: null,
              money: payout,
              prevBalance: currentBalance,
              balance: newBalance,
              date: getDate(),
              time: getTime(),
              state: "win",
              game: "Aviator",
              ticketId: bet.ticketId,
            }],
            $slice: -30,
          },
        },
      }
    );

    // Step 3: finalize ticket
    await Ticket.updateOne(
      { _id: bet.ticketId, game: "Aviator", type: "CashingOut" },
      { $set: { type: "Won", Win: ["cashout"], updatedAt: new Date() } }
    );

    // Step 4: reports (operator net decreases by payout)
    await PlayerReport.findOneAndUpdate(
      { agent: room.agent, player: bet.player, Date: date },
      {
        $inc: { UnclaimedAmount: payout, UnclaimedCount: 1, GGR: -payout },
        $setOnInsert: { shop: room.shop || "", Cashier: null, state: "Normal" },
      },
      { upsert: true }
    );

   

    bet.cashedOut = true;
    bet.cashingOut = false;
    bet.cashoutAt = mult;

    const newBal = newBalance;

    safeSend(bet.ws, {
      type: "aviatorCashedOut",
      agent: room.agent,
      roundId: room.roundId,
      ticketId: bet.ticketId,
      multiplier: mult,
      payout,
      profit,
      balance: newBal,
    });

    broadcast(room, {
      type: "aviatorPlayerCashedOut",
      agent: room.agent,
      roundId: room.roundId,
      player: bet.player,
      multiplier: mult,
    });

    // NEW: live history update (cashout)
    const itemUpdate = liveHistoryItem({
      ticketId: bet.ticketId,
      player: bet.player,
      stake,
      cashoutMultiplier: Math.floor(mult * 100) / 100,
      payout: profit, // drawer shows profit (+)
      status: "won",
      timeIso: new Date().toISOString(),
    });

    broadcastHistoryDelta(room, { op: "update", roundId: room.roundId, item: itemUpdate });
    sendHistoryDeltaToPlayer(room, bet.player, { op: "update", roundId: room.roundId, item: itemUpdate });
  } catch (e) {
    bet.cashingOut = false;
    safeSend(bet.ws, { type: "error", message: "Cashout failed" });
  }
}

// -------------------- ws handlers --------------------
async function handleSubscribe(ws, data) {
  const { agent, player, shop } = data || {};
  if (!agent) return safeSend(ws, { type: "error", message: "Agent required" });

  const room = getOrCreateRoom(agent);

  // Load per-agent settings best-effort
  const setting = await getAviatorSetting(agent, shop || room.shop);
  room.shop = setting.shop || room.shop;
  room.clientSeed = setting.clientSeed || room.clientSeed;
  room.edge = setting.edge != null ? setting.edge : room.edge;

  ws.aviatorAgent = agent;
  ws.agent = agent;
  ws.player = player || null;
  if (player) {
    const prev = room.playerSockets.get(player);
    if (prev && prev !== ws && prev.readyState === 1) {
      try { prev.close(4001, "Replaced by a new connection"); } catch {}
    }
    room.playerSockets.set(player, ws);
  }

  room.clients.add(ws);

  // start loop if first time
  if (!room.serverHash || !room.serverSeed) startNewRound(room);

  safeSend(ws, {
    type: "aviatorState",
    agent: room.agent,
    shop: room.shop,
    status: room.status,
    roundId: room.roundId,
    nonce: room.nonce,
    countdown: room.countdown,
    serverHash: room.serverHash,
    clientSeed: room.clientSeed,
    houseEdgePct: Math.round(room.edge * 10000) / 100,
    multiplier: room.currentMultiplier,
  });
}

async function handlePlaceBet(ws, data) {
  // NEW: prevent impersonation — bind identity to token, do not trust message player/agent
  if (!requirePlayerAuth(ws)) return;
  const agent = ws.auth.agent;
  const player = ws.auth.player;
  const company = ws.auth.company || (data ? data.company : null);
  const { stake, autoCashoutAt } = data || {};

  const room = getOrCreateRoom(agent);
  ws.aviatorAgent = agent;
  ws.agent = agent;
  ws.player = player;

  // must be subscribed
  room.clients.add(ws);

  // one active socket per player
  const existing = room.playerSockets.get(player);
  if (existing && existing !== ws && existing.readyState === 1) {
    return safeSend(ws, { type: "error", message: "This player is already connected for Aviator" });
  }
  room.playerSockets.set(player, ws);

  if (room.status !== "betting" || room.countdown <= 0) {
    return safeSend(ws, { type: "error", message: "Betting closed for this round" });
  }

  const s = clampNumber(stake, AVIATOR_MIN_BET, AVIATOR_MAX_BET);
  if (s == null) return safeSend(ws, { type: "error", message: "Invalid stake" });

  const ac = autoCashoutAt == null ? null : Number(autoCashoutAt);
  if (ac != null && (!Number.isFinite(ac) || ac < 1.01 || ac > 1000)) {
    return safeSend(ws, { type: "error", message: "Invalid autoCashoutAt" });
  }

  // require agent + shop exists (same style as your Bingo)
  const agentDoc = await AdminModel.findOne({ username: agent }).lean();
  if (!agentDoc) return safeSend(ws, { type: "error", message: "Agent not found" });
  if (!agentDoc?.OnlineShop) return safeSend(ws, { type: "error", message: "Virtual shop not created" });
  room.shop = agentDoc.OnlineShop;

  // ALLOW up to 2 bets per player per round
  const playerBetsThisRound = Array.from(room.bets.values()).filter(
    b => b.roundId === room.roundId && b.player === player
  );
  if (playerBetsThisRound.length >= 2) {
    return safeSend(ws, { type: "error", message: "Maximum 2 bets per round allowed" });
  }

  const created = await createTicketAndDebit({
    company,
    agent,
    shopName: room.shop,
    player,
    stake: s,
    autoCashoutAt: ac,
    room,
  });

  const balance = created.playerDoc?.money?.[0]?.[agent] || 0;

  const bet = {
    ticketId: String(created.ticketId),
    ws,
    player,
    stake: s,
    autoCashoutAt: ac,
    roundId: room.roundId,
    cashedOut: false,
    cashingOut: false,
    cashoutAt: null,
  };

  room.bets.set(bet.ticketId, bet);

  // NEW: live history add (bet placed)
  const itemAdd = liveHistoryItem({
    ticketId: bet.ticketId,
    player,
    stake: s,
    cashoutMultiplier: 0,
    payout: 0,
    status: "pending",
    timeIso: new Date().toISOString(),
  });

  broadcastHistoryDelta(room, { op: "add", roundId: room.roundId, item: itemAdd });
  sendHistoryDeltaToPlayer(room, player, { op: "add", roundId: room.roundId, item: itemAdd });

  safeSend(ws, {
    type: "aviatorBetAccepted",
    agent,
    roundId: room.roundId,
    ticketId: bet.ticketId,
    stake: s,
    autoCashoutAt: ac,
    balance,
    serverHash: room.serverHash,
  });

  broadcast(room, {
    type: "aviatorBetsUpdate",
    agent,
    roundId: room.roundId,
    totalBets: Array.from(room.bets.values()).filter(x => x.roundId === room.roundId).length,
  });
}

async function handleCashout(ws, data) {
  // NEW: prevent impersonation
  if (!requirePlayerAuth(ws)) return;
  const agent = ws.auth.agent;
  const player = ws.auth.player;
  const { ticketId } = data || {};

  if (!ticketId) return safeSend(ws, { type: "error", message: "Missing ticketId" });

  const room = getOrCreateRoom(agent);
  if (room.status !== "flying") return safeSend(ws, { type: "error", message: "Round not in flight" });

  const bet = room.bets.get(String(ticketId));
  if (!bet || bet.player !== player) return safeSend(ws, { type: "error", message: "Bet not found" });
  if (bet.cashedOut) return safeSend(ws, { type: "error", message: "Already cashed out" });
  if (bet.cashingOut) return;

  bet.ws = ws; // attach latest socket
  bet.cashingOut = true;
  await cashoutInternal(room, bet, room.currentMultiplier);
}

// NEW: history API for Flutter drawer
async function handleGetHistory(ws, data) {
  try {
    const { agent, player, limitAll, limitMy, limitTop, date } = data || {};
    if (!agent) return safeSend(ws, { type: "error", message: "Agent required" });

    const d = (typeof date === "string" && date) ? date : getDate();
    const allN = clampNumber(limitAll ?? 50, 1, 200) ?? 50;
    const myN = clampNumber(limitMy ?? 50, 1, 200) ?? 50;
    const topN = clampNumber(limitTop ?? 20, 1, 200) ?? 20;

    // NEW: if client requests "my bets", require auth and force to authenticated player
    let myPlayer = null;
    if (player != null) {
      if (!requirePlayerAuth(ws)) return;
      if (ws.auth.agent !== agent || ws.auth.player !== player) {
        return safeSend(ws, { type: "error", message: "Unauthorized (identity mismatch)" });
      }
      myPlayer = ws.auth.player;
    }

    const baseQ = { agent, game: "Aviator", Date: d };
    const pendingQ = { ...baseQ, type: { $in: ["Placed", "Pending", "CashingOut"] } };
    const lostQ = { ...baseQ, type: "Lost" };

    const [allRows, myRows, pendingRows, lostRows, topRows] = await Promise.all([
      Ticket.find(baseQ).sort({ placedOn: -1, createdAt: -1 }).limit(allN).lean(),
      myPlayer ? Ticket.find({ ...baseQ, player: myPlayer }).sort({ placedOn: -1, createdAt: -1 }).limit(myN).lean() : Promise.resolve([]),
      Ticket.find(pendingQ).sort({ placedOn: -1, createdAt: -1 }).limit(allN).lean(),
      Ticket.find(lostQ).sort({ placedOn: -1, createdAt: -1 }).limit(allN).lean(),
      Ticket.find({ ...baseQ, type: "Won" }).sort({ TotalWin: -1, Payout: -1, placedOn: -1 }).limit(topN).lean(),
    ]);

    return safeSend(ws, {
      type: "aviatorHistory",
      agent,
      date: d,
      allBets: (allRows || []).map(ticketToHistoryItem),
      myBets: (myRows || []).map(ticketToHistoryItem),
      pendingBets: (pendingRows || []).map(ticketToHistoryItem),
      lostBets: (lostRows || []).map(ticketToHistoryItem),
      topBets: (topRows || []).map(ticketToHistoryItem),
    });
  } catch (e) {
    return safeSend(ws, { type: "error", message: "Failed to load aviator history" });
  }
}

function handleDisconnect(ws) {
  const agent = ws?.aviatorAgent;
  if (!agent) return;
  const room = rooms.get(agent);
  if (!room) return;

  room.clients.delete(ws);

  if (ws.player) {
    const cur = room.playerSockets.get(ws.player);
    if (cur === ws) room.playerSockets.delete(ws.player);
  }
}

// -------------------- namespace --------------------
function createAviatorNamespace() {
  const wssAviator = new WebSocketServer({ noServer: true });

  // heartbeat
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

  wssAviator.on("close", () => clearInterval(pingInterval));

  wssAviator.on("connection", (ws, req) => {
    ws._connId = ++_connSeq;

    ws.auth = null;
    try {
      const meta = readTokenFromReqMeta(req);
      const tok = normalizeTokenString(meta.token);
      dlog("connection", { connId: ws._connId, ...peerInfo(req), tokenSource: meta.source, token: tokenFingerprint(tok) });

      if (!process.env.JWT_SECRET) {
        dwarn("JWT_SECRET missing on server; all WS auth will fail", { connId: ws._connId });
      }

      const payload = tok ? verifyAuthToken(tok) : null;
      const normalized = normalizeAuthPayload(payload);
      ws.auth = normalized;

      if (!tok) dwarn("no token provided on WS connect", { connId: ws._connId, tokenSource: meta.source });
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
        if (!rateLimitOk(ws)) {
          dwarn("rate limit", { connId: ws._connId });
          try { ws.close(1013, "Rate limit"); } catch {}
          return;
        }

        const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw || ""), "utf8");
        if (buf.length > MAX_MESSAGE_BYTES) {
          dwarn("message too large", { connId: ws._connId, bytes: buf.length });
          try { ws.close(1009, "Message too large"); } catch {}
          return;
        }

        let msg = JSON.parse(buf.toString("utf8"));
        if (typeof msg === "string") {
          try { msg = JSON.parse(msg); } catch { /* ignore */ }
        }

        // NEW: (re)auth from message token with logs
        const msgToken = readTokenFromMsg(msg);
        if (msgToken) {
          try {
            const payload = verifyAuthToken(msgToken);
            const normalized = normalizeAuthPayload(payload);
            if (normalized) {
              ws.auth = normalized;
              dlog("ws authenticated from message", { connId: ws._connId, msgType: safeTypeOfMsg(msg), token: tokenFingerprint(msgToken), auth: ws.auth });
            } else {
              dwarn("token verified but missing required claims (agent/player)", { connId: ws._connId, msgType: safeTypeOfMsg(msg), claims: payload || null });
            }
          } catch (e) {
            dwarn("ws auth failed from message token", { connId: ws._connId, msgType: safeTypeOfMsg(msg), token: tokenFingerprint(msgToken), err: e?.message || String(e) });
          }
        } else if (aviatorDebugEnabled && !ws.auth && String(msg?.type || "").startsWith("aviator")) {
          dwarn("aviator message without token and without ws.auth", { connId: ws._connId, msgType: safeTypeOfMsg(msg) });
        }

        switch (msg.type) {
          case "aviatorSubscribe": return await handleSubscribe(ws, msg);
          case "aviatorPlaceBet": return await handlePlaceBet(ws, msg);
          case "aviatorCashout": return await handleCashout(ws, msg);
          case "aviatorGetHistory": return await handleGetHistory(ws, msg);
          default:
            if (aviatorDebugEnabled) dlog("ignored message", { connId: ws._connId, msgType: safeTypeOfMsg(msg) });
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

  return { wss: wssAviator };
}

module.exports = { createAviatorNamespace };
