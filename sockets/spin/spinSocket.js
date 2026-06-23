// spinSocket.js ✅ FULL FILE (NO CROP)
// ✅ WebSocket namespace for SPIN (Roulette-like)
// ✅ NOW includes "getconfig" behavior over WS (same logic as your REST getconfigFile):
//    - Supports Type: frank-1 / frank-2 / frank-3 (frank-3 reuses SPIN like your controller)
//    - Returns: shopConfig { SpinDraw, odd, isShopExist }, Frequency (last 200), lastSixWinNumbers (last 6 unique draws)
// ✅ Keeps your existing SPIN logic (win_number_mode + riskChecker RTP/bonus betLevel selection)
// ✅ Still provides: stable endAtServerMs timer ticks, placeTicket (online) wallet update,
//    allBets + topWinners + live allBets:update push, drawResult broadcast after settlement
//
// NOTE: adjust model paths if needed.

"use strict";

const { WebSocketServer } = require("ws");
const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");

const MersenneTwister = require("mersenne-twister");
const generator = new MersenneTwister();

// Models (adjust paths if needed)
const TicketModel = require("../../models/TicketModel");
const PlayerModel = require("../../models/playerModel");
const PlayerportModel = require("../../models/playerportModel");
const AdminModel = require("../../models/adminModel");
const eventModel = require("../../models/eventModel");
const CashierReportModel = require("../../models/cashierreportModel");

// report util
const { updateAgentLimit } = require("./reportUtil");

// JWT
let jwt = null;
try {
  jwt = require("jsonwebtoken");
} catch {
  jwt = null;
}

const WS_OPEN = 1;

/* ========================= DEBUG ========================= */
const SPIN_DEBUG = String(process.env.SPIN_DEBUG || "").toLowerCase();
const spinDebugEnabled = SPIN_DEBUG === "1" || SPIN_DEBUG === "true" || SPIN_DEBUG === "yes";
function dlog(...args) {
  if (spinDebugEnabled) console.log("[spin]", ...args);
}

/* ========================= SAFE SEND / RL ========================= */
function safeSend(ws, obj) {
  try {
    if (ws && ws.readyState === WS_OPEN) ws.send(JSON.stringify(obj));
  } catch {}
}

function rateLimitOk(ws) {
  const now = Date.now();
  if (!ws._rl) ws._rl = { ts: now, count: 0 };
  if (now - ws._rl.ts > 1000) ws._rl = { ts: now, count: 0 };
  ws._rl.count += 1;
  return ws._rl.count <= 25;
}

/* ========================= UTIL ========================= */
const getDate = () => {
  const localNow = new Date();
  const m = localNow.getMonth() + 1;
  const y = localNow.getFullYear();
  const d = localNow.getDate();
  return y + "-" + (m > 9 ? m : "0" + m) + "-" + (d > 9 ? d : "0" + d);
};

const getTime = () => {
  const localNow = new Date();
  const hours = localNow.getHours();
  const minutes = localNow.getMinutes();
  const seconds = localNow.getSeconds();
  return (hours > 9 ? hours : "0" + hours) + ":" + (minutes > 9 ? minutes : "0" + minutes) + ":" + (seconds > 9 ? seconds : "0" + seconds);
};

function formatMMSS(totalSec) {
  const s = Math.max(0, Number(totalSec) || 0);
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  return String(mm).padStart(2, "0") + ":" + String(ss).padStart(2, "0");
}

function maskPhone(p) {
  const s = String(p || "");
  if (s.length <= 4) return s;
  return s.slice(0, 2) + "****" + s.slice(-2);
}

/* ========================= TYPE / VARIANT MAPPING (matches your controller) =========================
   Controller mapping:
   - frank-1 or "" => SPIN
   - frank-2      => SPIN2
   - frank-3      => SPIN (no SPIN3)
*/
function normalizeType(raw) {
  const t = String(raw || "").trim();
  return t || "frank-1";
}
function resolveSpinVariant(typeRaw) {
  const Type = normalizeType(typeRaw);
  if (Type === "frank-2") return { Type, gameType: "SPIN2", stateKey: "SPIN2" };
  if (Type === "frank-3") return { Type, gameType: "SPIN", stateKey: "SPIN" }; // reuse SPIN
  return { Type: "frank-1", gameType: "SPIN", stateKey: "SPIN" };
}

/* ========================= TIME SYNC ========================= */
/**
 * Client sends: { type:"spin:ping", clientTimeMs }
 * Server replies: { type:"spin:pong", clientTimeMs, serverTimeMs }
 */
function handlePing(ws, msg) {
  const clientTimeMs = Number(msg?.clientTimeMs);
  if (!Number.isFinite(clientTimeMs)) return;
  safeSend(ws, { type: "spin:pong", clientTimeMs, serverTimeMs: Date.now() });
}

/* ========================= RNG ========================= */
function SpinRandomUniqueNum(range /*, outputCount*/) {
  return Math.floor(generator.random() * range);
}

/* ========================= DRAW FILES (separate SPIN & SPIN2) ========================= */
const SPIN_DRAW_FILE = path.join(__dirname, "spin_draw.json");
const SPIN2_DRAW_FILE = path.join(__dirname, "spin2_draw.json");

function loadDrawFromFile(filePath, fallback) {
  try {
    if (fs.existsSync(filePath)) {
      const data = JSON.parse(fs.readFileSync(filePath, "utf-8"));
      const v = typeof data?.SpinDraw === "number" ? data.SpinDraw : fallback;
      return Number.isFinite(v) ? v : fallback;
    }
  } catch (e) {
    console.error("loadDrawFromFile error:", e?.message || e);
  }
  return fallback;
}

function saveDrawToFile(filePath, value) {
  const tempFile = `${filePath}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify({ SpinDraw: value }, null, 2), "utf-8");
  fs.renameSync(tempFile, filePath);
}

/* ========================= GLOBAL STATE (per variant) ========================= */
function ensureGlobalState() {
  if (global.wsSpinStarted == null) global.wsSpinStarted = false;
  if (global.wsSpinConnSeq == null) global.wsSpinConnSeq = 0;

  if (global.wsSpinRooms == null) global.wsSpinRooms = new Map(); // key: stateKey|agent  => room

  if (global.wsSpinState == null) {
    global.wsSpinState = {
      SPIN: {
        draw: loadDrawFromFile(SPIN_DRAW_FILE, 8001),
        time: 0,
        jackpotState: true,
        systemStarted: false,
        bettingAllowed: false,
        jackpotReady: false,
        activeAgents: {}, // agent -> [num]
        roundEndAtMs: 0,
        lastTickMs: 0,
        drawFile: SPIN_DRAW_FILE,
        gameType: "SPIN",
      },
      SPIN2: {
        draw: loadDrawFromFile(SPIN2_DRAW_FILE, 9001),
        time: 0,
        jackpotState: true,
        systemStarted: false,
        bettingAllowed: false,
        jackpotReady: false,
        activeAgents: {},
        roundEndAtMs: 0,
        lastTickMs: 0,
        drawFile: SPIN2_DRAW_FILE,
        gameType: "SPIN2",
      },
    };
  }
}

function S(stateKey) {
  ensureGlobalState();
  return global.wsSpinState[stateKey] || global.wsSpinState.SPIN;
}

/* ========================= ROOMS ========================= */
function roomKey(stateKey, agent) {
  return `${stateKey}::${agent}`;
}

function getOrCreateRoom(stateKey, agent) {
  const rooms = global.wsSpinRooms;
  const key = roomKey(stateKey, agent);
  if (rooms.has(key)) return rooms.get(key);
  const room = { agent, stateKey, clients: new Set(), shopName: "" };
  rooms.set(key, room);
  return room;
}

function broadcast(room, payload) {
  const json = JSON.stringify(payload);
  for (const ws of room.clients) {
    if (ws.readyState === WS_OPEN) ws.send(json);
  }
}

function broadcastAllInState(stateKey, payload) {
  const json = JSON.stringify(payload);
  for (const room of global.wsSpinRooms.values()) {
    if (room.stateKey !== stateKey) continue;
    for (const ws of room.clients) {
      if (ws.readyState === WS_OPEN) ws.send(json);
    }
  }
}

function addToRoom(ws, stateKey, agent) {
  removeFromRoom(ws);
  const room = getOrCreateRoom(stateKey, agent);
  room.clients.add(ws);
  ws.spinAgent = agent;
  ws.spinStateKey = stateKey;
  return room;
}

function removeFromRoom(ws) {
  const agent = ws.spinAgent;
  const stateKey = ws.spinStateKey;
  if (!agent || !stateKey) return;
  const key = roomKey(stateKey, agent);
  const room = global.wsSpinRooms.get(key);
  if (room) room.clients.delete(ws);
  ws.spinAgent = null;
  ws.spinStateKey = null;
}

/* ========================= JWT ========================= */
function normalizeTokenString(raw) {
  if (!raw) return null;
  let t = String(raw).trim();
  if (t.startsWith('"') && t.endsWith('"')) t = t.slice(1, -1).trim();
  const m = t.match(/^Bearer\s+(.+)$/i);
  if (m) t = m[1].trim();
  return t || null;
}

function getJwtSecret() {
  return process.env.JWT_SECRET || process.env.ACCESS_TOKEN_SECRET || null;
}

function verifyAuthToken(token) {
  if (!token || !jwt) return null;
  const secret = getJwtSecret();
  if (!secret) return null;
  try {
    return jwt.verify(token, secret, { algorithms: ["HS256"] });
  } catch {
    return null;
  }
}

function readTokenFromMsg(msg) {
  if (!msg || typeof msg !== "object") return null;
  return normalizeTokenString(msg.token ?? msg.jwt ?? msg.accessToken);
}

function normalizeAuthPayload(payload) {
  if (!payload || typeof payload !== "object") return null;
  const agent = payload.agent || payload.username || null;
  const player = payload.player || payload.phone || null;
  const company = payload.company || null;
  if (!agent || !player) return null;
  return { agent: String(agent), player: String(player), company: company ? String(company) : "" };
}

function requirePlayerAuth(ws) {
  if (!ws.auth?.agent || !ws.auth?.player) {
    safeSend(ws, { type: "spin:error", message: "Unauthorized" });
    return false;
  }
  return true;
}

/* ========================= SPIN WIN MODE (your original) ========================= */
function win_number_mode(num) {
  let Dozens = "";
  let Column = "";
  let OddEven = "";
  let HighLow = "";
  let Colors = "";
  let Sectors = "";
  let Neighbors = "";
  let Number;
  let Split = "";
  let _3line = "";
  let Corner = "";
  let Six = "";
  let _4 = "";

  Number = num[0];
  Neighbors = num[0];

  const column1 = [3, 6, 9, 12, 15, 18, 21, 24, 27, 30, 33, 36];
  let intersection = num.filter((element) => column1.includes(element));
  if (intersection.length > 0) Column = "Col 1";
  const column2 = [2, 5, 8, 11, 14, 17, 20, 23, 26, 29, 32, 35];
  intersection = num.filter((element) => column2.includes(element));
  if (intersection.length > 0) Column = "Col 2";
  const column3 = [1, 4, 7, 10, 13, 16, 19, 22, 25, 28, 31, 34];
  intersection = num.filter((element) => column3.includes(element));
  if (intersection.length > 0) Column = "Col 3";

  const orange = [32, 15, 19, 4, 21, 2];
  intersection = num.filter((element) => orange.includes(element));
  if (intersection.length > 0) Sectors = "orange (32/15/19/4/21)";

  const blue = [25, 17, 34, 6, 27, 13];
  intersection = num.filter((element) => blue.includes(element));
  if (intersection.length > 0) Sectors = "blue (25/17/34/6/27/13)";

  const purple = [36, 11, 30, 8, 23, 10];
  intersection = num.filter((element) => purple.includes(element));
  if (intersection.length > 0) Sectors = "purple (36/11/30/8/23)";

  const green = [5, 24, 16, 33, 1, 20];
  intersection = num.filter((element) => green.includes(element));
  if (intersection.length > 0) Sectors = "green (5/24/16/33/1/20)";

  const yellow = [14, 31, 9, 22, 18, 29];
  intersection = num.filter((element) => yellow.includes(element));
  if (intersection.length > 0) Sectors = "yellow (14/31/9/22/18/29)";

  const white = [7, 28, 12, 35, 3, 26];
  intersection = num.filter((element) => white.includes(element));
  if (intersection.length > 0) Sectors = "white (7/28/12/35/3/26)";

  const low = [];
  const high = [];
  const even = [];
  const odd = [];
  const _1st = [];
  const _2nd = [];
  const _3rd = [];
  for (let index = 1; index < 37; index++) {
    if (index <= 12) _1st.push(index);
    else if (index <= 24) _2nd.push(index);
    else _3rd.push(index);

    if (index > 18) high.push(index);
    else low.push(index);

    if (index % 2 === 0) even.push(index);
    else odd.push(index);
  }

  intersection = num.filter((element) => low.includes(element));
  if (intersection.length > 0) HighLow = "Low";
  intersection = num.filter((element) => high.includes(element));
  if (intersection.length > 0) HighLow = "High";
  intersection = num.filter((element) => even.includes(element));
  if (intersection.length > 0) OddEven = "even";
  intersection = num.filter((element) => odd.includes(element));
  if (intersection.length > 0) OddEven = "odd";

  intersection = num.filter((element) => _1st.includes(element));
  if (intersection.length > 0) Dozens = "1st 12";
  intersection = num.filter((element) => _2nd.includes(element));
  if (intersection.length > 0) Dozens = "2nd 12";
  intersection = num.filter((element) => _3rd.includes(element));
  if (intersection.length > 0) Dozens = "3rd 12";

  const red = [32, 19, 21, 25, 34, 27, 36, 30, 23, 5, 16, 1, 14, 9, 18, 7, 12, 3];
  const black = [15, 4, 2, 17, 6, 13, 11, 8, 10, 24, 33, 20, 31, 22, 29, 28, 35, 26];
  intersection = num.filter((element) => red.includes(element));
  if (intersection.length > 0) Colors = "red";
  intersection = num.filter((element) => black.includes(element));
  if (intersection.length > 0) Colors = "black";

  Split = `Split (${num[0]})`;
  _3line = `3line (${num[0]})`;
  Corner = `Corner (${num[0]})`;
  Six = `Six (${num[0]})`;
  _4 = `first4 (${num[0]})`;

  return {
    Number,
    Neighbors,
    Sectors,
    Dozens,
    Column,
    OddEven,
    HighLow,
    Colors,
    Split,
    "3line": _3line,
    Corner,
    Six,
    "4": _4,
  };
}

/* ========================= GETCONFIG (same behavior as your REST getconfigFile) ========================= */
async function querySpinConfigLikeRest({ agent, Type }) {
  const { gameType, stateKey } = resolveSpinVariant(Type);
  const st = S(stateKey);

  const agentQuery = {
    username: agent,
    $or: [{ access: "Agent" }, { access: "Manager" }],
  };

  const result = await AdminModel.findOne(agentQuery).lean();
  if (!result) {
    return { shopConfig: {}, shopState: false, Frequency: [], lastSixWinNumbers: [] };
  }

  const shopConfig = {
    isShopExist: true,
    SpinDraw: st.draw,
    odd: result.odd,
  };

  const today = getDate();

  // lastSixWinNumbers (unique by draw), prefer agent then NoTicket, today only
  const lastSixWinNumbers = await eventModel.aggregate([
    {
      $match: {
        $and: [
          { $or: [{ agent }, { agent: "NoTicket" }] },
          { gameType },
          { date: today },
        ],
      },
    },
    // NOTE: your original used agent priority trick; keep simpler stable sorting:
    // newest first, and within same time, agent rows before NoTicket
    { $sort: { updatedAt: -1 } },
    {
      $group: {
        _id: "$draw",
        latestDocument: { $first: "$$ROOT" },
      },
    },
    { $sort: { "latestDocument.updatedAt": -1 } },
    { $limit: 6 },
    {
      $project: {
        _id: 0,
        id: "$_id",
        winNumber: "$latestDocument.winNumber",
        draw: "$latestDocument.draw",
        updatedAt: "$latestDocument.updatedAt",
      },
    },
  ]);

  // frequency (last 200) with NoTicket fill excluding agent's draws
  const distinctDraws = await eventModel.distinct("draw", { agent });
  const frequency = await eventModel.aggregate([
    {
      $match: {
        $and: [
          { gameType },
          {
            $or: [
              { agent },
              {
                $and: [
                  { agent: "NoTicket" },
                  { draw: { $nin: distinctDraws } },
                ],
              },
            ],
          },
        ],
      },
    },
    { $sort: { createdAt: -1 } },
    { $limit: 200 },
    {
      $group: {
        _id: "$winNumber",
        Count: { $sum: 1 },
      },
    },
    {
      $project: {
        _id: 0,
        winNumber: "$_id",
        Count: 1,
      },
    },
  ]);

  return { shopConfig, shopState: true, Frequency: frequency, lastSixWinNumbers };
}

/* ========================= EVENT + CASHIER ========================= */
async function UpdateSpinEventDraw(stateKey, agent, AgentList) {
  const st = S(stateKey);
  const currentDate = getDate();
  const drawStr = (st.draw - 1).toString();
  const old = await eventModel.find({ agent, draw: drawStr, date: currentDate, gameType: st.gameType }).lean();
  if (old.length > 0) await eventModel.deleteMany({ agent, draw: drawStr, date: currentDate, gameType: st.gameType });

  const newEvent = new eventModel({
    agent,
    gameType: st.gameType,
    draw: drawStr,
    winNumber: (st.activeAgents[agent] || []).toString(),
    date: currentDate,
    status: "Completed",
  });

  return await newEvent.save();
}

async function updateSpinCashierReport(company, agent, ActiveCashier, ActivePlayer) {
  const currentDate = getDate();
  const session = await mongoose.startSession();
  session.startTransaction();
  try {
    const cashierBulkOperations = Object.keys(ActiveCashier || {})
      .map((Cashier) => {
        const unclaimedCount = ActiveCashier[Cashier]?.[2] || 0;
        const unclaimedAmount = ActiveCashier[Cashier]?.[1] || 0;
        if (!Number.isFinite(unclaimedCount) || !Number.isFinite(unclaimedAmount)) return null;
        return {
          updateOne: {
            filter: { Cashier, Date: currentDate },
            update: { $inc: { UnclaimedCount: unclaimedCount, UnclaimedAmount: unclaimedAmount, GGR: -unclaimedAmount } },
          },
        };
      })
      .filter(Boolean);

    const playerBulkOperations = Object.keys(ActivePlayer || {}).map((PlayerPhone) => {
      const unclaimedCount = ActivePlayer[PlayerPhone]?.[2] || 0;
      const unclaimedAmount = ActivePlayer[PlayerPhone]?.[1] || 0;
      if (!Number.isFinite(unclaimedCount) || !Number.isFinite(unclaimedAmount)) throw new Error(`Invalid data for player ${PlayerPhone}`);
      return {
        updateOne: {
          filter: { agent, player: String(PlayerPhone), Date: currentDate },
          update: { $inc: { UnclaimedCount: unclaimedCount, UnclaimedAmount: unclaimedAmount, GGR: -unclaimedAmount } },
        },
      };
    });

    const playerPhones = Object.keys(ActivePlayer || {}).map((p) => String(p));
    const playerBalanceMap = new Map();
    if (playerPhones.length > 0) {
      const players = await PlayerModel.find({ phone: { $in: playerPhones }, agentlist: { $in: [agent] } }, { phone: 1, money: 1 }).session(session);
      players.forEach((p) => playerBalanceMap.set(String(p.phone), Number(p?.money?.[0]?.[agent] || 0)));
    }

    const playerAccountBulkOperations = Object.keys(ActivePlayer || {})
      .map((PlayerPhone) => {
        const playerKey = String(PlayerPhone);
        const agentKey = `money.0.${agent}`;
        const unclaimedAmount = Number(ActivePlayer[PlayerPhone]?.[1] || 0);
        if (!Number.isFinite(unclaimedAmount)) throw new Error(`Invalid unclaimedAmount for ${PlayerPhone}`);
        if (unclaimedAmount <= 0) return null;

        const currentBalance = Number(playerBalanceMap.get(playerKey) || 0);
        const newBalance = currentBalance + unclaimedAmount;

        return {
          updateOne: {
            filter: { phone: playerKey, agentlist: { $in: [agent] } },
            update: {
              $set: { [agentKey]: newBalance },
              $push: {
                transaction: {
                  $each: [
                    {
                      company,
                      agent,
                      shop: "",
                      cashier: null,
                      money: unclaimedAmount,
                      prevBalance: currentBalance,
                      balance: newBalance,
                      date: getDate(),
                      time: getTime(),
                      state: "win",
                      game: "Spin",
                    },
                  ],
                  $slice: -30,
                },
              },
            },
          },
        };
      })
      .filter(Boolean);

    if (cashierBulkOperations.length > 0) await CashierReportModel.bulkWrite(cashierBulkOperations, { session });
    if (playerBulkOperations.length > 0) await PlayerportModel.bulkWrite(playerBulkOperations, { session });
    if (playerAccountBulkOperations.length > 0) await PlayerModel.bulkWrite(playerAccountBulkOperations, { session });

    await updateAgentLimit(company, agent);
    await session.commitTransaction();
  } catch (e) {
    await session.abortTransaction();
    throw e;
  } finally {
    session.endSession();
  }
}

/* ========================= ALL BET + TOP WINNERS ========================= */
function computeTicketState(stateKey, t) {
  const st = S(stateKey);
  const currentDraw = Number(st.draw || 0);
  const ticketDraw = parseInt(String(t?.gameID || "0"), 10);
  const winArr = Array.isArray(t?.Win) ? t.Win : [];
  const totalWin = Number(t?.TotalWin || 0);
  const unclaimed = Number(t?.Unclaimed || 0);
  const hasAnyWin = totalWin > 0 || unclaimed > 0 || winArr.some((w) => Number(w?.BetWin || 0) > 0);

  if (hasAnyWin) return "win";
  const notSettled = winArr.length === 0 && totalWin === 0 && unclaimed === 0;
  if (notSettled && Number.isFinite(ticketDraw) && (ticketDraw === currentDraw || ticketDraw === currentDraw - 1)) return "pending";
  if (notSettled) return "pending";
  return "lost";
}

function toAllBetItem(stateKey, t) {
  const data0 = Array.isArray(t?.data) && t.data.length ? t.data[0] : null;
  const mode = data0?.mode ? String(data0.mode) : "";
  const picks = Array.isArray(data0?.length) ? data0.length : [];
  return {
    id: String(t._id),
    draw: String(t.gameID || ""),
    time: String(t.placedOn || ""),
    player: maskPhone(t.player || ""),
    stake: Number(t.stake || 0),
    mode,
    picks: picks.slice(0, 8),
    state: computeTicketState(stateKey, t),
    totalWin: Number(t?.TotalWin || 0),
    data: Array.isArray(t.data) ? t.data : [],
    Win: Array.isArray(t.Win) ? t.Win : [],
  };
}

async function queryLastBetsForAgent({ stateKey, agent, date, limit = 20 }) {
  const tickets = await TicketModel.find(
    { game: "Spin", agent, Date: date, canceledBy: "", redeemedBy: "" },
    { _id: 1, gameID: 1, placedOn: 1, player: 1, stake: 1, data: 1, Win: 1, TotalWin: 1, Unclaimed: 1 }
  )
    .sort({ _id: -1 })
    .limit(limit)
    .lean();
  return tickets.map((t) => toAllBetItem(stateKey, t));
}

async function queryTopWinnersToday({ stateKey, agent, date, limit = 20 }) {
  const tickets = await TicketModel.find(
    { game: "Spin", agent, Date: date, TotalWin: { $gt: 0 }, canceledBy: "", redeemedBy: "" },
    { _id: 1, gameID: 1, placedOn: 1, player: 1, stake: 1, data: 1, Win: 1, TotalWin: 1, Unclaimed: 1 }
  )
    .sort({ TotalWin: -1, _id: -1 })
    .limit(limit)
    .lean();
  return tickets.map((t) => toAllBetItem(stateKey, t));
}

async function pushAllBetsSnapshot(stateKey, agent) {
  try {
    const date = getDate();
    const room = getOrCreateRoom(stateKey, agent);
    const items = await queryLastBetsForAgent({ stateKey, agent, date, limit: 20 });
    broadcast(room, { type: "spin:allBets", date, items, push: true });
  } catch (e) {
    dlog("pushAllBetsSnapshot error:", e?.message || e);
  }
}

/* ========================= SETTLEMENT (UpdateWinTickets) ========================= */
async function UpdateWinTickets(stateKey, Tickets, company, agent, AgentList) {
  const st = S(stateKey);

  let ActiveCashier = {};
  let ActivePlayer = {};
  let updatePromises = [];

  try {
    try {
      await UpdateSpinEventDraw(stateKey, agent, AgentList);
    } catch (e) {
      console.error(`UpdateSpinEventDraw failed for ${agent}:`, e);
    }

    const strings = ["Number", "Neighbors", "Column", "Dozens", "HighLow", "OddEven", "Colors", "Sectors", "Split", "3line", "Corner", "Six", "4"];
    const Odds = [36, 7, 3, 3, 2, 2, 2, 6, 18, 12, 9, 6, 9];

    for (const ticket of Tickets || []) {
      let totalWin = 0;
      const win = [];

      for (const numbers of ticket.data || []) {
        const length = numbers.length;
        const spinGroup = numbers.mode;

        const winState = win_number_mode(st.activeAgents[agent] || []);
        const intersection = winState[spinGroup];
        let odd = 0;

        if (["Neighbors", "Split", "Corner", "3line", "Six", "4"].includes(spinGroup)) {
          if (Array.isArray(length) && Array.isArray(st.activeAgents[agent]) && length.filter((el) => st.activeAgents[agent].includes(el)).length > 0) {
            odd = Odds[strings.indexOf(spinGroup)] || 0;
          }
        } else {
          if (Array.isArray(length) && length.length > 0 && intersection === length[0]) {
            odd = Odds[strings.indexOf(spinGroup)] || 0;
          }
        }

        win.push({
          id: ticket._id,
          SpinDraw: st.draw - 1,
          stake: Number(numbers.stake || 0),
          odd,
          Numbers: length,
          WinJackpotNumber: winState,
          Win: intersection,
          BetWin: Number(odd) * Number(numbers.stake || 0),
          spinGroup,
          time: ticket.placedOn,
        });

        totalWin += Number(odd) * Number(numbers.stake || 0);
      }

      if (!ticket.player) {
        const cashier = ticket.placedBy;
        if (ActiveCashier[cashier]) {
          ActiveCashier[cashier][1] += totalWin;
          if (totalWin > 0) ActiveCashier[cashier][2] += 1;
        } else {
          ActiveCashier[cashier] = [0, totalWin, totalWin > 0 ? 1 : 0];
        }
      } else {
        const p = ticket.player;
        if (ActivePlayer[p]) {
          ActivePlayer[p][1] += totalWin;
          if (totalWin > 0) ActivePlayer[p][2] += 1;
        } else {
          ActivePlayer[p] = [0, totalWin, totalWin > 0 ? 1 : 0];
        }
      }

      updatePromises.push(TicketModel.findOneAndUpdate({ _id: ticket._id }, { $set: { Unclaimed: totalWin, TotalWin: totalWin, Win: win } }));
    }

    const results = await Promise.allSettled(updatePromises);
    results.forEach((r) => {
      if (r.status === "rejected") console.error("Ticket update failed:", r.reason);
    });

    await updateSpinCashierReport(company, agent, ActiveCashier, ActivePlayer);

    // ✅ broadcast drawResult + push all bets
    const room = getOrCreateRoom(stateKey, agent);
    const winNumberArr = Array.isArray(st.activeAgents?.[agent]) ? st.activeAgents[agent] : [];
    broadcast(room, { type: "spin:drawResult", draw: st.draw - 1, winNumber: winNumberArr[0] ?? null, winState: win_number_mode(winNumberArr) });

    await pushAllBetsSnapshot(stateKey, agent);

    // ✅ per-connected-player wallet refresh
    try {
      for (const ws of room.clients) {
        if (ws.readyState !== WS_OPEN) continue;
        if (!ws.auth?.player || ws.auth?.agent !== agent) continue;
        const p = await PlayerModel.findOne({ phone: ws.auth.player, agentlist: { $in: [agent] } }, { money: 1 }).lean();
        safeSend(ws, { type: "spin:wallet", money: p?.money || [] });
      }
    } catch {}
  } catch (e) {
    console.error("UpdateWinTickets error:", e?.message || e);
    throw e;
  }
}

/* ========================= RISK CHECKER (your logic, per variant) ========================= */
async function riskChecker(stateKey) {
  const st = S(stateKey);

  const strings = ["Number", "Neighbors", "Column", "Dozens", "HighLow", "OddEven", "Colors", "Sectors", "Split", "3line", "Corner", "Six", "4"];
  const Odds = [36, 7, 3, 3, 2, 2, 2, 6, 18, 12, 9, 6, 9];

  let cashierPlayers = {};
  let numerofPlayers = {};
  let clusterTicket = {};
  st.activeAgents = {};

  const agentMap = {};
  const playerMap = {};
  const placedByMap = {};
  const AgentSet = new Set();
  const ShopPlayerSet = new Set();
  const OnlinePlayerSet = new Set();

  const today = getDate();
  const drawStr = (st.draw - 1).toString();

  const tickets = await TicketModel.find({
    game: "Spin",
    gameID: drawStr,
    Date: today,
    canceledBy: "",
    redeemedBy: "",
    Win: { $size: 0 },
  }).lean();

  tickets.forEach((ticket) => {
    if (ticket.agent && typeof ticket.agent === "string") {
      agentMap[ticket.agent] = agentMap[ticket.agent] || [];
      agentMap[ticket.agent].push(...(Array.isArray(ticket.data) ? ticket.data : []));
    }
    if (ticket.player && typeof ticket.player === "string") {
      playerMap[ticket.player] = playerMap[ticket.player] || [];
      playerMap[ticket.player].push(ticket);
    }
    if (ticket.placedBy && typeof ticket.placedBy === "string") {
      placedByMap[ticket.placedBy] = placedByMap[ticket.placedBy] || [];
      placedByMap[ticket.placedBy].push(ticket);
    }
  });

  Object.keys(agentMap).forEach((agent) => {
    if (!clusterTicket[agent]) {
      clusterTicket[agent] = agentMap[agent];
      AgentSet.add(agent);
    }
  });

  Object.keys(playerMap).forEach((player) => {
    if (!numerofPlayers[player]) {
      numerofPlayers[player] = playerMap[player];
      OnlinePlayerSet.add(player);
    }
  });

  Object.keys(placedByMap).forEach((placedBy) => {
    if (!cashierPlayers[placedBy]) {
      cashierPlayers[placedBy] = placedByMap[placedBy];
      ShopPlayerSet.add(placedBy);
    }
  });

  const AgentList = Array.from(AgentSet);
  const ShopPlayerstList = Array.from(ShopPlayerSet);
  const OnlinePlayerstList = Array.from(OnlinePlayerSet);

  if (AgentList.length === 0) {
    st.activeAgents["NoTicket"] = [SpinRandomUniqueNum(37, 1)];
    try {
      await UpdateSpinEventDraw(stateKey, "NoTicket", []);
    } catch {}
    return;
  }

  st.activeAgents["NoTicket"] = [SpinRandomUniqueNum(37, 1)];
  try {
    await UpdateSpinEventDraw(stateKey, "NoTicket", AgentList);
  } catch {}

  for (let ai = 0; ai < AgentList.length; ai++) {
    const Agent = AgentList[ai];
    if (ai % 2 === 0) await new Promise((r) => setImmediate(r));

    const matchConditions = [{ agent: Agent }, { Date: today }];

    const aggregationPipeline = [
      { $match: { $and: matchConditions } },
      { $group: { _id: null, playerStake: { $sum: "$Stake" }, playerNetBalance: { $sum: "$UnclaimedAmount" } } },
    ];
    const aggregationPipeline2 = [
      { $match: { $and: matchConditions } },
      { $group: { _id: null, cashierStake: { $sum: "$Stake" }, cashierNetBalance: { $sum: "$NetBalance" } } },
    ];

    const [agentConfig, agentReportToday, cashiertReportToday] = await Promise.all([
      AdminModel.findOne({ username: Agent }).lean(),
      PlayerportModel.aggregate(aggregationPipeline),
      CashierReportModel.aggregate(aggregationPipeline2),
    ]);

    if (!agentConfig) continue;

    const RTP = 10;
    const filteredTickets = tickets.filter((t) => t.company === agentConfig.company && t.agent === Agent);
    const groupedByAgent = filteredTickets.reduce((result, t) => {
      if (!result[t.agent]) result[t.agent] = [];
      result[t.agent].push(t);
      return result;
    }, {});

    let minTotalWin = Infinity;
    let bestResult = null;

    for (let index = 0; index < 20; index++) {
      if (index % 4 === 0) await new Promise((r) => setImmediate(r));

      let totalWin = 0;
      let totalBet = 0;
      const testJackpotResult = [SpinRandomUniqueNum(37, 1)];

      if (clusterTicket[Agent]?.length) {
        clusterTicket[Agent].forEach((numbers) => {
          const length = numbers.length;
          const spinGroup = numbers.mode;
          const odd = Odds[strings.indexOf(spinGroup)] || 0;

          const win_state = win_number_mode(testJackpotResult);
          const intersection = win_state[spinGroup];

          if (["Neighbors", "Split", "Corner", "3line", "Six", "4"].includes(spinGroup)) {
            if (Array.isArray(length) && length.filter((el) => testJackpotResult.includes(el)).length > 0) {
              totalWin += odd * parseInt(numbers.stake, 10);
            }
          } else {
            if (Array.isArray(length) && length.length > 0 && intersection === length[0]) {
              totalWin += odd * parseInt(numbers.stake, 10);
            }
          }

          totalBet += Number(numbers.stake || 0);
        });
      }

      const { playerStake, playerNetBalance } = agentReportToday.length > 0 ? agentReportToday[0] : { playerStake: 0, playerNetBalance: 0 };
      const { cashierStake, cashierNetBalance } = cashiertReportToday.length > 0 ? cashiertReportToday[0] : { cashierStake: 0, cashierNetBalance: 0 };

      const IdealNet = (playerStake + cashierStake - totalBet) * (RTP / 100);
      const ActualNet = playerStake - playerNetBalance + cashierNetBalance;
      const Bonus = ActualNet - IdealNet;

      let totalTickets = 0;
      for (const cashier of ShopPlayerstList) {
        if (Array.isArray(cashierPlayers[cashier])) totalTickets += cashierPlayers[cashier].length;
      }
      const totalPlayers = totalTickets + OnlinePlayerstList.length;
      const AV = totalPlayers === 0 ? 0 : parseInt(totalBet / totalPlayers, 10);

      let baseBetLevel;
      if (totalBet <= 20) baseBetLevel = 1500;
      else if (totalBet <= 70) baseBetLevel = 2000;
      else if (totalBet <= 150) baseBetLevel = 3500;
      else if (totalBet <= 200) baseBetLevel = 5000;
      else if (totalBet <= 300) baseBetLevel = 8000;
      else baseBetLevel = 16000;

      let betLevel = totalBet + baseBetLevel + Bonus;

      if (AV > 300) {
        betLevel = totalBet + 300;
      } else if (Bonus < 0) {
        if (parseInt(baseBetLevel / 2, 10) + Bonus < 1000) {
          betLevel = totalPlayers > 10 ? totalBet + 750 : totalBet + 350;
        } else {
          betLevel = totalPlayers > 10 ? parseInt(baseBetLevel / 2, 10) + Bonus : parseInt(baseBetLevel / 3, 10) + Bonus;
        }
      }

      if (totalPlayers < 5 && Bonus > 0) betLevel = totalBet + parseInt(baseBetLevel / 3, 10) + Bonus;
      if (OnlinePlayerstList.length < 6 && ShopPlayerstList.length === 0) betLevel = totalBet + 2 * parseInt(totalBet, 10);

      if (agentConfig?.YesterdayBonus >= agentConfig?.KenoNet && agentConfig?.Net != ActualNet && OnlinePlayerstList.length === 0) {
        betLevel += agentConfig.YesterdayBonus - Bonus;
      }

      if (totalWin <= betLevel) {
        st.activeAgents[Agent] = testJackpotResult;
        await UpdateWinTickets(stateKey, groupedByAgent[Agent] || [], agentConfig.company, Agent, AgentList);
        break;
      }

      if (totalWin < minTotalWin) {
        minTotalWin = totalWin;
        bestResult = testJackpotResult;
      }

      if (index === 19 && bestResult) {
        st.activeAgents[Agent] = bestResult;
        await UpdateWinTickets(stateKey, groupedByAgent[Agent] || [], agentConfig.company, Agent, AgentList);
      }
    }
  }
}

/* ========================= TIMER (✅ STABLE END-AT) =========================
   Round: 225 sec
   OPEN: last 165 sec
   CLOSED: first 60 sec
   NOTE: Your previous WS code used OFFSET_SEC=120. Keep it configurable via env.
*/
const ROUND_SEC = 225;
const OPEN_SEC = 165;
const OFFSET_SEC = parseInt(String(process.env.SPIN_TIMER_OFFSET_SEC ?? "120"), 10) || 0;

function computeCycleInfo(nowDate) {
  const totalSecondsOfDay =
    nowDate.getHours() * 3600 + nowDate.getMinutes() * 60 + nowDate.getSeconds() + OFFSET_SEC;
  const cyclePos = totalSecondsOfDay % ROUND_SEC;
  const remaining = ROUND_SEC - cyclePos;
  const isOpen = remaining <= OPEN_SEC; // OPEN in last 165 sec
  return { cyclePos, remaining, isOpen };
}

function broadcastStateTick(stateKey) {
  const st = S(stateKey);
  const nowMs = Date.now();
  const countdownSec = Math.max(0, Math.floor(Number(st.time) || 0));

  const endAtServerMs =
    st.bettingAllowed && countdownSec > 0 && Number.isFinite(st.roundEndAtMs) && st.roundEndAtMs > 0
      ? st.roundEndAtMs
      : nowMs;

  broadcastAllInState(stateKey, {
    type: "spin:state",
    draw: st.draw,
    formatted: formatMMSS(countdownSec),
    isBettingAllowed: !!st.bettingAllowed,
    countdown: countdownSec,
    bettingAllowed: !!st.bettingAllowed,
    jackpotReady: !!st.jackpotReady,
    serverTimeMs: nowMs,
    serverTzOffsetMin: new Date().getTimezoneOffset(),
    endAtServerMs,
    tickId: nowMs,
    stateKey,
  });
}

function wsSpinTimerFor(stateKey) {
  setInterval(() => {
    const st = S(stateKey);
    const now = new Date();
    const nowMs = Date.now();

    const last = Number(st.lastTickMs || 0);
    if (last) {
      const lag = nowMs - last - 1000;
      if (spinDebugEnabled && lag > 200) dlog(stateKey, "tick lag(ms):", Math.round(lag));
    }
    st.lastTickMs = nowMs;

    const { remaining, isOpen } = computeCycleInfo(now);

    if (isOpen) {
      st.jackpotState = true;
      st.time = Math.floor(remaining);
      st.systemStarted = true;
      st.bettingAllowed = true;
      st.jackpotReady = false;
      st.roundEndAtMs = nowMs + Math.floor(remaining) * 1000;
    } else {
      st.time = 0;
      st.bettingAllowed = false;
      st.roundEndAtMs = nowMs;

      if (st.jackpotState && st.systemStarted) {
        st.jackpotState = false;
        st.draw++;

        st.jackpotReady = true;

        try {
          saveDrawToFile(st.drawFile, st.draw);
        } catch {}

        setImmediate(() => {
          riskChecker(stateKey).catch((e) => console.error(`[spin ${stateKey}] riskChecker:`, e));
        });
      }
    }

    broadcastStateTick(stateKey);
  }, 1000);
}

/* ========================= BETTING (ONLINE) ========================= */
function normalizeSpinBetsFromTicket(ticket) {
  const arr = Array.isArray(ticket?.data) ? ticket.data : Array.isArray(ticket?.bets) ? ticket.bets : [];
  const bets = arr
    .map((b) => {
      const stake = Number(b?.stake || 0);
      const mode = String(b?.mode || b?.spinGroup || "");
      const length = b?.length;
      return {
        stake,
        mode,
        length: Array.isArray(length) ? length : [],
        time: String(b?.time || ""),
      };
    })
    .filter((b) => Number.isFinite(b.stake) && b.stake > 0 && b.mode);

  return bets;
}

async function createSpinTicketOnline({ company, agent, player, data: bets, shopName, stateKey }) {
  const st = S(stateKey);
  const stake = (bets || []).reduce((sum, b) => sum + Number(b.stake || 0), 0);
  if (stake <= 0) throw new Error("Invalid stake");

  const date = getDate();
  const moneyKey = `money.0.${agent}`;
  let session = null;

  const isReplicaSet = mongoose.connection.readyState === 1 && mongoose.connection.client?.topology?.s?.replicaSet !== undefined;
  try {
    if (isReplicaSet) session = await mongoose.startSession();
    if (session) session.startTransaction();

    const updatePlayer = await PlayerModel.findOneAndUpdate(
      { phone: player, agentlist: { $in: [agent] }, [moneyKey]: { $gte: stake } },
      { $inc: { [moneyKey]: -stake } },
      { session, new: true, projection: { money: 1 } }
    );
    if (!updatePlayer) throw new Error("Insufficient balance");

    const balanceAfter = Number(updatePlayer.money?.[0]?.[agent] || 0);

    const ticket = new TicketModel({
      company,
      agent,
      player,
      game: "Spin",
      gameID: st.draw.toString(),
      shopName,
      placedBy: null,
      Date: date,
      placedOn: `${date} ${getTime()}`,
      stake,
      bet: stake,
      data: bets,
      type: "Placed",
      Win: [],
      canceledBy: "",
      redeemedBy: "",
      Unclaimed: 0,
      TotalWin: 0,
      // optional: store Type for debugging / separation if you want later:
      // Type: resolveSpinVariant(Type).Type,
    });

    const savedTicket = await ticket.save(session ? { session } : {});

    await PlayerportModel.findOneAndUpdate(
      { company, agent, player, Date: date },
      { $inc: { tickets: 1, Stake: stake, GGR: stake, NetBalance: stake } },
      { upsert: true, session }
    );

    if (session) await session.commitTransaction();

    await PlayerModel.updateOne(
      { phone: player, agentlist: { $in: [agent] } },
      {
        $push: {
          transaction: {
            $each: [
              {
                company,
                agent,
                shop: shopName || "",
                cashier: null,
                money: stake,
                prevBalance: balanceAfter + stake,
                balance: balanceAfter,
                date,
                time: getTime(),
                state: "ticket",
                game: "Spin",
                ticketId: savedTicket._id,
              },
            ],
            $slice: -30,
          },
        },
      }
    );

    return { ticket: savedTicket, balance: balanceAfter, money: updatePlayer.money };
  } catch (e) {
    if (session) await session.abortTransaction();
    throw e;
  } finally {
    if (session) session.endSession();
  }
}

/* ========================= HANDLERS ========================= */
async function handleJoin(ws, msg) {
  const msgToken = readTokenFromMsg(msg);
  if (msgToken) {
    const payload = verifyAuthToken(msgToken);
    const auth = normalizeAuthPayload(payload);
    if (auth) ws.auth = auth;
  }
  if (!requirePlayerAuth(ws)) return;

  const agent = String(msg?.agent ?? ws.auth.agent ?? "").trim();
  const player = String(msg?.player ?? ws.auth.player ?? "").trim();
  const company = String(msg?.company ?? ws.auth.company ?? "").trim();

  // ✅ Type / variant support
  const { Type, stateKey } = resolveSpinVariant(msg?.Type ?? msg?.type ?? "frank-1");
  ws.spinType = Type;

  if (agent !== ws.auth.agent || player !== ws.auth.player) {
    return safeSend(ws, { type: "spin:error", message: "Join mismatch" });
  }

  const agentDoc = await AdminModel.findOne({ username: agent }).lean();
  if (!agentDoc || !agentDoc.OnlineShop) {
    return safeSend(ws, { type: "spin:error", message: "Invalid agent or no online shop" });
  }

  const room = addToRoom(ws, stateKey, agent);
  room.shopName = agentDoc.OnlineShop;

  safeSend(ws, { type: "spin:joined", draw: S(stateKey).draw, company, agent, player, Type, stateKey });

  // state + config snapshot
  handleGetState(ws);
  handleGetConfig(ws, { Type }).catch(() => {});
}

function handleGetState(ws) {
  const stateKey = ws.spinStateKey || resolveSpinVariant(ws.spinType).stateKey;
  const st = S(stateKey);

  const nowMs = Date.now();
  const countdownSec = Math.max(0, Math.floor(Number(st.time) || 0));
  const endAtServerMs =
    st.bettingAllowed && countdownSec > 0 && Number.isFinite(st.roundEndAtMs) && st.roundEndAtMs > 0 ? st.roundEndAtMs : nowMs;

  safeSend(ws, {
    type: "spin:state",
    draw: st.draw,
    formatted: formatMMSS(countdownSec),
    isBettingAllowed: !!st.bettingAllowed,
    countdown: countdownSec,
    jackpotReady: !!st.jackpotReady,
    serverTimeMs: nowMs,
    serverTzOffsetMin: new Date().getTimezoneOffset(),
    endAtServerMs,
    tickId: nowMs,
    stateKey,
    Type: ws.spinType || "frank-1",
  });
}

async function handleGetWallet(ws) {
  if (!requirePlayerAuth(ws)) return;
  const agent = ws.auth.agent;
  const player = ws.auth.player;
  const p = await PlayerModel.findOne({ phone: player, agentlist: { $in: [agent] } }, { money: 1 }).lean();
  safeSend(ws, { type: "spin:wallet", money: p?.money || [] });
}

async function handleGetJackpot(ws) {
  if (!requirePlayerAuth(ws)) return;

  const agent = ws.auth.agent;
  const stateKey = ws.spinStateKey || resolveSpinVariant(ws.spinType).stateKey;
  const st = S(stateKey);

  const winArr = Array.isArray(st.activeAgents?.[agent])
    ? st.activeAgents[agent]
    : Array.isArray(st.activeAgents?.["NoTicket"])
      ? st.activeAgents["NoTicket"]
      : [];

  safeSend(ws, {
    type: "spin:jackpot",
    draw: st.draw - 1,
    winNumber: winArr[0] ?? null,
    winState: win_number_mode(winArr || [0]),
    stateKey,
    Type: ws.spinType || "frank-1",
  });
}

async function handleGetConfig(ws, msg) {
  if (!requirePlayerAuth(ws)) return;
  const agent = ws.auth.agent;
  const Type = String(msg?.Type ?? ws.spinType ?? "frank-1");
  try {
    const cfg = await querySpinConfigLikeRest({ agent, Type });
    safeSend(ws, {
      type: "spin:config",
      Type,
      shopConfig: cfg.shopConfig || {},
      shopState: !!cfg.shopState,
      Frequency: Array.isArray(cfg.Frequency) ? cfg.Frequency : [],
      lastSixWinNumbers: Array.isArray(cfg.lastSixWinNumbers) ? cfg.lastSixWinNumbers : [],
    });
  } catch (e) {
    safeSend(ws, { type: "spin:config", Type, shopConfig: {}, shopState: false, Frequency: [], lastSixWinNumbers: [] });
  }
}

async function handlePlaceTicket(ws, msg) {
  if (!requirePlayerAuth(ws)) return;

  const stateKey = ws.spinStateKey || resolveSpinVariant(ws.spinType).stateKey;
  const st = S(stateKey);

  if (!st.bettingAllowed) return safeSend(ws, { type: "spin:ticketAck", ok: false, message: "Betting closed" });

  const ticket = msg?.ticket;
  if (!ticket || typeof ticket !== "object") return safeSend(ws, { type: "spin:ticketAck", ok: false, message: "Invalid ticket" });

  const agent = ws.auth.agent;
  const player = ws.auth.player;
  const company = ws.auth.company;

  const agentDoc = await AdminModel.findOne({ username: agent }).lean();
  if (!agentDoc || !agentDoc.OnlineShop) return safeSend(ws, { type: "spin:ticketAck", ok: false, message: "Invalid agent" });

  const bets = normalizeSpinBetsFromTicket(ticket);
  if (!bets.length) return safeSend(ws, { type: "spin:ticketAck", ok: false, message: "Invalid bets" });

  try {
    const { ticket: savedTicket, balance, money } = await createSpinTicketOnline({
      company,
      agent,
      player,
      data: bets,
      shopName: agentDoc.OnlineShop,
      stateKey,
    });

    safeSend(ws, { type: "spin:ticketAck", ok: true, ticketId: savedTicket._id, balance });
    safeSend(ws, { type: "spin:wallet", money: money || [] });

    // ✅ live allBets update + snapshot
    const room = getOrCreateRoom(stateKey, agent);
    broadcast(room, { type: "spin:allBets:update", item: toAllBetItem(stateKey, savedTicket), stateKey });
    pushAllBetsSnapshot(stateKey, agent).catch(() => {});
  } catch (e) {
    safeSend(ws, { type: "spin:ticketAck", ok: false, message: e?.message || "Bet failed" });
  }
}

async function handleGetAllBets(ws, msg) {
  if (!requirePlayerAuth(ws)) return;
  const reqId = String(msg?.reqId || "");

  const stateKey = ws.spinStateKey || resolveSpinVariant(ws.spinType).stateKey;
  const agent = ws.auth.agent;

  const date = String(msg?.date || getDate());
  const limit = Math.max(1, Math.min(200, parseInt(String(msg?.limit ?? 20), 10) || 20));
  try {
    const items = await queryLastBetsForAgent({ stateKey, agent, date, limit });
    safeSend(ws, { type: "spin:allBets", reqId, date, items, stateKey });
  } catch (e) {
    safeSend(ws, { type: "spin:error", reqId, message: e?.message || "Failed to load all bets" });
  }
}

async function handleGetTopWinners(ws, msg) {
  if (!requirePlayerAuth(ws)) return;
  const reqId = String(msg?.reqId || "");

  const stateKey = ws.spinStateKey || resolveSpinVariant(ws.spinType).stateKey;
  const agent = ws.auth.agent;

  const date = String(msg?.date || getDate());
  const limit = Math.max(1, Math.min(20, parseInt(String(msg?.limit ?? 20), 10) || 20));
  try {
    const items = await queryTopWinnersToday({ stateKey, agent, date, limit });
    safeSend(ws, { type: "spin:topWinners", reqId, date, items, stateKey });
  } catch (e) {
    safeSend(ws, { type: "spin:error", reqId, message: e?.message || "Failed to load top winners" });
  }
}

/* ========================= EXPORT (Namespace) ========================= */
function createSpinNamespace() {
  ensureGlobalState();

  const wss = new WebSocketServer({ noServer: true });

  if (!global.wsSpinStarted) {
    global.wsSpinStarted = true;

    // Start both timers (SPIN + SPIN2). frank-3 reuses SPIN.
    wsSpinTimerFor("SPIN");
    wsSpinTimerFor("SPIN2");
  }

  wss.on("connection", (ws, req) => {
    ws._connId = ++global.wsSpinConnSeq;

    // token via query string: ?token=...&Type=frank-1
    let token = null;
    let qType = null;
    try {
      const u = new URL(req.url, "http://localhost");
      token = u.searchParams.get("token");
      qType = u.searchParams.get("Type") || u.searchParams.get("type");
    } catch {}
    if (token) {
      const payload = verifyAuthToken(normalizeTokenString(token));
      ws.auth = normalizeAuthPayload(payload);
    }
    if (qType) ws.spinType = normalizeType(qType);

    ws.on("message", async (raw) => {
      if (!rateLimitOk(ws)) return ws.close(1013, "Rate limit");

      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        return safeSend(ws, { type: "spin:error", message: "Invalid JSON" });
      }

      // allow token refresh inside messages
      const msgToken = readTokenFromMsg(msg);
      if (msgToken) {
        const payload = verifyAuthToken(msgToken);
        const auth = normalizeAuthPayload(payload);
        if (auth) ws.auth = auth;
      }

      // allow updating Type anytime
      if (msg?.Type || msg?.type) ws.spinType = normalizeType(msg.Type || msg.type);

      switch (msg.type) {
        case "spin:join":
          await handleJoin(ws, msg);
          break;
        case "spin:getState":
          handleGetState(ws);
          break;
        case "spin:getConfig":
          await handleGetConfig(ws, msg);
          break;
        case "spin:getWallet":
          await handleGetWallet(ws);
          break;
        case "spin:getJackpot":
          await handleGetJackpot(ws);
          break;
        case "spin:placeTicket":
          await handlePlaceTicket(ws, msg);
          break;
        case "spin:getAllBets":
          await handleGetAllBets(ws, msg);
          break;
        case "spin:getTopWinners":
          await handleGetTopWinners(ws, msg);
          break;
        case "spin:ping":
          handlePing(ws, msg);
          break;
        default:
          break;
      }
    });

    ws.on("close", () => removeFromRoom(ws));
  });

  return { wss };
}

module.exports = { createSpinNamespace };