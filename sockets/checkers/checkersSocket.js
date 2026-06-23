"use strict";

// Checkers WS backend (stake rooms + matchmaking + game logic + tickets)

const { WebSocketServer } = require("ws");
const moment = require("moment");

const Ticket = require("../../models/TicketModel");
const Shop = require("../../models/shopModel");
const Player = require("../../models/playerModel");
const PlayerReport = require("../../models/playerportModel");
const AdminModel = require("../../models/adminModel");

// --- JWT auth (same spirit as bingoSocket) ---
let jwt = null;
try { jwt = require("jsonwebtoken"); } catch { jwt = null; }

const CHECKERS_REQUIRE_AUTH =
  process.env.CHECKERS_REQUIRE_AUTH == null ? true : String(process.env.CHECKERS_REQUIRE_AUTH) === "true";

function getJwtSecret() {
  const s = process.env.JWT_SECRET;
  if (!s) throw new Error("JWT_SECRET not set");
  return s;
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

function verifyAuthToken(token) {
  if (!token) return null;
  if (!jwt) throw new Error("jsonwebtoken not installed");
  return jwt.verify(token, getJwtSecret(), { algorithms: ["HS256"] });
}

function normalizeAuthPayload(payload) {
  if (!payload || typeof payload !== "object") return null;
  const agent = payload.agent || payload.username || null;
  const player = payload.phone || payload.player || null;
  const company = payload.company || null;
  if (!agent || !player) return null;
  return { agent: String(agent), player: String(player), company };
}

const WS_OPEN = 1;

function safeSend(ws, obj) {
  try {
    if (ws && ws.readyState === WS_OPEN) ws.send(JSON.stringify(obj));
  } catch (err) {
    // swallow
  }
}

function requirePlayerAuth(ws) {
  if (!CHECKERS_REQUIRE_AUTH) return true;
  if (ws?.auth?.agent && ws?.auth?.player) return true;
  safeSend(ws, { type: "error", message: "Unauthorized (missing/invalid token)" });
  return false;
}

function assertIdentity(ws, agent, player) {
  if (!CHECKERS_REQUIRE_AUTH) return true;
  if (!requirePlayerAuth(ws)) return false;
  if (String(agent) !== String(ws.auth.agent) || String(player) !== String(ws.auth.player)) {
    safeSend(ws, { type: "error", message: "Unauthorized (identity mismatch)" });
    return false;
  }
  return true;
}

// --- time helpers ---
const getDate = () => moment().format("YYYY-MM-DD");
const getTime = () => moment().format("HH:mm:ss");

// --- stakes (similar to bingo lobby, but checkers doesn't need countdown) ---
const defaultStakes = (process.env.CHECKERS_STAKES || "10,20,30,50,100,300,500,1000")
  .split(",")
  .map(s => Number(String(s).trim()))
  .filter(n => Number.isFinite(n) && n > 0)
  .sort((a, b) => a - b);

// NEW: auto-forfeit timer if opponent stays offline
const CHECKERS_FORFEIT_AFTER_MS = Number(process.env.CHECKERS_FORFEIT_AFTER_MS || 60_000);

// --- in-memory state ---
let wssCheckers;

const rooms = {}; // roomKey -> { ... }
const playerIndex = new Map(); // `${agent}_${player}` -> { ws, roomKey, matchId }

function getRoomKey(agent, stake) {
  return `${agent}_${Number(stake)}`;
}

function createRoom(agent, stake, shop = null) {
  return {
    agent,
    stake: Number(stake),
    shop,
    clients: new Set(),
    players: new Map(), // player -> { ws, online, paired, matchId, lastSeen, pairingInProgress, offlineSince }
    matches: new Map(),
    drawNumber: 1,
    // NEW: pairing lock to prevent double matches/double deductions
    _pairLock: false,
  };
}

function getRoom(roomKey) {
  return rooms[roomKey];
}

function upsertRoom(agent, stake, shop) {
  const key = getRoomKey(agent, stake);
  if (!rooms[key]) rooms[key] = createRoom(agent, stake, shop || null);
  if (shop && !rooms[key].shop) rooms[key].shop = shop;
  return rooms[key];
}

function nowMs() {
  return Date.now();
}

function pruneDeadClients(room) {
  if (!room?.clients) return;
  for (const ws of room.clients.values()) {
    if (!ws || ws.readyState !== WS_OPEN) room.clients.delete(ws);
  }
}

function broadcastToRoom(roomKey, obj) {
  const room = getRoom(roomKey);
  if (!room) return;
  pruneDeadClients(room);

  const json = JSON.stringify(obj);
  const sent = new Set();

  // Primary: room clients
  for (const ws of room.clients.values()) {
    if (!ws || ws.readyState !== WS_OPEN) continue;
    if (sent.has(ws)) continue;
    sent.add(ws);
    try { ws.send(json); } catch {}
  }

  // Fallback: indexed sockets in same room (deduped)
  for (const st of playerIndex.values()) {
    const ws = st?.ws;
    if (st?.roomKey !== roomKey || !ws || ws.readyState !== WS_OPEN) continue;
    if (sent.has(ws)) continue;
    sent.add(ws);
    try { ws.send(json); } catch {}
  }
}

function listOnlinePlayersPayload(room, requestingPlayer) {
  const items = [];
  for (const [player, ps] of room.players.entries()) {
    if (!ps?.online) continue;
    items.push({
      player,
      paired: !!ps.paired,
      matchId: ps.matchId || null,
      isYou: requestingPlayer ? String(player) === String(requestingPlayer) : false,
    });
  }
  items.sort((a, b) => (a.paired === b.paired ? a.player.localeCompare(b.player) : (a.paired ? 1 : -1)));
  return items;
}

async function getCheckersSetting(agent, shopName) {
  // Prefer CheckersSetting, fallback to BingoSetting, default edge=0
  let shopDoc = null;
  try {
    if (shopName) shopDoc = await Shop.findOne({ agent, shopName }).lean();
    if (!shopDoc) shopDoc = await Shop.findOne({ agent }).lean();
  } catch {}
  if (!shopDoc) return { shopEdge: 0 };

  const cs =
    shopDoc.CheckersSetting instanceof Map
      ? Object.fromEntries(shopDoc.CheckersSetting)
      : shopDoc.CheckersSetting || null;

  const bs =
    shopDoc.BingoSetting instanceof Map
      ? Object.fromEntries(shopDoc.BingoSetting)
      : shopDoc.BingoSetting || null;

  const edgeRaw = cs?.shopEdgePercent ?? cs?.shopEdge ?? bs?.shopEdgePercent ?? bs?.shopEdge ?? 0;
  return { shopEdge: Number(edgeRaw) || 0 };
}

// --- money + ticket processing (one match => two tickets) ---
async function createCheckersMatchTickets({ company, agent, shopName, stake, players2, gameID }) {
  // players2: [{player, color}] length=2
  const date = getDate();
  const placedOn = `${date} ${getTime()}`;

  // 1) deduct stake from both (rollback on failure)
  const moneyKey = `money.0.${agent}`;

  async function deduct(phone) {
    return Player.findOneAndUpdate(
      { agent, phone, [moneyKey]: { $gte: stake } },
      { $inc: { [moneyKey]: -stake } },
      { new: true }
    );
  }

  const pA = players2[0].player;
  const pB = players2[1].player;

  const docA = await deduct(pA);
  if (!docA) throw new Error(`Not enough money or player not found: ${pA}`);

  const docB = await deduct(pB);
  if (!docB) {
    await Player.updateOne({ agent, phone: pA }, { $inc: { [moneyKey]: stake } });
    throw new Error(`Not enough money or player not found: ${pB}`);
  }

  const ticketBase = {
    company,
    agent,
    shopName,
    game: "Checkers",
    type: "Placed",
    gameID: String(gameID || 1),
    placedOn,
    Date: date,
    stake,
    bet: stake,
    Payout: 0,
    Unclaimed: 0,
    Revoked: 0,
    TotalWin: 0,
    Win: [],
  };

  // NEW: rollback safety if ticket save fails after deductions
  let ticketA = null;
  try {
    ticketA = await new Ticket({
      ...ticketBase,
      player: pA,
      order: null,
      data: [{ stake, side: players2[0].color, opponent: pB }],
    }).save();

    const ticketB = await new Ticket({
      ...ticketBase,
      player: pB,
      order: null,
      data: [{ stake, side: players2[1].color, opponent: pA }],
    }).save();

    await Player.updateOne(
      { agent, phone: pA },
      {
        $push: {
          transaction: {
            $each: [{
              company,
              agent,
              shop: shopName || "",
              cashier: null,
              money: stake,
              prevBalance: (Number(docA?.money?.[0]?.[agent] || 0) + Number(stake || 0)),
              balance: Number(docA?.money?.[0]?.[agent] || 0),
              date,
              time: getTime(),
              state: "ticket",
              game: "Checkers",
              ticketId: ticketA._id,
            }],
            $slice: -30,
          },
        },
      }
    );

    await Player.updateOne(
      { agent, phone: pB },
      {
        $push: {
          transaction: {
            $each: [{
              company,
              agent,
              shop: shopName || "",
              cashier: null,
              money: stake,
              prevBalance: (Number(docB?.money?.[0]?.[agent] || 0) + Number(stake || 0)),
              balance: Number(docB?.money?.[0]?.[agent] || 0),
              date,
              time: getTime(),
              state: "ticket",
              game: "Checkers",
              ticketId: ticketB._id,
            }],
            $slice: -30,
          },
        },
      }
    );

    // reports only after both tickets exist
    await PlayerReport.findOneAndUpdate(
      { company, agent, player: pA, Date: date },
      { $inc: { tickets: 1, Stake: stake, GGR: stake, NetBalance: stake }, $setOnInsert: { shop: shopName, Cashier: null, state: "Normal" } },
      { upsert: true }
    );
    await PlayerReport.findOneAndUpdate(
      { company, agent, player: pB, Date: date },
      { $inc: { tickets: 1, Stake: stake, GGR: stake, NetBalance: stake }, $setOnInsert: { shop: shopName, Cashier: null, state: "Normal" } },
      { upsert: true }
    );

    const balA = docA?.money?.[0]?.[agent] || 0;
    const balB = docB?.money?.[0]?.[agent] || 0;
    return { ticketA, ticketB, balances: { [pA]: balA, [pB]: balB } };
  } catch (e) {
    // delete partial ticket, refund both
    try { if (ticketA?._id) await Ticket.deleteOne({ _id: ticketA._id }); } catch {}
    try { await Player.updateOne({ agent, phone: pA }, { $inc: { [moneyKey]: stake } }); } catch {}
    try { await Player.updateOne({ agent, phone: pB }, { $inc: { [moneyKey]: stake } }); } catch {}
    throw e;
  }
}

async function settleMatch({ match, winnerPlayer, reason }) {
  // winnerPlayer can be null for draw
  const { company, agent, shopName, stake, players2, ticketsByPlayer } = match; // NEW: include company
  const date = getDate();

  const { shopEdge } = await getCheckersSetting(agent, shopName);
  const totalCollected = stake * 2;

  if (!winnerPlayer) {
    const moneyKey = `money.0.${agent}`;
    for (const p of players2.map(x => x.player)) {
      await Player.updateOne({ agent, phone: p }, { $inc: { [moneyKey]: stake } });
      await PlayerReport.findOneAndUpdate(
        { company, agent, player: p, Date: date }, // FIX: include company
        { $inc: { tickets: -1, Stake: -stake, GGR: -stake, NetBalance: -stake } }, // FIX: also reverse tickets
        { upsert: true }
      );
    }
    await Ticket.updateMany(
      { _id: { $in: Object.values(ticketsByPlayer) } },
      { $set: { type: "Voided", Payout: 0, Win: [reason || "draw"], updatedAt: new Date() } }
    );
    return { payout: 0, winnerBalances: {} };
  }

  const payout = totalCollected - totalCollected * (Number(shopEdge) / 100);
  const loserPlayer = players2.map(x => x.player).find(p => String(p) !== String(winnerPlayer));

  // mark tickets
  await Ticket.updateOne(
    { _id: ticketsByPlayer[winnerPlayer] },
    { $set: { type: "Won", Payout: payout, Win: [reason || "win"], updatedAt: new Date() } }
  );
  await Ticket.updateOne(
    { _id: ticketsByPlayer[loserPlayer] },
    { $set: { type: "Lost", Payout: 0, Win: [], updatedAt: new Date() } }
  );

  // credit winner
  const moneyKey = `money.0.${agent}`;
  const winnerBefore = await Player.findOne({ agent, phone: winnerPlayer }).lean();
  const currentBalance = Number(winnerBefore?.money?.[0]?.[agent] || 0);
  const newBalance = currentBalance + payout;
  await Player.updateOne(
    { agent, phone: winnerPlayer },
    {
      $set: { [moneyKey]: newBalance },
      $push: {
        transaction: {
          $each: [{
            company: match.company,
            agent,
            shop: match.shopName || "",
            cashier: null,
            money: payout,
            prevBalance: currentBalance,
            balance: newBalance,
            date: getDate(),
            time: getTime(),
            state: "win",
            game: "Checkers",
            ticketId: ticketsByPlayer[winnerPlayer],
          }],
          $slice: -30,
        },
      },
    }
  );

  // update reports (winner unclaimed)
  await PlayerReport.findOneAndUpdate(
    { company, agent, player: winnerPlayer, Date: date }, // FIX: include company
    { $inc: { UnclaimedAmount: payout, UnclaimedCount: 1, GGR: -payout }, $setOnInsert: { shop: shopName || "", Cashier: null, state: "Normal" } },
    { upsert: true }
  );

  const newBal = newBalance;
  return { payout, winnerBalances: { [winnerPlayer]: newBal } };
}

// --- checkers game logic ---
function initialBoard() {
  // null or { c:'b'|'w', k:boolean }
  const b = Array.from({ length: 8 }, () => Array.from({ length: 8 }, () => null));

  // black on top rows (0..2) on dark squares (r+c odd)
  for (let r = 0; r <= 2; r++) {
    for (let c = 0; c < 8; c++) {
      if ((r + c) % 2 === 1) b[r][c] = { c: "b", k: false };
    }
  }
  // white on bottom rows (5..7)
  for (let r = 5; r <= 7; r++) {
    for (let c = 0; c < 8; c++) {
      if ((r + c) % 2 === 1) b[r][c] = { c: "w", k: false };
    }
  }
  return b;
}

function inBounds(r, c) {
  return r >= 0 && r < 8 && c >= 0 && c < 8;
}

function cloneBoard(board) {
  return board.map(row => row.map(cell => (cell ? { c: cell.c, k: !!cell.k } : null)));
}

function dirsFor(piece) {
  if (piece.k) return [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  // men move forward: black increases row, white decreases row
  return piece.c === "b" ? [[1, -1], [1, 1]] : [[-1, -1], [-1, 1]];
}

function getCapturesForPiece(board, r, c) {
  const piece = board?.[r]?.[c];
  if (!piece) return [];
  const out = [];

  // clearer: kings use 4-diagonal, men use forward-only
  const dirsUse = piece.k
    ? [[-1, -1], [-1, 1], [1, -1], [1, 1]]
    : dirsFor(piece);

  for (const [dr, dc] of dirsUse) {
    const r1 = r + dr, c1 = c + dc;
    const r2 = r + 2 * dr, c2 = c + 2 * dc;
    if (!inBounds(r2, c2)) continue;
    const mid = board[r1]?.[c1];
    const dst = board[r2]?.[c2];
    if (mid && mid.c !== piece.c && !dst) {
      out.push({ from: { r, c }, to: { r: r2, c: c2 }, cap: { r: r1, c: c1 } });
    }
  }
  return out;
}

function getAllCaptures(board, color) {
  const caps = [];
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (p && p.c === color) caps.push(...getCapturesForPiece(board, r, c));
    }
  }
  return caps;
}

function getSimpleMovesForPiece(board, r, c) {
  const piece = board?.[r]?.[c];
  if (!piece) return [];
  const out = [];
  const dirs = dirsFor(piece);
  for (const [dr, dc] of dirs) {
    const r1 = r + dr, c1 = c + dc;
    if (!inBounds(r1, c1)) continue;
    if (!board[r1][c1]) out.push({ from: { r, c }, to: { r: r1, c: c1 } });
  }
  return out;
}

function hasAnyLegalMove(board, color) {
  if (getAllCaptures(board, color).length > 0) return true;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (p && p.c === color && getSimpleMovesForPiece(board, r, c).length > 0) return true;
    }
  }
  return false;
}

function countPieces(board) {
  let b = 0, w = 0;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (!p) continue;
      if (p.c === "b") b++;
      else w++;
    }
  }
  return { b, w };
}

function maybeKing(piece, toR) {
  if (piece.k) return piece;
  if (piece.c === "b" && toR === 7) return { ...piece, k: true };
  if (piece.c === "w" && toR === 0) return { ...piece, k: true };
  return piece;
}

function applyMove(match, move) {
  // returns { ok, error?, nextTurnColor, board, forcedPiece?, captured? }
  const { board, turnColor, forced } = match;
  const from = move?.from, to = move?.to;
  if (!from || !to) return { ok: false, error: "Missing move coordinates" };
  if (!inBounds(from.r, from.c) || !inBounds(to.r, to.c)) return { ok: false, error: "Out of bounds" };

  const piece = board[from.r][from.c];
  if (!piece) return { ok: false, error: "No piece at from" };
  if (piece.c !== turnColor) return { ok: false, error: "Not your turn" };
  if (board[to.r][to.c]) return { ok: false, error: "Destination not empty" };

  if (forced && (from.r !== forced.r || from.c !== forced.c)) {
    return { ok: false, error: "Must continue capturing with the same piece" };
  }

  const dr = to.r - from.r;
  const dc = to.c - from.c;
  const absDr = Math.abs(dr);
  const absDc = Math.abs(dc);

  const mustCapture = getAllCaptures(board, turnColor).length > 0;

  // capture move
  if (absDr === 2 && absDc === 2) {
    const midR = from.r + dr / 2;
    const midC = from.c + dc / 2;
    const mid = board[midR][midC];
    if (!mid || mid.c === turnColor) return { ok: false, error: "No opponent to capture" };

    // men direction constraint
    if (!piece.k) {
      if (piece.c === "b" && dr !== 2) return { ok: false, error: "Illegal direction" };
      if (piece.c === "w" && dr !== -2) return { ok: false, error: "Illegal direction" };
    }

    // apply
    board[from.r][from.c] = null;
    board[midR][midC] = null;
    const moved = maybeKing({ ...piece }, to.r);
    board[to.r][to.c] = moved;

    // multi-capture check
    const furtherCaps = getCapturesForPiece(board, to.r, to.c);
    if (furtherCaps.length > 0) {
      match.forced = { r: to.r, c: to.c };
      return { ok: true, board, nextTurnColor: turnColor, forced: match.forced, captured: { r: midR, c: midC } };
    }

    match.forced = null;
    match.turnColor = turnColor === "b" ? "w" : "b";
    return { ok: true, board, nextTurnColor: match.turnColor, forced: null, captured: { r: midR, c: midC } };
  }

  // simple move
  if (absDr === 1 && absDc === 1) {
    if (mustCapture) return { ok: false, error: "Capture is mandatory" };

    // men direction constraint
    if (!piece.k) {
      if (piece.c === "b" && dr !== 1) return { ok: false, error: "Illegal direction" };
      if (piece.c === "w" && dr !== -1) return { ok: false, error: "Illegal direction" };
    }

    board[from.r][from.c] = null;
    board[to.r][to.c] = maybeKing({ ...piece }, to.r);

    match.forced = null;
    match.turnColor = turnColor === "b" ? "w" : "b";
    return { ok: true, board, nextTurnColor: match.turnColor, forced: null };
  }

  return { ok: false, error: "Illegal move distance" };
}

function computeWinnerIfAny(match) {
  const { board } = match;
  const counts = countPieces(board);
  if (counts.b === 0) return { winnerColor: "w", reason: "noPieces" };
  if (counts.w === 0) return { winnerColor: "b", reason: "noPieces" };

  const bHas = hasAnyLegalMove(board, "b");
  const wHas = hasAnyLegalMove(board, "w");
  if (!bHas) return { winnerColor: "w", reason: "noMoves" };
  if (!wHas) return { winnerColor: "b", reason: "noMoves" };

  return null;
}

// --- match + matchmaking ---
function makeMatchId(agent, stake) {
  return `CHK_${agent}_${stake}_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
}

function getPlayerWs(agent, player) {
  const idx = playerIndex.get(`${agent}_${player}`);
  return idx?.ws || null;
}

function attachPlayerToRoom(room, ws, player) {
  room.clients.add(ws);
  const ps = room.players.get(player) || {
    ws: null, online: false, paired: false, matchId: null, lastSeen: 0,
    pairingInProgress: false,
    offlineSince: null,
  };
  ps.ws = ws;
  ps.online = true;
  ps.offlineSince = null; // NEW: clear offline marker
  ps.lastSeen = nowMs();
  room.players.set(player, ps);
}

function detachPlayer(room, player) {
  const ps = room.players.get(player);
  if (!ps) return;
  ps.online = false;
  ps.ws = null;
  ps.offlineSince = ps.offlineSince ?? nowMs(); // NEW: mark offline start once
  ps.lastSeen = nowMs();
  room.players.set(player, ps);
}

function broadcastPlayers(roomKey) {
  const room = getRoom(roomKey);
  if (!room) return;
  broadcastToRoom(roomKey, {
    type: "onlinePlayers",
    stake: room.stake,
    players: listOnlinePlayersPayload(room),
  });
}

function buildSummary(agent) {
  const summary = {};
  for (const stake of defaultStakes) {
    const key = getRoomKey(agent, stake);
    const room = rooms[key];
    if (!room) {
      summary[stake] = { stake, online: 0, uncoupled: 0, paired: 0, matches: 0 };
      continue;
    }
    let online = 0, uncoupled = 0, paired = 0;
    for (const ps of room.players.values()) {
      if (!ps?.online) continue;
      online++;
      if (ps.paired) paired++;
      else uncoupled++;
    }
    summary[stake] = {
      stake,
      online,
      uncoupled,
      paired,
      matches: room.matches?.size || 0,
    };
  }
  return summary;
}

async function handleGetSummary(ws, data) {
  try {
    const agent = data?.agent || ws?.auth?.agent;
    if (!agent) return safeSend(ws, { type: "error", message: "Agent required" });

    // ensure rooms exist (optimized: no timers, just room objects)
    let shop = data?.shop || null;
    try {
      const agentDoc = await AdminModel.findOne({ username: agent }).lean();
      if (!shop) shop = agentDoc?.OnlineShop || null;
    } catch {}

    for (const stake of defaultStakes) upsertRoom(agent, stake, shop);

    safeSend(ws, { type: "roomSummary", agent, summary: buildSummary(agent), stakes: defaultStakes });
  } catch (err) {
    safeSend(ws, { type: "error", message: err.message || "Failed to get summary" });
  }
}

async function handleJoinQueue(ws, data) {
  try {
    if (!requirePlayerAuth(ws)) return;

    const agent = ws.auth.agent;
    const player = ws.auth.player;
    const stake = Number(data?.stake);
    if (!stake) return safeSend(ws, { type: "error", message: "Missing stake" });

    // shop from admin online shop (virtual)
    const agentDoc = await AdminModel.findOne({ username: agent }).lean();
    if (!agentDoc) return safeSend(ws, { type: "error", message: "Agent not found" });
    if (!agentDoc?.OnlineShop) return safeSend(ws, { type: "error", message: "Virtual shop not created" });

    const roomKey = getRoomKey(agent, stake);
    const room = upsertRoom(agent, stake, agentDoc.OnlineShop);
    room.shop = agentDoc.OnlineShop;

    // NEW: prevent joining multiple stake rooms at once
    const idxKey = `${agent}_${player}`;
    const prev = playerIndex.get(idxKey);
    if (prev?.roomKey && prev.roomKey !== roomKey) {
      const prevRoom = getRoom(prev.roomKey);
      if (prevRoom) {
        const prevPs = prevRoom.players.get(player);
        if (prevPs?.paired || prev?.matchId) {
          return safeSend(ws, { type: "error", message: "You are already in a match. Resign/finish first." });
        }
        detachPlayer(prevRoom, player);
        if (prevRoom.clients.has(ws)) prevRoom.clients.delete(ws);
        broadcastPlayers(prev.roomKey);
      }
    }

    ws.agent = agent;
    ws.player = player;
    ws.roomKey = roomKey;
    ws.stake = stake;

    // preserve existing matchId if same room (reconnect), otherwise null
    playerIndex.set(idxKey, { ws, roomKey, matchId: prev?.roomKey === roomKey ? (prev?.matchId || null) : null });

    attachPlayerToRoom(room, ws, player);

    // keep paired state if player already in a match
    const idx = playerIndex.get(`${agent}_${player}`);
    if (idx?.matchId && room.matches.has(idx.matchId)) {
      const ps = room.players.get(player);
      if (ps) {
        ps.paired = true;
        ps.matchId = idx.matchId;
        room.players.set(player, ps);

        const match = room.matches.get(idx.matchId);
        safeSend(ws, { type: "matchState", matchId: match.matchId, state: publicMatchState(match, player) });
      }
    }

    safeSend(ws, { type: "joinedQueue", stake, player, agent, shop: room.shop });
    broadcastPlayers(roomKey);
    broadcastToRoom(roomKey, { type: "roomSummary", agent, summary: buildSummary(agent), stakes: defaultStakes });
  } catch (err) {
    safeSend(ws, { type: "error", message: err.message || "Failed to join queue" });
  }
}

async function handleLeaveQueue(ws, data) {
  try {
    if (!requirePlayerAuth(ws)) return;
    const agent = ws.auth.agent;
    const player = ws.auth.player;
    const stake = Number(data?.stake);
    if (!stake) return safeSend(ws, { type: "error", message: "Missing stake" });

    const roomKey = getRoomKey(agent, stake);
    const room = getRoom(roomKey);
    if (!room) return safeSend(ws, { type: "error", message: "Room not found" });

    const ps = room.players.get(player);
    if (ps?.paired) {
      return safeSend(ws, { type: "error", message: "Cannot leave queue while paired (resign match first)." });
    }

    detachPlayer(room, player);
    room.clients.delete(ws);

    const idxKey = `${agent}_${player}`;
    const idx = playerIndex.get(idxKey);
    if (idx?.roomKey === roomKey) playerIndex.set(idxKey, { ws: null, roomKey, matchId: null });

    safeSend(ws, { type: "leftQueue", stake });
    broadcastPlayers(roomKey);
    broadcastToRoom(roomKey, { type: "roomSummary", agent, summary: buildSummary(agent), stakes: defaultStakes });
  } catch (err) {
    safeSend(ws, { type: "error", message: err.message || "Failed to leave queue" });
  }
}

function handleListPlayers(ws, data) {
  if (!requirePlayerAuth(ws)) return;
  const agent = ws.auth.agent;
  const player = ws.auth.player;
  const stake = Number(data?.stake);
  if (!stake) return safeSend(ws, { type: "error", message: "Missing stake" });

  const roomKey = getRoomKey(agent, stake);
  const room = getRoom(roomKey);
  if (!room) return safeSend(ws, { type: "error", message: "Room not found" });

  safeSend(ws, {
    type: "onlinePlayers",
    stake,
    players: listOnlinePlayersPayload(room, player),
  });
}

function publicMatchState(match, requestingPlayer) {
  const you = match.players2.find(p => p.player === requestingPlayer);
  const opp = match.players2.find(p => p.player !== requestingPlayer);
  return {
    matchId: match.matchId,
    stake: match.stake,
    shop: match.shopName,
    yourColor: you?.color || null,
    opponent: { player: opp?.player || null, color: opp?.color || null },
    turnColor: match.turnColor,
    forced: match.forced || null,
    board: match.board,
    status: match.status,
    startedAt: match.startedAt,
    tickets: match.ticketsByPlayer || {},
  };
}

async function handleRequestPair(ws, data) {
  try {
    if (!requirePlayerAuth(ws)) return;

    const agent = ws.auth.agent;
    const requester = ws.auth.player;
    const stake = Number(data?.stake);
    const opponent = String(data?.opponentPlayer || "");
    if (!stake || !opponent) return safeSend(ws, { type: "error", message: "Missing stake/opponentPlayer" });
    if (opponent === requester) return safeSend(ws, { type: "error", message: "Cannot pair with yourself" });

    const roomKey = getRoomKey(agent, stake);
    const room = getRoom(roomKey);
    if (!room) return safeSend(ws, { type: "error", message: "Room not found" });

    // NEW: simple pairing lock to avoid double matches/deductions
    if (room._pairLock) return safeSend(ws, { type: "error", message: "Pairing busy, try again" });
    room._pairLock = true;

    // NEW: per-player in-progress flags
    const psA = room.players.get(requester);
    const psB = room.players.get(opponent);

    try {
      if (!psA?.online) return safeSend(ws, { type: "error", message: "You are not online in this stake" });
      if (!psB?.online) return safeSend(ws, { type: "error", message: "Opponent is not online" });
      if (psA.paired || psB.paired) return safeSend(ws, { type: "error", message: "Player already paired" });
      if (psA.pairingInProgress || psB.pairingInProgress) return safeSend(ws, { type: "error", message: "Pairing busy, try again" });

      psA.pairingInProgress = true;
      psB.pairingInProgress = true;
      room.players.set(requester, psA);
      room.players.set(opponent, psB);

      // assign colors (black starts)
      const flip = Math.random() < 0.5;
      const players2 = flip
        ? [{ player: requester, color: "b" }, { player: opponent, color: "w" }]
        : [{ player: requester, color: "w" }, { player: opponent, color: "b" }];

      // NEW: sanity guard (must always be one 'b' and one 'w')
      if (players2[0].color === players2[1].color) {
        throw new Error("Color assignment error (both players have same color)");
      }

      const matchId = makeMatchId(agent, stake);

      const company = ws.auth.company || null;
      const gameID = room.drawNumber || 1;

      const { ticketA, ticketB, balances } = await createCheckersMatchTickets({
        company,
        agent,
        shopName: room.shop,
        stake,
        players2,
        gameID,
      });

      // before:
      // await Ticket.updateMany(
      //   { _id: { $in: [ticketA._id, ticketB._id] } },
      //   { $set: { order: matchId, updatedAt: new Date() } }
      // );

      // after: keep numeric order + store string matchId
      await Ticket.updateMany(
        { _id: { $in: [ticketA._id, ticketB._id] } },
        {
          $set: {
            order: Number(gameID),     // numeric round/game number
            matchId: String(matchId),  // string "CHK_agent_stake_..."
            updatedAt: new Date(),
          },
        }
      );

      const match = {
        matchId,
        company, // FIX: keep company for consistent report updates
        agent,
        shopName: room.shop,
        stake,
        players2,
        startedAt: `${getDate()} ${getTime()}`,
        status: "playing",
        board: initialBoard(),
        turnColor: "b",
        forced: null,
        ticketsByPlayer: {
          [players2[0].player]: String(ticketA._id),
          [players2[1].player]: String(ticketB._id),
        },
        moveHistory: [],
        lastMoveAt: nowMs(), // NEW: for forfeit logic
      };

      room.matches.set(matchId, match);
      room.drawNumber += 1;

      // mark both paired
      for (const p of [requester, opponent]) {
        const ps = room.players.get(p);
        if (ps) {
          ps.paired = true;
          ps.matchId = matchId;
          room.players.set(p, ps);
        }
        const idxKey = `${agent}_${p}`;
        const idx = playerIndex.get(idxKey) || {};
        playerIndex.set(idxKey, { ws: idx.ws || (p === requester ? ws : getPlayerWs(agent, p)), roomKey, matchId });
      }

      // notify both
      const wsA = getPlayerWs(agent, requester) || ws;
      const wsB = getPlayerWs(agent, opponent);

      safeSend(wsA, {
        type: "matchFound",
        stake,
        matchId,
        balance: balances[requester],
        state: publicMatchState(match, requester),
      });
      safeSend(wsB, {
        type: "matchFound",
        stake,
        matchId,
        balance: balances[opponent],
        state: publicMatchState(match, opponent),
      });

      broadcastPlayers(roomKey);
      broadcastToRoom(roomKey, { type: "roomSummary", agent, summary: buildSummary(agent), stakes: defaultStakes });
    } catch (err) {
      safeSend(ws, { type: "error", message: err.message || "Failed to pair" });
    } finally {
      // clear in-progress flags and room lock
      const a = room.players.get(requester);
      const b = room.players.get(opponent);
      if (a) { a.pairingInProgress = false; room.players.set(requester, a); }
      if (b) { b.pairingInProgress = false; room.players.set(opponent, b); }
      room._pairLock = false;
    }
  } catch (err) {
    safeSend(ws, { type: "error", message: err.message || "Failed to pair" });
  }
}

function broadcastMatch(roomKey, match, obj) {
  const json = JSON.stringify(obj);
  const sent = new Set();

  // players
  for (const p of match.players2 || []) {
    const ws = getPlayerWs(match.agent, p.player);
    if (ws && ws.readyState === WS_OPEN && !sent.has(ws)) {
      sent.add(ws);
      try { ws.send(json); } catch {}
    }
  }

  // spectators (room clients)
  const room = getRoom(roomKey);
  if (room?.clients) {
    for (const ws of room.clients.values()) {
      if (ws && ws.readyState === WS_OPEN && !sent.has(ws)) {
        sent.add(ws);
        try { ws.send(json); } catch {}
      }
    }
  }
}

// NEW: if match is already deleted/finished, still unpair player so they can pair again
function clearPlayerPairingState(roomKey, agent, player) {
  try {
    const room = getRoom(roomKey);
    if (room) {
      const ps = room.players.get(player);
      if (ps) {
        ps.paired = false;
        ps.matchId = null;
        ps.pairingInProgress = false;
        room.players.set(player, ps);
      }
      room._pairLock = false;
    }

    const idxKey = `${agent}_${player}`;
    const idx = playerIndex.get(idxKey);
    if (idx) playerIndex.set(idxKey, { ...idx, matchId: null });

    broadcastPlayers(roomKey);
    broadcastToRoom(roomKey, { type: "roomSummary", agent, summary: buildSummary(agent), stakes: defaultStakes });
  } catch {}
}

// NEW: periodic forfeit sweep (prevents matches stuck forever on disconnect)
setInterval(() => {
  try {
    const t = nowMs();
    for (const room of Object.values(rooms)) {
      if (!room?.matches || room.matches.size === 0) continue;

      for (const match of room.matches.values()) {
        if (!match || match.status !== "playing") continue;

        const [p1, p2] = match.players2.map(x => x.player);
        const ps1 = room.players.get(p1);
        const ps2 = room.players.get(p2);

        const p1OfflineMs = ps1?.online ? 0 : (ps1?.offlineSince ? (t - ps1.offlineSince) : 0);
        const p2OfflineMs = ps2?.online ? 0 : (ps2?.offlineSince ? (t - ps2.offlineSince) : 0);

        const roomKey = getRoomKey(match.agent, match.stake);

        if (p1OfflineMs >= CHECKERS_FORFEIT_AFTER_MS && ps2?.online) {
          match.status = "finished";
          settleMatch({ match, winnerPlayer: p2, reason: "forfeit" })
            .then((settle) => {
              broadcastMatch(roomKey, match, {
                type: "gameOver",
                matchId: match.matchId,
                winner: p2,
                reason: "forfeit",
                payout: settle?.payout || 0,
                winnerBalances: settle?.winnerBalances || {},
                finalBoard: match.board,
              });
              cleanupAfterMatch(roomKey, match.matchId);
            })
            .catch(() => {});
        } else if (p2OfflineMs >= CHECKERS_FORFEIT_AFTER_MS && ps1?.online) {
          match.status = "finished";
          settleMatch({ match, winnerPlayer: p1, reason: "forfeit" })
            .then((settle) => {
              broadcastMatch(roomKey, match, {
                type: "gameOver",
                matchId: match.matchId,
                winner: p1,
                reason: "forfeit",
                payout: settle?.payout || 0,
                winnerBalances: settle?.winnerBalances || {},
                finalBoard: match.board,
              });
              cleanupAfterMatch(roomKey, match.matchId);
            })
            .catch(() => {});
        }
      }
    }
  } catch {}
}, 5000);

// --- main handlers ---
async function handleMove(ws, data) {
  try {
    if (!requirePlayerAuth(ws)) return;

    const agent = ws.auth.agent;
    const player = ws.auth.player;
    const matchId = String(data?.matchId || "");
    const move = data?.move;

    if (!matchId || !move) return safeSend(ws, { type: "error", message: "Missing matchId/move" });

    // locate room via index
    const idx = playerIndex.get(`${agent}_${player}`);
    const roomKey = idx?.roomKey;
    const room = roomKey ? getRoom(roomKey) : null;
    if (!room) return safeSend(ws, { type: "error", message: "Room not found" });

    const match = room.matches.get(matchId);
    if (!match) return safeSend(ws, { type: "error", message: "Match not found" });
    if (match.status !== "playing") return safeSend(ws, { type: "error", message: "Match is not active" });

    const pInfo = match.players2.find(p => p.player === player);
    if (!pInfo) return safeSend(ws, { type: "error", message: "You are not in this match" });
    if (pInfo.color !== match.turnColor) return safeSend(ws, { type: "error", message: "Not your turn" });

    const res = applyMove(match, move);
    if (!res.ok) return safeSend(ws, { type: "error", message: res.error || "Illegal move" });

    match.lastMoveAt = nowMs(); // NEW

    // NEW: keep audit trail of moves (was missing)
    match.moveHistory.push({ by: player, at: nowMs(), move });

    // check winner
    const w = computeWinnerIfAny(match);
    if (w) {
      match.status = "finished";
      const winnerPlayer = match.players2.find(p => p.color === w.winnerColor)?.player || null;

      const settle = await settleMatch({ match, winnerPlayer, reason: w.reason });
      broadcastMatch(roomKey, match, {
        type: "gameOver",
        matchId,
        winner: winnerPlayer,
        winnerColor: w.winnerColor,
        reason: w.reason,
        payout: settle.payout || 0,
        winnerBalances: settle.winnerBalances || {},
        finalBoard: match.board,
      });

      return cleanupAfterMatch(roomKey, matchId);
    }

    broadcastMatch(roomKey, match, {
      type: "moveApplied",
      matchId,
      by: player,
      move,
      board: match.board,
      turnColor: match.turnColor,
      forced: match.forced || null,
    });
  } catch (err) {
    safeSend(ws, { type: "error", message: err.message || "Move failed" });
  }
}

async function handleResign(ws, data) {
  try {
    if (!requirePlayerAuth(ws)) return;

    const agent = ws.auth.agent;
    const player = ws.auth.player;
    const matchId = String(data?.matchId || "");
    if (!matchId) return safeSend(ws, { type: "error", message: "Missing matchId" });

    const idx = playerIndex.get(`${agent}_${player}`);
    const roomKey = idx?.roomKey;
    const room = roomKey ? getRoom(roomKey) : null;
    if (!room) return safeSend(ws, { type: "error", message: "Room not found" });

    const match = room.matches.get(matchId);

    // CHANGE: if match already gone, just clear pairing so user can pair again (idempotent resign)
    if (!match) {
      clearPlayerPairingState(roomKey, agent, player);
      return safeSend(ws, { type: "resignOk", matchId, message: "Match already closed" });
    }

    // CHANGE: if not playing anymore, still cleanup (prevents "stacked pair")
    if (match.status !== "playing") {
      await cleanupAfterMatch(roomKey, matchId);
      return safeSend(ws, { type: "resignOk", matchId, message: "Match already finished" });
    }

    const opp = match.players2.find(p => p.player !== player)?.player || null;
    if (!opp) {
      clearPlayerPairingState(roomKey, agent, player);
      return safeSend(ws, { type: "error", message: "Opponent not found" });
    }

    match.status = "finished";
    const settle = await settleMatch({ match, winnerPlayer: opp, reason: "resign" });

    broadcastMatch(roomKey, match, {
      type: "gameOver",
      matchId,
      winner: opp,
      reason: "resign",
      payout: settle.payout || 0,
      winnerBalances: settle.winnerBalances || {},
      finalBoard: match.board,
    });

    return cleanupAfterMatch(roomKey, matchId);
  } catch (err) {
    safeSend(ws, { type: "error", message: err.message || "Resign failed" });
  }
}

/**
 * NEW: Always call this after match end (win/resign/forfeit).
 * - deletes match from memory
 * - unpairs both players
 * - clears playerIndex.matchId so they can pair again
 * - broadcasts fresh lobby state
 */
async function cleanupAfterMatch(roomKey, matchId) {
  try {
    const room = getRoom(roomKey);
    if (!room) return;

    const match = room.matches?.get(matchId);
    if (!match) {
      // still ensure lock is not stuck
      room._pairLock = false;
      return;
    }

    const agent = match.agent;
    const players = Array.isArray(match.players2) ? match.players2.map(p => p.player) : [];

    // 1) remove match from room
    try { room.matches.delete(matchId); } catch {}

    // 2) unpair players in room state
    for (const p of players) {
      const ps = room.players.get(p);
      if (ps) {
        ps.paired = false;
        ps.matchId = null;
        ps.pairingInProgress = false;
        room.players.set(p, ps);
      }

      // 3) clear index matchId so reconnect/joinQueue doesn't "stack" old match
      const idxKey = `${agent}_${p}`;
      const idx = playerIndex.get(idxKey);
      if (idx) playerIndex.set(idxKey, { ...idx, matchId: null });
    }

    // 4) release any pairing lock
    room._pairLock = false;

    // 5) broadcast fresh lobby state
    broadcastPlayers(roomKey);
    broadcastToRoom(roomKey, { type: "roomSummary", agent, summary: buildSummary(agent), stakes: defaultStakes });
  } catch {
    // swallow (cleanup must never crash WS server)
  }
}

// --- disconnect handling ---
function handleDisconnect(ws) {
  try {
    const agent = ws?.auth?.agent || ws?.agent;
    const player = ws?.auth?.player || ws?.player;
    const roomKey = ws?.roomKey;
    if (!agent || !player || !roomKey) return;

    const room = getRoom(roomKey);
    if (room) {
      room.clients.delete(ws);
      detachPlayer(room, player);
      broadcastPlayers(roomKey);
      broadcastToRoom(roomKey, { type: "roomSummary", agent, summary: buildSummary(agent), stakes: defaultStakes });
    }

    // keep matchId in index for reconnection, but clear socket pointer
    const idxKey = `${agent}_${player}`;
    const idx = playerIndex.get(idxKey);
    if (idx) playerIndex.set(idxKey, { ...idx, ws: null });
  } catch {}
}

// --- server/namespace ---
function createCheckersNamespace() {
  wssCheckers = new WebSocketServer({ noServer: true });

  const MAX_MESSAGE_BYTES = 64 * 1024;
  const RATE_WINDOW_MS = Number(process.env.CHECKERS_RATE_WINDOW_MS || 1000);
  const RATE_MAX = Number(process.env.CHECKERS_RATE_MAX || 40);

  function rateLimitOk(ws) {
    const t = nowMs();
    if (!ws._rl) ws._rl = { ts: t, count: 0 };
    if (t - ws._rl.ts > RATE_WINDOW_MS) ws._rl = { ts: t, count: 0 };
    ws._rl.count += 1;
    return ws._rl.count <= RATE_MAX;
  }

  // heartbeat
  const pingInterval = setInterval(() => {
    try {
      for (const room of Object.values(rooms)) {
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
    } catch {}
  }, 30000);

  wssCheckers.on("close", () => clearInterval(pingInterval));

  wssCheckers.on("connection", (ws, req) => {
    ws.isAlive = true;
    ws.on("pong", () => { ws.isAlive = true; });

    // auth once
    ws.auth = null;
    try {
      const token = readTokenFromReq(req);
      const payload = token ? verifyAuthToken(token) : null;
      ws.auth = normalizeAuthPayload(payload);
    } catch {
      ws.auth = null;
    }

    if (ws.auth) {
      ws.agent = ws.auth.agent;
      ws.player = ws.auth.player;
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

        const data = JSON.parse(buf.toString("utf8"));

        // optional: authenticate via in-message token
        if ((!ws.auth || !ws.auth.agent || !ws.auth.player) && data && typeof data.token === "string") {
          try {
            const payload = verifyAuthToken(data.token);
            ws.auth = normalizeAuthPayload(payload);
            if (ws.auth) {
              ws.agent = ws.auth.agent;
              ws.player = ws.auth.player;
            }
          } catch {
            ws.auth = null;
          }
        }

        switch (data.type) {
          case "getSummary":
            return handleGetSummary(ws, data);

          case "joinQueue":
            if (data?.agent && data?.player && !assertIdentity(ws, data.agent, data.player)) return;
            return handleJoinQueue(ws, data);

          case "leaveQueue":
            if (data?.agent && data?.player && !assertIdentity(ws, data.agent, data.player)) return;
            return handleLeaveQueue(ws, data);

          case "listPlayers":
            if (data?.agent && data?.player && !assertIdentity(ws, data.agent, data.player)) return;
            return handleListPlayers(ws, data);

          case "requestPair":
            if (data?.agent && data?.player && !assertIdentity(ws, data.agent, data.player)) return;
            return handleRequestPair(ws, data);

          case "move":
            return handleMove(ws, data);

          case "resign":
            return handleResign(ws, data);

          default:
            return;
        }
      } catch (err) {
        safeSend(ws, { type: "error", message: err.message || "Invalid message format" });
      }
    });

    ws.on("close", () => handleDisconnect(ws));
  });

  return { wss: wssCheckers };
}

module.exports = { createCheckersNamespace };
