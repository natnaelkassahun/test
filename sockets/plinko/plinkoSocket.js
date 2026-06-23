"use strict";

const { WebSocketServer } = require("ws");
const crypto = require("crypto");
const moment = require("moment");

const Ticket = require("../../models/TicketModel");
const Shop = require("../../models/shopModel");
const Player = require("../../models/playerModel");
const PlayerReport = require("../../models/playerportModel");
const Cashierreport = require("../../models/cashierreportModel");
const AdminModel = require("../../models/adminModel");

// optional JWT auth (compatible with your existing stack)
let jwt = null;
try { jwt = require("jsonwebtoken"); } catch { jwt = null; }

const WS_OPEN = 1;

const PLINKO_REQUIRE_AUTH =
  process.env.PLINKO_REQUIRE_AUTH == null ? false : String(process.env.PLINKO_REQUIRE_AUTH) === "true";

const PLINKO_BETTING_SECONDS = Number(process.env.PLINKO_BETTING_SECONDS || 8);
const PLINKO_RESULT_DELAY_MS = Number(process.env.PLINKO_RESULT_DELAY_MS || 1200);

const PLINKO_MIN_BET = Number(process.env.PLINKO_MIN_BET || 1);
const PLINKO_MAX_BET = Number(process.env.PLINKO_MAX_BET || 50000);

const MAX_MESSAGE_BYTES = Number(process.env.PLINKO_MAX_MESSAGE_BYTES || 64 * 1024);
const PLINKO_RATE_WINDOW_MS = Number(process.env.PLINKO_RATE_WINDOW_MS || 1000);
const PLINKO_RATE_MAX = Number(process.env.PLINKO_RATE_MAX || 25);

const getDate = () => moment().format("YYYY-MM-DD");
const getTime = () => moment().format("HH:mm:ss");

function safeSend(ws, obj) {
  try {
    if (ws && ws.readyState === WS_OPEN) ws.send(JSON.stringify(obj));
  } catch {}
}

function rateLimitOk(ws) {
  const now = Date.now();
  if (!ws._rl) ws._rl = { ts: now, count: 0 };
  if (now - ws._rl.ts > PLINKO_RATE_WINDOW_MS) ws._rl = { ts: now, count: 0 };
  ws._rl.count += 1;
  return ws._rl.count <= PLINKO_RATE_MAX;
}

function normalizeTokenString(raw) {
  if (raw == null) return null;
  let t = String(raw).trim();
  if (!t) return null;
  if (t.startsWith('"') && t.endsWith('"') && t.length > 2) t = t.slice(1, -1).trim();
  const m = t.match(/^Bearer\s+(.+)$/i);
  if (m && m[1]) t = m[1].trim();
  return t || null;
}

function readTokenFromReq(req) {
  // 1) querystring
  try {
    const u = new URL(req.url, "http://localhost");
    const t = u.searchParams.get("token");
    if (t) return t;
  } catch {}

  // 2) Authorization: Bearer <token>
  const auth = req?.headers?.authorization || req?.headers?.Authorization;
  if (typeof auth === "string") {
    const m = auth.match(/^Bearer\s+(.+)$/i);
    if (m && m[1]) return m[1].trim();
  }

  // 3) Sec-WebSocket-Protocol
  const proto = req?.headers?.["sec-websocket-protocol"];
  if (typeof proto === "string") {
    const parts = proto.split(",").map(s => s.trim()).filter(Boolean);
    const idx = parts.findIndex(p => p.toLowerCase() === "token");
    if (idx >= 0 && parts[idx + 1]) return parts[idx + 1];
    if (parts.length === 1 && parts[0].split(".").length === 3) return parts[0];
  }

  return null;
}

function readTokenFromMsg(msg) {
  if (!msg || typeof msg !== "object") return null;
  const t = msg.token ?? msg.jwt ?? msg.accessToken ?? msg.authorization ?? msg.Authorization ?? null;
  return normalizeTokenString(t);
}

function getJwtSecret() {
  return process.env.JWT_SECRET || process.env.ACCESS_TOKEN_SECRET || process.env.SECRET_KEY || null;
}

function verifyAuthToken(token) {
  if (!token) return null;
  if (!jwt) throw new Error("jsonwebtoken not installed");
  const secret = getJwtSecret();
  if (!secret) throw new Error("JWT secret missing on server");
  return jwt.verify(token, secret, { algorithms: ["HS256"] });
}

function normalizeAuthPayload(payload) {
  if (!payload || typeof payload !== "object") return null;
  const agent = payload.agent || payload.username || null;
  const player = payload.player || payload.phone || null;
  const company = payload.company || null;
  if (!agent || !player) return null;
  return { agent: String(agent), player: String(player), company };
}

function requirePlayerAuth(ws) {
  if (!PLINKO_REQUIRE_AUTH) return true;
  if (ws?.auth?.agent && ws?.auth?.player) return true;
  safeSend(ws, { type: "error", message: "Unauthorized (missing/invalid token)" });
  return false;
}

function clampNumber(x, min, max) {
  const n = Number(x);
  if (!Number.isFinite(n)) return null;
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

// ---------------- multipliers ----------------
// Note: generic symmetric tables (not copied from any vendor). Length must be rows+1.
const MULTIPLIERS = {
  9: {
    LOW:    [0.7, 0.8, 0.9, 1.0, 1.2, 1.0, 0.9, 0.8, 0.7, 0.6],
    MEDIUM: [0.3, 0.5, 0.8, 1.0, 1.6, 1.0, 0.8, 0.5, 0.3, 0.2],
    HIGH:   [0.2, 0.3, 0.6, 1.0, 3.0, 1.0, 0.6, 0.3, 0.2, 0.1],
  },
  10: {
    LOW:    [0.7, 0.8, 0.9, 1.0, 1.15, 1.15, 1.0, 0.9, 0.8, 0.7, 0.6],
    MEDIUM: [0.25,0.4, 0.7, 1.0, 1.5, 1.8, 1.0, 0.7, 0.4, 0.25,0.2],
    HIGH:   [0.15,0.25,0.5, 1.0, 2.5, 4.0, 1.0, 0.5, 0.25,0.15,0.1],
  },
  11: {
    LOW:    [0.75,0.85,0.95,1.0, 1.1, 1.25,1.1, 1.0, 0.95,0.85,0.75,0.65],
    MEDIUM: [0.22,0.35,0.6, 0.9, 1.2, 2.2, 1.2, 0.9, 0.6, 0.35,0.22,0.18],
    HIGH:   [0.1, 0.2, 0.4, 0.8, 1.5, 6.0, 1.5, 0.8, 0.4, 0.2, 0.1, 0.08],
  },
  12: {
    LOW:    [0.8,0.9,1.0,1.05,1.1,1.2,1.2,1.1,1.05,1.0,0.9,0.8,0.7],
    MEDIUM: [0.2,0.32,0.55,0.8,1.1,1.7,2.6,1.1,0.8,0.55,0.32,0.2,0.16],
    HIGH:   [0.08,0.16,0.35,0.7,1.2,2.8,10.0,1.2,0.7,0.35,0.16,0.08,0.06],
  },
  13: {
    LOW:    [0.85,0.95,1.0,1.05,1.1,1.15,1.25,1.15,1.1,1.05,1.0,0.95,0.85,0.75],
    MEDIUM: [0.18,0.28,0.45,0.7,0.95,1.3,2.0,3.2,0.95,0.7,0.45,0.28,0.18,0.14],
    HIGH:   [0.06,0.14,0.3,0.55,0.9,1.7,4.0,15.0,0.9,0.55,0.3,0.14,0.06,0.05],
  },
};

function binomialWeights(n) {
  // weights[k] = C(n,k)
  const w = new Array(n + 1).fill(0);
  w[0] = 1;
  for (let i = 1; i <= n; i++) {
    for (let k = i; k >= 1; k--) w[k] = w[k] + w[k - 1];
  }
  return w;
}

const WEIGHTS_CACHE = new Map(); // rows -> weights array

function pickSlotIndexHmac({ rows, serverSeed, clientSeed, nonce, ticketId }) {
  const msg = `${clientSeed}:${nonce}:${ticketId}`;
  const h = crypto.createHmac("sha256", serverSeed).update(msg).digest();

  // 0..1 using 48 bits
  const r = (h.readUIntBE(0, 6)) / (2 ** 48);

  const weights = WEIGHTS_CACHE.get(rows) || (WEIGHTS_CACHE.set(rows, binomialWeights(rows)), WEIGHTS_CACHE.get(rows));
  const total = weights.reduce((a, b) => a + b, 0);

  let acc = 0;
  for (let k = 0; k < weights.length; k++) {
    acc += weights[k] / total;
    if (r <= acc) return k;
  }
  return weights.length - 1;
}

async function getPlinkoSetting(agent, shopName) {
  // best-effort: Shop.PlinkoSetting.houseEdgePercent/houseEdge, else BingoSetting.shopEdgePercent/shopEdge, else env 0
  let shop = shopName || null;
  let edgePct = Number(process.env.PLINKO_HOUSE_EDGE_PCT || 0);

  try {
    const shopDoc = shop
      ? await Shop.findOne({ agent, shopName: shop }).lean()
      : await Shop.findOne({ agent }).lean();

    if (shopDoc) {
      if (!shop && shopDoc.shopName) shop = shopDoc.shopName;

      const p = shopDoc.PlinkoSetting instanceof Map
        ? Object.fromEntries(shopDoc.PlinkoSetting)
        : (shopDoc.PlinkoSetting || null);

      if (p) {
        if (p.houseEdgePercent != null) edgePct = Number(p.houseEdgePercent);
        else if (p.houseEdge != null) edgePct = Number(p.houseEdge);
      } else if (shopDoc.BingoSetting) {
        const b = shopDoc.BingoSetting instanceof Map
          ? Object.fromEntries(shopDoc.BingoSetting)
          : (shopDoc.BingoSetting || {});
        if (b.shopEdgePercent != null) edgePct = Number(b.shopEdgePercent);
        else if (b.shopEdge != null) edgePct = Number(b.shopEdge);
      }
    }
  } catch {}

  edgePct = Number.isFinite(edgePct) ? edgePct : 0;
  return { shop, edge: Math.min(Math.max(edgePct, 0), 20) / 100 };
}

// ---------------- rooms ----------------
const rooms = new Map(); // agent -> room

function getOrCreateRoom(agent) {
  if (rooms.has(agent)) return rooms.get(agent);

  const room = {
    agent,
    shop: null,

    clients: new Set(),       // ws
    playerSockets: new Map(), // player -> ws

    status: "betting",        // betting | drawing
    countdown: PLINKO_BETTING_SECONDS,

    drawNumber: 1,
    nonce: 1,

    clientSeed: crypto.createHash("sha256").update(`agent:${agent}`).digest("hex"),
    edge: 0,

    serverSeed: null,
    serverHash: null,

    bets: new Map(),          // ticketId -> bet

    _countdownTimer: null,
    _settleTimer: null,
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

function stopTimers(room) {
  if (room._countdownTimer) clearInterval(room._countdownTimer);
  if (room._settleTimer) clearTimeout(room._settleTimer);
  room._countdownTimer = null;
  room._settleTimer = null;
}

function startNewRound(room) {
  stopTimers(room);

  room.status = "betting";
  room.countdown = PLINKO_BETTING_SECONDS;

  room.serverSeed = crypto.randomBytes(32).toString("hex");
  room.serverHash = crypto.createHash("sha256").update(room.serverSeed).digest("hex");

  broadcast(room, { type: "bettingOpen", open: true, draw: room.drawNumber });
  broadcast(room, { type: "countdown", seconds: room.countdown, draw: room.drawNumber });

  room._countdownTimer = setInterval(() => {
    room.countdown -= 1;
    broadcast(room, { type: "countdown", seconds: Math.max(0, room.countdown), draw: room.drawNumber });

    if (room.countdown <= 0) {
      clearInterval(room._countdownTimer);
      room._countdownTimer = null;

      room.status = "drawing";
      broadcast(room, { type: "bettingOpen", open: false, draw: room.drawNumber });
      broadcast(room, { type: "drawStart", draw: room.drawNumber });

      room._settleTimer = setTimeout(() => settleDraw(room).catch(() => {}), PLINKO_RESULT_DELAY_MS);
    }
  }, 1000);
}

async function createTicketAndDebit({ company, agent, shopName, player, stake, rows, risk, room }) {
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
    game: "Plinko",
    type: "Placed",
    shopName,
    gameID: String(room.drawNumber),
    placedOn: `${date} ${getTime()}`,
    Date: date,
    stake,
    bet: stake,
    Payout: 0,
    Unclaimed: 0,
    Revoked: 0,
    TotalWin: 0,
    order: String(room.drawNumber),
    Win: [],
    data: [{
      rows,
      risk,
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
            shop: shopName || "",
            cashier: null,
            money: stake,
            prevBalance: prevBalanceBeforeDebit,
            balance: balanceAfterDebit,
            date: date,
            time: getTime(),
            state: "ticket",
            game: "Plinko",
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

async function settleOneBet(room, bet) {
  const rows = bet.rows;
  const risk = bet.risk;
  const table = MULTIPLIERS?.[rows]?.[risk];
  if (!Array.isArray(table) || table.length !== rows + 1) throw new Error("Unsupported rows/risk");

  const slotIndex = pickSlotIndexHmac({
    rows,
    serverSeed: room.serverSeed,
    clientSeed: room.clientSeed,
    nonce: room.nonce,
    ticketId: bet.ticketId,
  });

  const baseMult = Number(table[slotIndex] || 0);
  const finalMult = Math.max(0, Math.floor(baseMult * (1 - Number(room.edge || 0)) * 100) / 100);

  const stake = Number(bet.stake || 0);
  const payout = Math.floor(stake * finalMult * 100) / 100; // total returned to player
  const profit = Math.max(0, Math.floor((payout - stake) * 100) / 100);

  // lock ticket (prevents double settle)
  const locked = await Ticket.findOneAndUpdate(
    { _id: bet.ticketId, game: "Plinko", type: "Placed" },
    {
      $set: {
        type: "Settling",
        Payout: payout,
        TotalWin: profit,
        "data.0.slotIndex": slotIndex,
        "data.0.baseMultiplier": baseMult,
        "data.0.finalMultiplier": finalMult,
        updatedAt: new Date(),
      },
    },
    { new: true }
  ).lean();

  if (!locked) return null;

  // credit player (payout may be 0..)
  let newBal = null;
  if (payout > 0) {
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
              game: "Plinko",
              ticketId: bet.ticketId,
            }],
            $slice: -30,
          },
        },
      }
    );
    newBal = newBalance;
  }

  // finalize ticket
  const finalType = profit > 0 ? "Won" : "Lost";
  await Ticket.updateOne(
    { _id: bet.ticketId, game: "Plinko", type: "Settling" },
    {
      $set: {
        type: finalType,
        Win: profit > 0 ? ["plinko"] : [],
        updatedAt: new Date(),
      },
    }
  );

  // reports (operator net decreases by payout)
  const date = getDate();
  if (payout > 0) {
    await PlayerReport.findOneAndUpdate(
      { agent: room.agent, player: bet.player, Date: date },
      {
        $inc: { PayoutAmount: payout, PayoutCount: 1, NetBalance: -payout },
        $setOnInsert: { shop: room.shop || "", Cashier: null, state: "Normal" },
      },
      { upsert: true }
    );

    await Cashierreport.findOneAndUpdate(
      { agent: room.agent, Date: date },
      { $inc: { PayoutAmount: payout, PayoutCount: 1, NetBalance: -payout } },
      { upsert: true }
    );
  }

  return {
    slotIndex,
    baseMultiplier: baseMult,
    multiplier: finalMult,
    payout,
    profit,
    balance: newBal,
  };
}

async function settleDraw(room) {
  // settle all bets for this drawNumber
  const bets = Array.from(room.bets.values()).filter(b => b.drawNumber === room.drawNumber);
  if (bets.length === 0) {
    // advance quickly if nobody bet
    room.drawNumber += 1;
    room.nonce += 1;
    return startNewRound(room);
  }

  // settle sequentially (keeps DB load predictable)
  for (const bet of bets) {
    try {
      const settled = await settleOneBet(room, bet);
      if (!settled) continue;

      safeSend(bet.ws, {
        type: "drawResult",
        draw: room.drawNumber,
        rows: bet.rows,
        risk: bet.risk,
        multiplier: settled.multiplier,
        slotIndex: settled.slotIndex,
        payout: settled.payout,
        profit: settled.profit,
        balance: settled.balance,
        // reveal for verification (optional for client)
        serverSeed: room.serverSeed,
        serverHash: room.serverHash,
        clientSeed: room.clientSeed,
        nonce: room.nonce,
        ticketId: String(bet.ticketId),
      });
    } catch (e) {
      safeSend(bet.ws, { type: "error", message: "Failed to settle Plinko bet" });
    } finally {
      room.bets.delete(String(bet.ticketId));
    }
  }

  room.drawNumber += 1;
  room.nonce += 1;
  startNewRound(room);
}

// ---------------- ws handlers ----------------
async function handleSubscribe(ws, msg) {
  // allow unauth subscribe; but if PLINKO_REQUIRE_AUTH=1, require it
  if (!requirePlayerAuth(ws)) return;

  const agent = ws?.auth?.agent || msg?.agent;
  if (!agent) return safeSend(ws, { type: "error", message: "Agent required" });

  const room = getOrCreateRoom(agent);

  // load settings best-effort
  const setting = await getPlinkoSetting(agent, room.shop);
  room.shop = setting.shop || room.shop;
  room.edge = setting.edge ?? room.edge;

  ws.plinkoAgent = agent;
  ws.agent = agent;
  if (ws?.auth?.player) ws.player = ws.auth.player;

  room.clients.add(ws);

  if (!room.serverHash || !room.serverSeed) startNewRound(room);

  safeSend(ws, { type: "bettingOpen", open: room.status === "betting", draw: room.drawNumber });
  safeSend(ws, { type: "countdown", seconds: Math.max(0, room.countdown), draw: room.drawNumber });
}

async function handlePlaceBet(ws, msg) {
  // auth model: prefer token identity; fallback to msg fields only if not required
  if (!requirePlayerAuth(ws)) return;

  const agent = ws?.auth?.agent || msg?.agent;
  const player = ws?.auth?.player || msg?.player;
  const company = ws?.auth?.company || msg?.company || null;

  if (!agent || !player) return safeSend(ws, { type: "error", message: "Missing agent/player" });

  const rows = clampNumber(msg?.rows, 9, 13);
  const riskRaw = String(msg?.risk || "").toUpperCase();
  const risk = (riskRaw === "HIGH" || riskRaw === "MEDIUM" || riskRaw === "LOW") ? riskRaw : null;

  const stake = clampNumber(msg?.stake, PLINKO_MIN_BET, PLINKO_MAX_BET);
  if (stake == null) return safeSend(ws, { type: "error", message: "Invalid stake" });
  if (rows == null) return safeSend(ws, { type: "error", message: "Invalid rows" });
  if (!risk) return safeSend(ws, { type: "error", message: "Invalid risk" });

  const room = getOrCreateRoom(agent);

  // enforce 1 socket per (agent,player)
  const prev = room.playerSockets.get(player);
  if (prev && prev !== ws && prev.readyState === WS_OPEN) {
    try { prev.close(4001, "Replaced by a new connection"); } catch {}
  }
  room.playerSockets.set(player, ws);
  room.clients.add(ws);

  // require agent OnlineShop (same style as Bingo/Aviator)
  const agentDoc = await AdminModel.findOne({ username: agent }).lean();
  if (!agentDoc) return safeSend(ws, { type: "error", message: "Agent not found" });
  if (!agentDoc?.OnlineShop) return safeSend(ws, { type: "error", message: "Virtual shop not created" });
  room.shop = agentDoc.OnlineShop;

  // load settings best-effort
  const setting = await getPlinkoSetting(agent, room.shop);
  room.shop = setting.shop || room.shop;
  room.edge = setting.edge ?? room.edge;

  if (!room.serverHash || !room.serverSeed) startNewRound(room);

  if (room.status !== "betting" || room.countdown <= 0) {
    return safeSend(ws, { type: "error", message: "Betting closed for this round" });
  }

  // one bet per player per draw (keeps UX + settlement simple)
  for (const b of room.bets.values()) {
    if (b.drawNumber === room.drawNumber && b.player === player) {
      return safeSend(ws, { type: "error", message: "Only one bet allowed per round" });
    }
  }

  const created = await createTicketAndDebit({
    company,
    agent,
    shopName: room.shop,
    player,
    stake,
    rows,
    risk,
    room,
  });

  const balance = created.playerDoc?.money?.[0]?.[agent] || 0;

  const bet = {
    ticketId: String(created.ticketId),
    ws,
    agent,
    player,
    company,
    stake,
    rows,
    risk,
    drawNumber: room.drawNumber,
    placedAt: Date.now(),
  };

  room.bets.set(bet.ticketId, bet);

  safeSend(ws, {
    type: "betAccepted",
    draw: room.drawNumber,
    ticketId: bet.ticketId,
    stake,
    rows,
    risk,
    balance,
  });
}

function handleDisconnect(ws) {
  const agent = ws?.plinkoAgent || ws?.agent;
  if (!agent) return;
  const room = rooms.get(agent);
  if (!room) return;

  room.clients.delete(ws);
  if (ws?.player) {
    const cur = room.playerSockets.get(ws.player);
    if (cur === ws) room.playerSockets.delete(ws.player);
  }
}

function createPlinkoNamespace() {
  const wssPlinko = new WebSocketServer({ noServer: true });

  // heartbeat (prevents dead sockets clogging broadcasts)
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

  wssPlinko.on("close", () => clearInterval(pingInterval));

  wssPlinko.on("connection", (ws, req) => {
    ws.isAlive = true;
    ws.on("pong", () => { ws.isAlive = true; });

    // auth on connect (optional)
    ws.auth = null;
    try {
      const tok = normalizeTokenString(readTokenFromReq(req));
      const payload = tok ? verifyAuthToken(tok) : null;
      ws.auth = normalizeAuthPayload(payload);
      if (ws.auth) {
        ws.agent = ws.auth.agent;
        ws.player = ws.auth.player;
      }
    } catch {
      ws.auth = null;
    }

    ws.on("message", async (raw) => {
      try {
        if (!rateLimitOk(ws)) {
          try { ws.close(1013, "Rate limit"); } catch {}
          return;
        }

        const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw || ""), "utf8");
        if (buf.length > MAX_MESSAGE_BYTES) {
          try { ws.close(1009, "Message too large"); } catch {}
          return;
        }

        let msg = JSON.parse(buf.toString("utf8"));
        if (typeof msg === "string") {
          try { msg = JSON.parse(msg); } catch {}
        }

        // (re)auth from message token
        const msgTok = readTokenFromMsg(msg);
        if (msgTok) {
          try {
            const payload = verifyAuthToken(msgTok);
            const normalized = normalizeAuthPayload(payload);
            if (normalized) {
              ws.auth = normalized;
              ws.agent = normalized.agent;
              ws.player = normalized.player;
            }
          } catch {}
        }

        switch (msg?.type) {
          case "subscribe":
          case "plinkoSubscribe":
          case "getSummary":
            return await handleSubscribe(ws, msg);

          case "placeBet":
            return await handlePlaceBet(ws, msg);

          default:
            return;
        }
      } catch {
        safeSend(ws, { type: "error", message: "Invalid message format" });
      }
    });

    ws.on("close", () => handleDisconnect(ws));
  });

  return { wss: wssPlinko };
}

module.exports = { createPlinkoNamespace };
