// fastkenoSocket.js ✅ FULL FILE (NO CROP) - ✅ STABLE ROUND END TIMESTAMP + ✅ NON-JITTER TIMER + ✅ TIME SYNC SUPPORT
"use strict";

const { WebSocketServer } = require("ws");
const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");

const MersenneTwister = require("mersenne-twister");
const generator = new MersenneTwister();

// Models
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

const FASTKENO_DEBUG = String(process.env.FASTKENO_DEBUG || process.env.KENO_DEBUG || "").toLowerCase();
const fastKenoDebugEnabled = FASTKENO_DEBUG === "1" || FASTKENO_DEBUG === "true" || FASTKENO_DEBUG === "yes";

function dlog(...args) {
  if (fastKenoDebugEnabled) console.log("[fastkeno]", ...args);
}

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

function isString(value) {
  return typeof value === "string";
}

function analyzeNumbers(numbers) {
  let a = 0;
  let b = 0;
  numbers.forEach((n) => {
    if (n <= 40) a++;
    else if (n > 40) b++;
  });
  if (a > b) return "HEADS";
  if (b > a) return "TAILS";
  return "EVENS";
}

function maskPhone(p) {
  const s = String(p || "");
  if (s.length <= 4) return s;
  return s.slice(0, 2) + "****" + s.slice(-2);
}

/* ========================= TIME SYNC ========================= */
/**
 * Client sends: { type:"fastkeno:ping", clientTimeMs }
 * Server replies: { type:"fastkeno:pong", clientTimeMs, serverTimeMs }
 */
function handlePing(ws, msg) {
  const clientTimeMs = Number(msg?.clientTimeMs);
  if (!Number.isFinite(clientTimeMs)) return;
  safeSend(ws, { type: "fastkeno:pong", clientTimeMs, serverTimeMs: Date.now() });
}

/* ========================= ODDS ========================= */
const KIRON_ODDS = {
  1: { 1: 3 },
  2: { 2: 12, 1: 1 },
  3: { 3: 45, 2: 3, 1: 1 },
  4: { 4: 150, 3: 5, 2: 1 },
  5: { 5: 600, 4: 20, 3: 3 },
  6: { 6: 1200, 5: 50, 4: 8, 3: 2 },
  7: { 7: 2500, 6: 150, 5: 25, 4: 5 },
  8: { 8: 5000, 7: 500, 6: 75, 5: 12, 4: 3 },
  9: { 9: 7500, 8: 1000, 7: 150, 6: 25, 5: 5 },
  10: { 10: 10000, 9: 4000, 8: 1000, 7: 200, 6: 50, 5: 15 },
};

function oddTypeSelection(name) {
  return KIRON_ODDS;
}

/* ========================= RNG ========================= */
function RandomUniqueNum(range, outputCount) {
  let arr = [];
  for (let i = 1; i <= range; i++) arr.push(i);
  const Result = [];
  for (let i = 1; i <= outputCount; i++) {
    const random = Math.floor(generator.random() * (range - i));
    Result.push(arr[random]);
    arr[random] = arr[range - i];
  }
  return Result;
}

/* ========================= DRAW FILE ========================= */
const FASTKENO_DRAW_FILE = path.join(__dirname, "fastkeno_draw.json");

function loadWsFastKenoDraw() {
  try {
    if (fs.existsSync(FASTKENO_DRAW_FILE)) {
      const data = JSON.parse(fs.readFileSync(FASTKENO_DRAW_FILE, "utf-8"));
      global.wsFastKenoDraw = data?.FastKenoDraw || 7001;
    } else {
      global.wsFastKenoDraw = 7001;
      saveWsFastKenoDraw();
    }
  } catch (e) {
    console.error("loadWsFastKenoDraw error:", e?.message || e);
    global.wsFastKenoDraw = 7001;
    try {
      saveWsFastKenoDraw();
    } catch {}
  }
}

function saveWsFastKenoDraw() {
  const tempFile = `${FASTKENO_DRAW_FILE}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify({ FastKenoDraw: global.wsFastKenoDraw }, null, 2), "utf-8");
  fs.renameSync(tempFile, FASTKENO_DRAW_FILE);
}

/* ========================= GLOBALS ========================= */
if (global.wsFastKenoStarted == null) global.wsFastKenoStarted = false;
if (global.wsFastKenoConnSeq == null) global.wsFastKenoConnSeq = 0;
if (global.wsFastKenoDraw == null) {
  global.wsFastKenoDraw = 7001;
  loadWsFastKenoDraw();
}
if (global.wsFastKenoTime == null) global.wsFastKenoTime = 0;
if (global.wsFastJackpotState == null) global.wsFastJackpotState = true;
if (global.wsFastIsTheSystemSterted == null) global.wsFastIsTheSystemSterted = false;
if (global.wsFastIsBettingAllowed == null) global.wsFastIsBettingAllowed = false;
if (global.wsFastKenoActiveAgents == null) global.wsFastKenoActiveAgents = {};
if (global.wsFastIsJackpotReady == null) global.wsFastIsJackpotReady = false;
if (global.wsFastKenoClusterTicket == null) global.wsFastKenoClusterTicket = {};
if (global.wsFastKenoAgentList == null) global.wsFastKenoAgentList = [];
if (global.wsFastKenoTotalBet == null) global.wsFastKenoTotalBet = {};
if (global.wsFastKenoRooms == null) global.wsFastKenoRooms = new Map();

// ✅ NEW: stable round end timestamp (server ms). Clients use this to count locally without jitter.
if (global.wsFastRoundEndAtMs == null) global.wsFastRoundEndAtMs = 0;
// ✅ NEW: last tick ms (debug/event-loop lag)
if (global.wsFastLastTickMs == null) global.wsFastLastTickMs = 0;

/* ========================= ROOMS ========================= */
function getOrCreateRoom(agent) {
  const rooms = global.wsFastKenoRooms;
  if (rooms.has(agent)) return rooms.get(agent);
  const room = { agent, clients: new Set(), shopName: "" };
  rooms.set(agent, room);
  return room;
}

function broadcast(room, payload) {
  const json = JSON.stringify(payload);
  for (const ws of room.clients) {
    if (ws.readyState === WS_OPEN) ws.send(json);
  }
}

function broadcastAll(payload) {
  const json = JSON.stringify(payload);
  for (const room of global.wsFastKenoRooms.values()) {
    for (const ws of room.clients) {
      if (ws.readyState === WS_OPEN) ws.send(json);
    }
  }
}

function addToRoom(ws, agent) {
  removeFromRoom(ws);
  const room = getOrCreateRoom(agent);
  room.clients.add(ws);
  ws.fastKenoAgent = agent;
  return room;
}

function removeFromRoom(ws) {
  const agent = ws.fastKenoAgent;
  if (!agent) return;
  const room = global.wsFastKenoRooms.get(agent);
  if (!room) return;
  room.clients.delete(ws);
  ws.fastKenoAgent = null;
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
    safeSend(ws, { type: "fastkeno:error", message: "Unauthorized" });
    return false;
  }
  return true;
}

/* ========================= EVENT + CASHIER ========================= */
async function UpdateFastKenoEventDraw(agent, AgentList) {
  const currentDate = getDate();
  const drawStr = (global.wsFastKenoDraw - 1).toString();
  const val = await eventModel.find({ agent, draw: drawStr, date: currentDate }).lean();
  if (val.length > 0) await eventModel.deleteMany({ agent, draw: drawStr, date: currentDate });
  const events = new eventModel({
    agent,
    gameType: "FASTKENO",
    draw: drawStr,
    winNumber: (global.wsFastKenoActiveAgents[agent] || []).toString(),
    date: currentDate,
    status: "Completed",
  });
  return await events.save();
}

async function updateFastKenoCashierReport(company, agent, ActiveCashier, ActivePlayer) {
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
                      game: "FastKeno",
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
function computeTicketState(t) {
  const currentDraw = Number(global.wsFastKenoDraw || 0);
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

function toAllBetItem(t) {
  const data0 = Array.isArray(t?.data) && t.data.length ? t.data[0] : null;
  const len = data0?.length != null ? data0.length : data0?.Numbers != null ? data0.Numbers : Array.isArray(data0?.mode) ? data0.mode.length : Array.isArray(data0) ? data0.length : null;
  const picks = Array.isArray(data0?.length) ? data0.length : Array.isArray(data0?.mode) ? data0.mode : Array.isArray(data0?.Numbers) ? data0.Numbers : Array.isArray(t?.numbers) ? t.numbers : [];
  return {
    id: String(t._id),
    draw: String(t.gameID || ""),
    time: String(t.placedOn || ""),
    player: maskPhone(t.player || ""),
    stake: Number(t.stake || 0),
    pickCount: typeof len === "number" ? len : Array.isArray(picks) ? picks.length : 0,
    picks: Array.isArray(picks) ? picks.slice(0, 7) : [],
    state: computeTicketState(t),
    totalWin: Number(t?.TotalWin || 0),
    data: Array.isArray(t.data) ? t.data : [],
    Win: Array.isArray(t.Win) ? t.Win : [],
  };
}

async function queryLastBetsForAgent({ agent, date, limit = 20 }) {
  const tickets = await TicketModel.find({ game: "FastKeno", agent, Date: date, canceledBy: "", redeemedBy: "" }, { _id: 1, gameID: 1, placedOn: 1, player: 1, stake: 1, data: 1, Win: 1, TotalWin: 1, Unclaimed: 1 })
    .sort({ _id: -1 })
    .limit(limit)
    .lean();
  return tickets.map(toAllBetItem);
}

async function queryTopWinnersToday({ agent, date, limit = 20 }) {
  const tickets = await TicketModel.find(
    {
      game: "FastKeno",
      agent,
      Date: date,
      TotalWin: { $gt: 0 },
      canceledBy: "",
      redeemedBy: "",
    },
    { _id: 1, gameID: 1, placedOn: 1, player: 1, stake: 1, data: 1, Win: 1, TotalWin: 1, Unclaimed: 1 }
  )
    .sort({ TotalWin: -1, _id: -1 })
    .limit(limit)
    .lean();
  return tickets.map(toAllBetItem);
}

async function pushAllBetsSnapshot(agent) {
  try {
    const date = getDate();
    const room = getOrCreateRoom(agent);
    const items = await queryLastBetsForAgent({ agent, date, limit: 20 });
    broadcast(room, { type: "fastkeno:allBets", date, items, push: true });
  } catch (e) {
    dlog("pushAllBetsSnapshot error:", e?.message || e);
  }
}

/* ========================= WIN UPDATE ========================= */
async function UpdateWinTickets(Tickets, company, agent, odds, AgentList) {
  let ActiveCashier = {};
  let ActivePlayer = {};
  let updatePromises = [];
  try {
    await UpdateFastKenoEventDraw(agent, AgentList);
  } catch (e) {
    console.error(`UpdateFastKenoEventDraw failed for ${agent}:`, e);
  }
  for (const ticket of Tickets) {
    let totalWin = 0;
    const win = [];
    for (const numbers of ticket.data || []) {
      const length = numbers.length;
      let odd = 0;
      if (isString(length)) {
        const res = analyzeNumbers(global.wsFastKenoActiveAgents[agent] || []);
        if (res === length) odd = length === "HEADS" || length === "TAILS" ? 2 : 4;
        win.push({
          id: ticket._id,
          FastKenoDraw: global.wsFastKenoDraw - 1,
          stake: Math.abs(numbers.stake),
          time: ticket.placedOn,
          odd,
          Numbers: length,
          WinJackpotNumber: res,
          Win: res === length ? length : "",
          BetWin: Math.abs(odd * numbers.stake),
          spinGroup: "",
        });
        totalWin += Math.abs(odd * parseInt(numbers.stake, 10));
      } else {
        const jackpot = global.wsFastKenoActiveAgents[agent] || [];
        const intersection = length.filter((el) => jackpot.includes(el));
        odd = odds[length.length]?.[intersection.length] || 0;
        win.push({
          id: ticket._id,
          FastKenoDraw: global.wsFastKenoDraw - 1,
          stake: Math.abs(numbers.stake),
          time: ticket.placedOn,
          odd,
          Numbers: length,
          WinJackpotNumber: jackpot,
          Win: intersection.length > 0 ? intersection : [],
          BetWin: Math.abs(odd * numbers.stake),
          spinGroup: "",
        });
        totalWin += Math.abs(odd * parseInt(numbers.stake, 10));
      }
    }
    if (!ticket.player) {
      const key = ticket.placedBy;
      if (ActiveCashier[key]) {
        ActiveCashier[key][1] += totalWin;
        if (totalWin > 0) ActiveCashier[key][2] += 1;
      } else {
        ActiveCashier[key] = [0, totalWin, totalWin > 0 ? 1 : 0];
      }
    } else {
      const key = ticket.player;
      if (ActivePlayer[key]) {
        ActivePlayer[key][1] += totalWin;
        if (totalWin > 0) ActivePlayer[key][2] += 1;
      } else {
        ActivePlayer[key] = [0, totalWin, totalWin > 0 ? 1 : 0];
      }
    }
    updatePromises.push(TicketModel.findOneAndUpdate({ _id: ticket._id }, { $set: { Unclaimed: totalWin, TotalWin: totalWin, Win: win } }));
  }
  const results = await Promise.allSettled(updatePromises);
  results.forEach((r) => {
    if (r.status === "rejected") console.error("Ticket update failed:", r.reason);
  });
  await updateFastKenoCashierReport(company, agent, ActiveCashier, ActivePlayer);
  const room = getOrCreateRoom(agent);
  const winNumbers = (global.wsFastKenoActiveAgents[agent] || []).slice().sort((a, b) => a - b);
  const analysis = analyzeNumbers(global.wsFastKenoActiveAgents[agent] || []);
  broadcast(room, { type: "fastkeno:drawResult", draw: global.wsFastKenoDraw - 1, winNumbers, analysis });
  await pushAllBetsSnapshot(agent);
  try {
    for (const ws of room.clients) {
      if (ws.readyState !== WS_OPEN) continue;
      if (!ws.auth?.player || ws.auth?.agent !== agent) continue;
      const p = await PlayerModel.findOne({ phone: ws.auth.player, agentlist: { $in: [agent] } }, { money: 1 }).lean();
      safeSend(ws, { type: "fastkeno:wallet", money: p?.money || [] });
    }
  } catch {}
}

/* ========================= RISK CHECKER ========================= */
/**
 * ✅ IMPORTANT: This function can be heavy.
 * To reduce main-loop blocking, we occasionally yield back to event loop.
 */
async function riskChecker() {
  let cashierPlayers = {};
  let numerofPlayers = {};
  let clusterTicket = {};
  global.wsFastKenoActiveAgents = {};
  const agentMap = {};
  const playerMap = {};
  const placedByMap = {};
  const AgentSet = new Set();
  const ShopPlayerSet = new Set();
  const OnlinePlayerSet = new Set();
  const drawStr = (global.wsFastKenoDraw - 1).toString();
  const today = getDate();

  const tickets = await TicketModel.find({
    game: "FastKeno",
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

  if (AgentList.length > 0) {
    global.wsFastKenoActiveAgents["NoTicket"] = RandomUniqueNum(80, 20);
    try {
      await UpdateFastKenoEventDraw("NoTicket", AgentList);
    } catch {}

    for (let ai = 0; ai < AgentList.length; ai++) {
      const Agent = AgentList[ai];

      // ✅ yield occasionally
      if (ai % 2 === 0) await new Promise((r) => setImmediate(r));

      const matchConditions = [{ agent: Agent }, { Date: today }];
      const aggregationPipeline = [{ $match: { $and: matchConditions } }, { $group: { _id: null, playerStake: { $sum: "$Stake" }, playerNetBalance: { $sum: "$UnclaimedAmount" } } }];
      const aggregationPipeline2 = [{ $match: { $and: matchConditions } }, { $group: { _id: null, cashierStake: { $sum: "$Stake" }, cashierNetBalance: { $sum: "$NetBalance" } } }];

      const [agentConfig, agentReportToday, cashiertReportToday] = await Promise.all([AdminModel.findOne({ username: Agent }).lean(), PlayerportModel.aggregate(aggregationPipeline), CashierReportModel.aggregate(aggregationPipeline2)]);
      if (!agentConfig) continue;

      const Odds = oddTypeSelection("kiron");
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
        // ✅ yield occasionally
        if (index % 4 === 0) await new Promise((r) => setImmediate(r));

        let totalWin = 0;
        let totalBet = 0;
        const testJackpotResult = RandomUniqueNum(80, 20);

        if (clusterTicket[Agent]?.length) {
          clusterTicket[Agent].forEach((numbers) => {
            let odd = 0;
            const length = numbers.length;
            if (isString(length)) {
              if (analyzeNumbers(testJackpotResult) === length) odd = length === "HEADS" || length === "TAILS" ? 2 : 4;
            } else {
              const intersection = length.filter((el) => testJackpotResult.includes(el));
              odd = Odds[length.length]?.[intersection.length] || 0;
            }
            totalWin += odd * parseInt(numbers.stake, 10);
            totalBet += parseInt(numbers.stake, 10);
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
        else if (totalBet <= 150) baseBetLevel = 4500;
        else if (totalBet <= 200) baseBetLevel = 6000;
        else if (totalBet <= 300) baseBetLevel = 8000;
        else if (totalBet <= 600) baseBetLevel = 12000;
        else baseBetLevel = 25000;

        let betLevel = totalBet + baseBetLevel + Bonus;
        if (AV > 300) betLevel = totalBet + 300;
        else if (Bonus < 0) {
          if (parseInt(baseBetLevel / 2, 10) + Bonus < 1000) {
            betLevel = totalPlayers > 10 ? totalBet + 750 : totalBet + 150;
          } else {
            betLevel = totalPlayers > 10 ? parseInt(baseBetLevel / 2, 10) : parseInt(baseBetLevel / 4, 10);
          }
        }
        if (totalPlayers < 5 && Bonus > 0) betLevel = totalBet + parseInt(baseBetLevel / 2, 10) + Bonus;
        if (OnlinePlayerstList.length < 8 && ShopPlayerstList.length === 0) betLevel = totalBet + 2 * parseInt(totalBet, 10);
        if (agentConfig?.YesterdayBonus >= agentConfig?.KenoNet && agentConfig?.Net != ActualNet && OnlinePlayerstList.length === 0) {
          betLevel += agentConfig.YesterdayBonus - Bonus;
        }

        if (totalWin <= betLevel) {
          global.wsFastKenoActiveAgents[Agent] = testJackpotResult;
          await UpdateWinTickets(groupedByAgent[Agent] || [], agentConfig.company, Agent, Odds, AgentList);
          break;
        }

        if (totalWin < minTotalWin) {
          minTotalWin = totalWin;
          bestResult = testJackpotResult;
        }

        if (index === 19 && bestResult) {
          global.wsFastKenoActiveAgents[Agent] = bestResult;
          await UpdateWinTickets(groupedByAgent[Agent] || [], agentConfig.company, Agent, Odds, AgentList);
        }
      }
    }
  } else {
    global.wsFastKenoActiveAgents["NoTicket"] = RandomUniqueNum(80, 20);
    try {
      await UpdateFastKenoEventDraw("NoTicket", []);
    } catch {}
  }
}

/* ========================= TIMER (✅ STABLE END-AT) ========================= */
/**
 * Your old math was effectively: cyclePos = totalSecondsOfDay % 120
 * - Open betting for last 60s of the 120s cycle (remaining < 60)
 * - Close betting for first 60s; when switching open->closed, increment draw and run riskChecker
 *
 * ✅ New approach:
 * - Keep same schedule, but compute a stable "endAtServerMs" for the OPEN phase.
 * - Broadcast endAtServerMs so client can count locally even if server skips ticks.
 */
const ROUND_SEC = 120;
const OPEN_SEC = 60;

function computeCycleInfo(nowDate) {
  const totalSecondsOfDay = nowDate.getHours() * 3600 + nowDate.getMinutes() * 60 + nowDate.getSeconds();
  const cyclePos = totalSecondsOfDay % ROUND_SEC; // 0..119
  const remaining = ROUND_SEC - cyclePos; // 120..1
  const isOpen = remaining <= OPEN_SEC; // last 59..1 seconds
  return { cyclePos, remaining, isOpen };
}

function broadcastStateTick() {
  const nowMs = Date.now();
  const countdownSec = Math.max(0, Math.floor(Number(global.wsFastKenoTime) || 0));

  const endAtServerMs =
    global.wsFastIsBettingAllowed && countdownSec > 0 && Number.isFinite(global.wsFastRoundEndAtMs) && global.wsFastRoundEndAtMs > 0
      ? global.wsFastRoundEndAtMs
      : nowMs;

  const payload = {
    type: "fastkeno:state",
    draw: global.wsFastKenoDraw,
    formatted: formatMMSS(countdownSec),
    isBettingAllowed: !!global.wsFastIsBettingAllowed,
    countdown: countdownSec,
    bettingAllowed: !!global.wsFastIsBettingAllowed,
    jackpotReady: !!global.wsFastIsJackpotReady,
    serverTimeMs: nowMs,
    serverTzOffsetMin: new Date().getTimezoneOffset(),
    endAtServerMs,
    tickId: nowMs,
  };
  broadcastAll(payload);
}

function wsFastKenoTimer() {
  setInterval(() => {
    const now = new Date();
    const nowMs = Date.now();

    // optional debug: event loop lag
    const last = Number(global.wsFastLastTickMs || 0);
    if (last) {
      const lag = nowMs - last - 1000;
      if (fastKenoDebugEnabled && lag > 200) dlog("tick lag(ms):", Math.round(lag));
    }
    global.wsFastLastTickMs = nowMs;

    const { remaining, isOpen } = computeCycleInfo(now);

    if (isOpen) {
      // ✅ OPEN phase: stable end-at timestamp (server clock)
      global.wsFastJackpotState = true;
      global.wsFastKenoTime = Math.floor(remaining);
      global.wsFastIsTheSystemSterted = true;
      global.wsFastIsBettingAllowed = true;
      global.wsFastIsJackpotReady = false;

      // stable end timestamp for the open window (remaining seconds)
      global.wsFastRoundEndAtMs = nowMs + Math.floor(remaining) * 1000;
    } else {
      // ✅ CLOSED phase
      global.wsFastKenoTime = 0;
      global.wsFastIsBettingAllowed = false;
      global.wsFastRoundEndAtMs = nowMs;

      // Transition open -> closed (do this only once)
      if (global.wsFastJackpotState && global.wsFastIsTheSystemSterted) {
        global.wsFastJackpotState = false;
        global.wsFastKenoDraw++;
        global.wsFastIsJackpotReady = true;
        try {
          saveWsFastKenoDraw();
        } catch {}

        // ✅ run riskChecker without blocking current tick as much as possible
        setImmediate(() => {
          riskChecker().catch((e) => console.error("riskChecker:", e));
        });
      } else {
        global.wsFastKenoClusterTicket = {};
        global.wsFastKenoAgentList = [];
        global.wsFastKenoTotalBet = {};
      }
    }

    broadcastStateTick();
  }, 1000);
}

/* ========================= BETTING ========================= */
async function createFastKenoTicketOnline({ company, agent, player, data: bets, shopName }) {
  const stake = (bets || []).reduce((sum, b) => sum + Number(b.stake || 0), 0);
  if (stake <= 0) throw new Error("Invalid stake");
  const date = getDate();
  const moneyKey = `money.0.${agent}`;
  let session = null;
  const isReplicaSet = mongoose.connection.readyState === 1 && mongoose.connection.client?.topology?.s?.replicaSet !== undefined;
  try {
    if (isReplicaSet) session = await mongoose.startSession();
    if (session) session.startTransaction();
    const updatePlayer = await PlayerModel.findOneAndUpdate({ phone: player, agentlist: { $in: [agent] }, [moneyKey]: { $gte: stake } }, { $inc: { [moneyKey]: -stake } }, { session, new: true, projection: { money: 1 } });
    if (!updatePlayer) throw new Error("Insufficient balance");
    const balanceAfter = Number(updatePlayer.money?.[0]?.[agent] || 0);
    const ticket = new TicketModel({
      company,
      agent,
      player,
      game: "FastKeno",
      gameID: global.wsFastKenoDraw.toString(),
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
    });
    const savedTicket = await ticket.save(session ? { session } : {});
    await PlayerportModel.findOneAndUpdate({ company, agent, player, Date: date }, { $inc: { tickets: 1, Stake: stake, GGR: stake, NetBalance: stake } }, { upsert: true, session });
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
                game: "FastKeno",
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
  if (agent !== ws.auth.agent || player !== ws.auth.player) {
    return safeSend(ws, { type: "fastkeno:error", message: "Join mismatch" });
  }
  const agentDoc = await AdminModel.findOne({ username: agent }).lean();
  if (!agentDoc || !agentDoc.OnlineShop) {
    return safeSend(ws, { type: "fastkeno:error", message: "Invalid agent or no online shop" });
  }
  const room = addToRoom(ws, agent);
  room.shopName = agentDoc.OnlineShop;

  safeSend(ws, { type: "fastkeno:joined", draw: global.wsFastKenoDraw, company, agent, player });

  const nowMs = Date.now();
  const countdownSec = Math.max(0, Math.floor(Number(global.wsFastKenoTime) || 0));
  const endAtServerMs =
    global.wsFastIsBettingAllowed && countdownSec > 0 && Number.isFinite(global.wsFastRoundEndAtMs) && global.wsFastRoundEndAtMs > 0 ? global.wsFastRoundEndAtMs : nowMs;

  safeSend(ws, {
    type: "fastkeno:state",
    draw: global.wsFastKenoDraw,
    formatted: formatMMSS(countdownSec),
    isBettingAllowed: !!global.wsFastIsBettingAllowed,
    countdown: countdownSec,
    jackpotReady: !!global.wsFastIsJackpotReady,
    serverTimeMs: nowMs,
    serverTzOffsetMin: new Date().getTimezoneOffset(),
    endAtServerMs,
    tickId: nowMs,
  });
}

function handleGetState(ws) {
  const nowMs = Date.now();
  const countdownSec = Math.max(0, Math.floor(Number(global.wsFastKenoTime) || 0));
  const endAtServerMs =
    global.wsFastIsBettingAllowed && countdownSec > 0 && Number.isFinite(global.wsFastRoundEndAtMs) && global.wsFastRoundEndAtMs > 0 ? global.wsFastRoundEndAtMs : nowMs;

  safeSend(ws, {
    type: "fastkeno:state",
    draw: global.wsFastKenoDraw,
    formatted: formatMMSS(countdownSec),
    isBettingAllowed: !!global.wsFastIsBettingAllowed,
    countdown: countdownSec,
    jackpotReady: !!global.wsFastIsJackpotReady,
    serverTimeMs: nowMs,
    serverTzOffsetMin: new Date().getTimezoneOffset(),
    endAtServerMs,
    tickId: nowMs,
  });
}

async function handleGetWallet(ws) {
  if (!requirePlayerAuth(ws)) return;
  const agent = ws.auth.agent;
  const player = ws.auth.player;
  const p = await PlayerModel.findOne({ phone: player, agentlist: { $in: [agent] } }, { money: 1 }).lean();
  safeSend(ws, { type: "fastkeno:wallet", money: p?.money || [] });
}

async function handleGetJackpot(ws) {
  if (!requirePlayerAuth(ws)) return;
  const agent = ws.auth.agent;
  const numbers = Array.isArray(global.wsFastKenoActiveAgents?.[agent])
    ? global.wsFastKenoActiveAgents[agent]
    : Array.isArray(global.wsFastKenoActiveAgents?.["NoTicket"])
      ? global.wsFastKenoActiveAgents["NoTicket"]
      : [];
  safeSend(ws, {
    type: "fastkeno:jackpot",
    draw: global.wsFastKenoDraw - 1,
    numbers: numbers.slice(0, 20),
    analysis: analyzeNumbers(numbers || []),
  });
}

function normalizeBetsFromTicket(ticket) {
  const arr = Array.isArray(ticket?.data) ? ticket.data : Array.isArray(ticket?.bets) ? ticket.bets : [];
  const bets = arr.map((b) => {
    const stake = Number(b?.stake || 0);
    const odd = Number(b?.odd || 0);
    const length = b?.length != null ? b.length : b?.Numbers != null ? b.Numbers : b?.numbers != null ? b.numbers : b?.pick != null ? b.pick : null;
    return {
      suborder: Number(b?.suborder || 1),
      stake,
      odd,
      mode: b?.mode,
      length,
      time: String(b?.time || ""),
    };
  });
  return bets.filter((b) => Number.isFinite(b.stake) && b.stake > 0 && b.length != null);
}

async function handlePlaceTicket(ws, msg) {
  if (!requirePlayerAuth(ws)) return;
  if (!global.wsFastIsBettingAllowed) return safeSend(ws, { type: "fastkeno:ticketAck", ok: false, message: "Betting closed" });
  const ticket = msg?.ticket;
  if (!ticket || typeof ticket !== "object") return safeSend(ws, { type: "fastkeno:ticketAck", ok: false, message: "Invalid ticket" });
  const agent = ws.auth.agent;
  const player = ws.auth.player;
  const company = ws.auth.company;
  const agentDoc = await AdminModel.findOne({ username: agent }).lean();
  if (!agentDoc || !agentDoc.OnlineShop) return safeSend(ws, { type: "fastkeno:ticketAck", ok: false, message: "Invalid agent" });
  const bets = normalizeBetsFromTicket(ticket);
  if (!bets.length) return safeSend(ws, { type: "fastkeno:ticketAck", ok: false, message: "Invalid bets" });

  try {
    const { ticket: savedTicket, balance, money } = await createFastKenoTicketOnline({ company, agent, player, data: bets, shopName: agentDoc.OnlineShop });
    safeSend(ws, { type: "fastkeno:ticketAck", ok: true, ticketId: savedTicket._id, balance });
    safeSend(ws, { type: "fastkeno:wallet", money: money || [] });
    const room = getOrCreateRoom(agent);
    broadcast(room, { type: "fastkeno:allBets:update", item: toAllBetItem(savedTicket) });
    pushAllBetsSnapshot(agent).catch(() => {});
  } catch (e) {
    safeSend(ws, { type: "fastkeno:ticketAck", ok: false, message: e?.message || "Bet failed" });
  }
}

async function handleGetPreviewTickets(ws, msg) {
  if (!requirePlayerAuth(ws)) return;
  const reqId = String(msg?.reqId || "");
  const agent = ws.auth.agent;
  const player = ws.auth.player;
  const d = msg?.draw;
  const drawNum = typeof d === "number" ? d : d != null ? parseInt(String(d), 10) : NaN;
  const drawStr = Number.isFinite(drawNum) ? String(drawNum) : String(global.wsFastKenoDraw - 1);
  const today = getDate();
  try {
    const tickets = await TicketModel.find({ game: "FastKeno", agent, player, Date: today, gameID: drawStr }, {})
      .sort({ _id: -1 })
      .limit(50)
      .lean();
    safeSend(ws, { type: "fastkeno:previewTickets", reqId, tickets });
    const normalized = tickets.map((t) => ({
      id: String(t._id),
      draw: String(t.gameID || ""),
      placedOn: String(t.placedOn || ""),
      stake: Number(t.stake || 0),
      data: Array.isArray(t.data) ? t.data : [],
      Win: Array.isArray(t.Win) ? t.Win : [],
      TotalWin: Number(t.TotalWin || 0),
      Unclaimed: Number(t.Unclaimed || 0),
      state: computeTicketState(t),
    }));
    safeSend(ws, { type: "fastkeno:previewTicketsNormalized", reqId, tickets: normalized });
  } catch (e) {
    safeSend(ws, { type: "fastkeno:error", reqId, message: e?.message || "Failed to load preview tickets" });
  }
}

async function handleGetTicketHistory(ws, msg) {
  if (!requirePlayerAuth(ws)) return;
  const reqId = String(msg?.reqId || "");
  const limit = Math.max(1, Math.min(100, parseInt(String(msg?.limit ?? 30), 10) || 30));
  const date = String(msg?.date || getDate());
  const agent = ws.auth.agent;
  const player = ws.auth.player;
  try {
    const tickets = await TicketModel.find({ game: "FastKeno", agent, player, Date: date }, {})
      .sort({ _id: -1 })
      .limit(limit)
      .lean();
    safeSend(ws, { type: "fastkeno:ticketHistory", reqId, tickets });
    const normalized = tickets.map((t) => ({
      id: String(t._id),
      draw: String(t.gameID || ""),
      placedOn: String(t.placedOn || ""),
      stake: Number(t.stake || 0),
      data: Array.isArray(t.data) ? t.data : [],
      Win: Array.isArray(t.Win) ? t.Win : [],
      TotalWin: Number(t.TotalWin || 0),
      Unclaimed: Number(t.Unclaimed || 0),
      state: computeTicketState(t),
    }));
    safeSend(ws, { type: "fastkeno:ticketHistoryNormalized", reqId, tickets: normalized });
  } catch (e) {
    safeSend(ws, { type: "fastkeno:error", reqId, message: e?.message || "Failed to load ticket history" });
  }
}

async function handleGetAllBets(ws, msg) {
  if (!requirePlayerAuth(ws)) return;
  const reqId = String(msg?.reqId || "");
  const agent = ws.auth.agent;
  const date = String(msg?.date || getDate());
  const limit = Math.max(1, Math.min(200, parseInt(String(msg?.limit ?? 20), 10) || 20));
  try {
    const items = await queryLastBetsForAgent({ agent, date, limit });
    safeSend(ws, { type: "fastkeno:allBets", reqId, date, items });
  } catch (e) {
    safeSend(ws, { type: "fastkeno:error", reqId, message: e?.message || "Failed to load all bets" });
  }
}

async function handleGetTopWinners(ws, msg) {
  if (!requirePlayerAuth(ws)) return;
  const reqId = String(msg?.reqId || "");
  const agent = ws.auth.agent;
  const date = String(msg?.date || getDate());
  const limit = Math.max(1, Math.min(20, parseInt(String(msg?.limit ?? 20), 10) || 20));
  try {
    const items = await queryTopWinnersToday({ agent, date, limit });
    safeSend(ws, { type: "fastkeno:topWinners", reqId, date, items });
  } catch (e) {
    safeSend(ws, { type: "fastkeno:error", reqId, message: e?.message || "Failed to load top winners" });
  }
}

/* ========================= EXPORT ========================= */
function createFastKenoNamespace() {
  const wss = new WebSocketServer({ noServer: true });
  if (!global.wsFastKenoStarted) {
    global.wsFastKenoStarted = true;
    loadWsFastKenoDraw();
    wsFastKenoTimer();
  }
  wss.on("connection", (ws, req) => {
    ws._connId = ++global.wsFastKenoConnSeq;
    let token = null;
    try {
      const u = new URL(req.url, "http://localhost");
      token = u.searchParams.get("token");
    } catch {}
    if (token) {
      const payload = verifyAuthToken(normalizeTokenString(token));
      ws.auth = normalizeAuthPayload(payload);
    }
    ws.on("message", async (raw) => {
      if (!rateLimitOk(ws)) return ws.close(1013, "Rate limit");
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        return safeSend(ws, { type: "fastkeno:error", message: "Invalid JSON" });
      }
      const msgToken = readTokenFromMsg(msg);
      if (msgToken) {
        const payload = verifyAuthToken(msgToken);
        const auth = normalizeAuthPayload(payload);
        if (auth) ws.auth = auth;
      }
      switch (msg.type) {
        case "fastkeno:join":
          await handleJoin(ws, msg);
          break;
        case "fastkeno:getState":
          handleGetState(ws);
          break;
        case "fastkeno:getWallet":
          await handleGetWallet(ws);
          break;
        case "fastkeno:getJackpot":
          await handleGetJackpot(ws);
          break;
        case "fastkeno:placeTicket":
          await handlePlaceTicket(ws, msg);
          break;
        case "fastkeno:getPreviewTickets":
          await handleGetPreviewTickets(ws, msg);
          break;
        case "fastkeno:getTicketHistory":
          await handleGetTicketHistory(ws, msg);
          break;
        case "fastkeno:getAllBets":
          await handleGetAllBets(ws, msg);
          break;
        case "fastkeno:getTopWinners":
          await handleGetTopWinners(ws, msg);
          break;
        case "fastkeno:ping":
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

module.exports = { createFastKenoNamespace };