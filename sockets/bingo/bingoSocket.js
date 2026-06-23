// bingoSocket.js
const { WebSocketServer } = require("ws");
const { Worker } = require("worker_threads"); // Now correctly used
const path = require("path"); // Needed for worker path
const Ticket = require("../../models/TicketModel");
const Shop = require("../../models/shopModel");
const Player = require("../../models/playerModel");
const PlayerReport = require("../../models/playerportModel");
const AdminModel = require("../../models/adminModel");
const { checkPatterns, patterns, extractWinNumbersFromFlatCard } = require("./bingoPatterns");

let jwt = null;
try { jwt = require("jsonwebtoken"); } catch { jwt = null; }

const BINGO_REQUIRE_AUTH =
  process.env.BINGO_REQUIRE_AUTH == null ? true : String(process.env.BINGO_REQUIRE_AUTH) === "true";

// REMOVE: JWT_FALLBACK_SECRET + multi-key secret selection
// JWT secret: only process.env.JWT_SECRET is allowed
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

  // 3) Sec-WebSocket-Protocol (browser-friendly)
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
  // restrict algorithms (avoid alg confusion)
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

function requirePlayerAuth(ws) {
  if (!BINGO_REQUIRE_AUTH) return true;
  if (ws?.auth?.agent && ws?.auth?.player) return true;
  safeSend(ws, { type: "error", message: "Unauthorized (missing/invalid token)" });
  return false;
}

function assertIdentity(ws, agent, player) {
  if (!BINGO_REQUIRE_AUTH) return true;
  if (!requirePlayerAuth(ws)) return false;
  if (String(agent) !== String(ws.auth.agent) || String(player) !== String(ws.auth.player)) {
    safeSend(ws, { type: "error", message: "Unauthorized (identity mismatch)" });
    return false;
  }
  return true;
}

const moment = require("moment");

let wssBingo;

// In-memory state
const players = new Map(); // `${agent}_${player}` -> { ws, card, stake, ... }
const tickets = new Map(); // ticketId -> bet
const rooms = {}; // `${agent}_${stake}` -> room

// Game constants
const MIN_HOLDERS_TO_START = 2;
const RESET_DELAY_MS = 5000;
const defaultTimes = { 10: 60, 20: 120, 30:180, 50: 150, 100: 180 ,300: 180,500: 200, 1000: 240 };

function getRoomKey(agent, stake) {
  return `${agent}_${stake}`;
}

function createRoom(stake) {
  return {
    stake,
    clients: new Set(),
    countdown: defaultTimes[stake] || 30,
    maxTime: defaultTimes[stake] || 30,
    drawNumber: 1,
    interval: null,
    status: "none",
    takenCartelas: new Set(),
    cartelaOwners: new Map(),
    primaryPattern: "anyHorizontal",
    _lastTickMs: 0,
    _accumulatedMs: 0,
    _drawTimeout: null,
    _postResultTimeout: null,
    drawnNumbers: [],
    drawIndex: 0,
    winnerFound: false,
    winnerDeclared: false,
    resolving: false,
    shop: null,
    // NEW: track day to avoid cross-day in-memory merge
    currentDate: getDate(),
  };
}

function getRoom(key) {
  return rooms[key];
}

const getDate = () => moment().format("YYYY-MM-DD");
const getTime = () => moment().format("HH:mm:ss");

function hasEnoughHolders(room) {
  return new Set(room.cartelaOwners.values()).size >= MIN_HOLDERS_TO_START;
}

function freeAllCartelasOfPlayerInRoom(room, pkey) {
  for (const [cartelaId, owner] of [...room.cartelaOwners.entries()]) {
    if (owner === pkey) {
      room.cartelaOwners.delete(cartelaId);
      room.takenCartelas.delete(cartelaId);
    }
  }
}

function recomputeAndBroadcast(key) {
  const room = getRoom(key);
  if (!room) return;

  if (hasEnoughHolders(room)) {
    if (room.status === "none") room.status = "countdown";
  } else {
    room.status = "none";
    room.countdown = room.maxTime;
    room._accumulatedMs = 0;
  }

  broadcastRoomUpdate(key);
  broadcastRoomStatus(key);
  broadcastCartelaStatus(key);
}

async function getBingoSetting(agent, shop) {
  let shopDoc = null;
  try {
    if (shop) shopDoc = await Shop.findOne({ agent, shopName: shop }).lean();
    if (!shopDoc) shopDoc = await Shop.findOne({ agent }).lean();
  } catch (err) {
    console.error("getBingoSetting error:", err);
  }

  if (!shopDoc) throw new Error(`Shop not found for agent=${agent}, shop=${shop}`);

  const bingoSetting =
    shopDoc.BingoSetting instanceof Map
      ? Object.fromEntries(shopDoc.BingoSetting)
      : shopDoc.BingoSetting || {};

  return {
    drawLength: parseInt(bingoSetting.drawlength || 75),
    primaryPattern: bingoSetting.primaryPattern || "anyHorizontal",
    secondaryPattern: bingoSetting.secondaryPattern || null,
    secondaryEnabled:
      typeof bingoSetting.enableSecondaryPattern === "boolean"
        ? bingoSetting.enableSecondaryPattern
        : !!bingoSetting.secondaryEnabled,
    shopEdge: parseFloat(bingoSetting.shopEdgePercent || bingoSetting.shopEdge || 0),
    drawIntervalMs: (bingoSetting.timeGapSec || 2) * 1000,
  };
}

async function processBingoTicket({ company, agent, shopName, player, data, stake, cartelaId, ws }) {
  const serverTime = getDate();
  const roomKey = getRoomKey(agent, stake);
  const moneyKey = `money.0.${agent}`;

  // 🧮 1️⃣ Deduct stake from player balance
  const updatedPlayer = await Player.findOneAndUpdate(
    { agent, phone: player, [moneyKey]: { $gte: stake } },
    { $inc: { [moneyKey]: -stake } },
    { new: true }
  );

  if (!updatedPlayer) throw new Error("Not enough money or player not found");

  const balanceAfterDebit = Number(updatedPlayer?.money?.[0]?.[agent] || 0);
  const prevBalanceBeforeDebit = Math.max(0, balanceAfterDebit + Number(stake || 0));

  // 🧾 2️⃣ Create a new ticket
  const ticketData = {
    company,
    agent,
    player,
    game: "Bingo",
    type: "Placed",
    shopName,
    gameID: rooms[roomKey]?.drawNumber?.toString() || "1",
    placedOn: `${serverTime} ${getTime()}`,
    Date: serverTime,  // ✅ <-- add this line
    stake,
    bet: stake,
    Payout: 0,
    Unclaimed: 0,
    Revoked: 0,
    TotalWin: 0,
    order: cartelaId,
    Win: [],
    data,
  };

  const savedTicket = await new Ticket(ticketData).save();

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
            date: serverTime,
            time: getTime(),
            state: "ticket",
            game: "Bingo",
            ticketId: savedTicket._id,
          }],
          $slice: -30,
        },
      },
    }
  );

  // 🧾 3️⃣ Update PlayerReport
  await PlayerReport.findOneAndUpdate(
    { company, agent, player, Date: serverTime },
    {
      $inc: { tickets: 1, Stake: stake, GGR: stake, NetBalance: stake },
      $setOnInsert: { shop: shopName, Cashier: null, state: "Normal" },
    },
    { upsert: true }
  );

  // 💰 4️⃣ Get new balance for instant frontend update
  const balance = updatedPlayer?.money?.[0]?.[agent] || 0;

  // IMPORTANT:
  // Do NOT send betAccepted here (handlePlaceBet already sends it).
  // Also this function previously sent "card: data" (matrix/object) which breaks UI consistency.
  // Keep WS output single-source in handlePlaceBet.

  return { _id: savedTicket._id, playerData: updatedPlayer, balance };
}


async function resolveWinners(roomKey, winners, drawNumber, pattern) {
  const result = { winPerPlayer: 0, winnerBalances: {} };
  try {
    const [agent, stakeStr] = roomKey.split("_");
    const stake = parseInt(stakeStr, 10);
    const date = getDate(); // FIX: keep as date (was "today" but later code uses "date")
    const room = rooms[roomKey];
    const shopName = room?.shop || null;

    const shopDoc = await Shop.findOne({ agent, shopName }).lean();
    if (!shopDoc) {
      console.error(`❌ Shop not found for agent=${agent}, shop=${shopName}`);
      return result;
    }

    const bingoSetting = shopDoc.BingoSetting instanceof Map
      ? Object.fromEntries(shopDoc.BingoSetting)
      : shopDoc.BingoSetting || {};
    const shopEdge = parseFloat(bingoSetting.shopEdge || 0);

    // CHANGE: do NOT filter by Date -> allow carry-over tickets (cartela is money)
    const ticketsForStake = await Ticket.find({
      agent,
      shopName,
      game: "Bingo",
      type: "Placed",
      stake,
    }).lean();

    if (!ticketsForStake || ticketsForStake.length === 0) {
      console.warn(`⚠️ No tickets found in DB for ${roomKey}`);
      return result;
    }

    const totalCollected = ticketsForStake.length * stake;
    const totalWin = totalCollected - totalCollected * (shopEdge / 100);
    const winPerPlayer = totalWin / winners.length;
    result.winPerPlayer = winPerPlayer;

    console.log(`💰 Resolving winners for ${roomKey} → Stake=${stake}, Collected=${totalCollected}, Edge=${shopEdge}%, Win=${winPerPlayer} each`);

    const winnerTicketIds = new Set(winners.map(w => w.ticketId?.toString()));

    // ✅ Mark only the exact winning ticket(s)
    await Ticket.updateMany(
      { _id: { $in: Array.from(winnerTicketIds) } },
      {
        $set: {
          type: "Won",
          Payout: winPerPlayer,
          Win: [pattern],
          updatedAt: new Date(),
        },
      }
    );

    // ✅ All other tickets (even from winner player) → Lost
    await Ticket.updateMany(
      {
        agent,
        shopName,
        game: "Bingo",
        stake,
        type: "Placed",
        _id: { $nin: Array.from(winnerTicketIds) },
      },
      {
        $set: { type: "Lost", Payout: 0, updatedAt: new Date() },
      }
    );

    const ticketById = new Map(
      ticketsForStake
        .filter((t) => t && t._id)
        .map((t) => [String(t._id), t])
    );

    // 💰 Credit each winner's balance
    for (const w of winners) {
      const moneyKey = `money.0.${agent}`;
      const ticketId = w?.ticketId ? String(w.ticketId) : null;
      const ticketInfo = ticketId ? ticketById.get(ticketId) : null;
      const txCompany = ticketInfo?.company || shopDoc?.company || null;
      const txShop = ticketInfo?.shopName || shopName || room?.shop || "";
      const txDate = getDate();
      const txTime = getTime();

      const playerBefore = await Player.findOne({ agent, phone: w.player }).lean();
      const currentBalance = Number(playerBefore?.money?.[0]?.[agent] || 0);
      const newBalance = currentBalance + winPerPlayer;
      await Player.updateOne(
        { agent, phone: w.player },
        {
          $set: { [moneyKey]: newBalance },
          $push: {
            transaction: {
              $each: [{
                company: txCompany,
                agent,
                shop: txShop,
                cashier: null,
                money: winPerPlayer,
                prevBalance: currentBalance,
                balance: newBalance,
                date: txDate,
                time: txTime,
                state: "win",
                game: "Bingo",
                ticketId: ticketId,
              }],
              $slice: -30,
            },
          },
        }
      );

      result.winnerBalances[w.player] = newBalance;
      console.log(`💸 Credited ${winPerPlayer} to ${w.player} → new balance=${newBalance}`);

      // Update reports
      await PlayerReport.findOneAndUpdate(
        { agent, player: w.player, Date: date }, // FIX: date exists
        {
          $inc: { UnclaimedAmount: winPerPlayer, UnclaimedCount: 1, GGR: -winPerPlayer },
          $setOnInsert: { shop: shopName || "", Cashier: null, state: "Normal" },
        },
        { upsert: true, new: true }
      );


    }

    await Shop.updateOne(
      { agent, shopName },
      {
        $set: {
          "BingoSetting.Result": [
            drawNumber,
            stake,
            winners.length,
            rooms[roomKey]?.drawnNumbers || [],
            date, // FIX: date exists
          ],
        },
      }
    );

    console.log(`🏆 Winners resolved for ${roomKey}: ${winners.map(w => w.player).join(", ")}`);
    return result;
  } catch (err) {
    console.error("resolveWinners error:", err);
    return result;
  }
}


function generateGuaranteedSequence(ticketsInRoom, primaryPattern, drawLength) {
  if (!Array.isArray(ticketsInRoom) || ticketsInRoom.length === 0)
    throw new Error("No tickets available");

  const allNumbers = Array.from({ length: 75 }, (_, i) => i + 1);

  // 🎯 Randomly select one winner for this round
  const selected = ticketsInRoom[Math.floor(Math.random() * ticketsInRoom.length)];
  const flat = selected.cardFlat;
  const patternList = patterns[primaryPattern] || [];
  const chosenPattern = patternList[Math.floor(Math.random() * patternList.length)];

  // 🎯 Extract numbers from the winning pattern cells
  const forcedNumbers = chosenPattern
    .map(pos => flat[pos - 1])
    .filter(n => typeof n === "number");

  if (forcedNumbers.length === 0)
    forcedNumbers.push(...flat.filter(x => typeof x === "number").slice(0, 5));

  let safe = false;
  let attempt = 0;
  let drawSequence = [];

  while (!safe && attempt < 50) {
    // 🧩 Rebuild draw sequence every iteration
    const forcedPositions = [];
    while (forcedPositions.length < forcedNumbers.length) {
      const pos = Math.floor(Math.random() * drawLength);
      if (!forcedPositions.includes(pos)) forcedPositions.push(pos);
    }
    forcedPositions.sort((a, b) => a - b);

    const remaining = allNumbers.filter(n => !forcedNumbers.includes(n));
    shuffleArray(remaining);

    drawSequence = [];
    let fi = 0;
    for (let i = 0; i < drawLength; i++) {
      if (forcedPositions.includes(i)) drawSequence.push(forcedNumbers[fi++]);
      else drawSequence.push(remaining.pop());
    }
    while (remaining.length > 0) drawSequence.push(remaining.pop());

    // 🔍 Simulate closure index for all tickets
    const closeIndexes = [];
    for (const t of ticketsInRoom) {
      const mat = t.cardMatrix;
      let closeAt = Infinity;
      const tempDraw = [];

      for (let i = 0; i < drawLength; i++) {
        tempDraw.push(drawSequence[i]);
        const res = checkPatterns(mat, primaryPattern, tempDraw);
        if (res?.matchedPattern) {
          closeAt = i;
          break;
        }
      }
      closeIndexes.push({ player: t.player, closeAt });
    }

    // 🎯 Verify only one closes within drawLength, and it's our selected one
    const winnersWithin = closeIndexes.filter(c => c.closeAt < drawLength);
    if (winnersWithin.length === 1 && winnersWithin[0].player === selected.player) {
      safe = true;
      console.log(
        `✅ Unique winner sequence found on attempt ${attempt + 1}: ${selected.player} (pattern ${primaryPattern})`
      );
    } else {
      attempt++;
    }
  }

  if (!safe) {
    console.warn(
      `⚠️ Could not find a perfectly unique winner after ${attempt} attempts — using best available sequence for ${selected.player}`
    );
  }

  return { drawSequence, selected, chosenPattern };
}



async function startDrawCycle(key) {
  const room = getRoom(key);
  if (!room) return;

  if (room.interval) clearInterval(room.interval);

  room.countdown = room.maxTime;
  room._accumulatedMs = 0;
  room._lastTickMs = Date.now();

  console.log(`⏱️ Starting countdown loop for ${key}`);

  room.interval = setInterval(async () => {
    try {
      const now = Date.now();
      const elapsed = now - room._lastTickMs;
      room._lastTickMs = now;

      if (!hasEnoughHolders(room)) {
        if (room.status !== "none") {
          room.status = "none";
          room.countdown = room.maxTime;
          room._accumulatedMs = 0;
          broadcastRoomStatus(key);
        }
        return;
      }

      if (room.status === "none") room.status = "countdown";

      room._accumulatedMs += elapsed;
      while (room._accumulatedMs >= 1000 && room.countdown > 0) {
        room.countdown -= 1;
        room._accumulatedMs -= 1000;
      }

      broadcastRoomStatus(key);

      if (room.countdown <= 0) {
        clearInterval(room.interval);
        room.interval = null;
        console.log(`🚀 Countdown finished for ${key}, launching draw...`);

        const [agent, stakeStr] = key.split("_");
        const stake = parseInt(stakeStr, 10);

        // ✅ Guarantee shop assigned
        if (!room.shop) {
          const anyTicket = await Ticket.findOne({ agent, stake }).lean();
          if (anyTicket?.shopName) {
            room.shop = anyTicket.shopName;
            console.log(`🧾 Assigned fallback shop ${room.shop}`);
          }
        }

        try {
          const setting = await getBingoSetting(agent, room.shop);
          room.primaryPattern = setting.primaryPattern;
          room.secondaryPattern = setting.secondaryPattern;
          room.secondaryEnabled = setting.secondaryEnabled;
          room.drawLength = setting.drawLength;
          room.shopEdge = setting.shopEdge;
          room.drawInterval = setting.drawIntervalMs;
          console.log(`🕐 Using draw interval = ${room.drawInterval / 1000}s`);
        } catch (e) {
          console.warn(`⚠️ Failed to load settings for ${key}:`, e.message);
          room.drawInterval = 2000;
        }

        // ✅ Run draw
        setImmediate(() => runDraw(key));
      }
    } catch (err) {
      console.error(`❌ Countdown error for ${key}:`, err);
      clearInterval(room.interval);
      room.interval = null;
      setTimeout(() => startDrawCycle(key), 2000);
    }
  }, 1000);
}

async function runDraw(roomKey) {
  const room = getRoom(roomKey);
  if (!room) return console.error(`❌ No room found for key ${roomKey}`);

  try {
    const [agent, stakeStr] = roomKey.split("_");
    const stake = parseInt(stakeStr);
    const date = getDate();

    console.log(`🎯 Starting draw for ${roomKey}, shop=${room.shop || "null"}`);

    // ✅ Fetch only fresh tickets for this round
    const ticketsInDB = await Ticket.find({
      agent,
      shopName: room.shop,
      game: "Bingo",
      type: { $in: ["Placed", "Pending"] }, // Exclude old "Won" or "Lost"
      stake,
    }).lean();

    if (!ticketsInDB || ticketsInDB.length === 0) {
      console.warn(`⚠️ No active tickets found for ${roomKey}`);
      scheduleReset(roomKey, RESET_DELAY_MS);
      return;
    }

    // ✅ Build in-memory ticket cards
    const ticketsInRoom = ticketsInDB.map(t => ({
      player: t.player,
      agent: t.agent,
      shop: t.shopName,
      stake: t.stake,
      company: t.company,
      ticketId: t._id,
      cardMatrix: Array.isArray(t.data?.[0]?.Cartela) ? t.data[0].Cartela : [],
      cardFlat: (Array.isArray(t.data?.[0]?.Cartela) ? t.data[0].Cartela : []).flat(),
    }));

    // ✅ Generate a guaranteed winning sequence
    const { drawSequence, selected } = generateGuaranteedSequence(
      ticketsInRoom,
      room.primaryPattern,
      room.drawLength || 75
    );

    console.log(`🎲 Draw sequence ready (${drawSequence.length} numbers)`);

    broadcastToRoom(roomKey, {
      type: "drawStart",
      stake,
      pattern: room.primaryPattern,
      draw: room.drawNumber,
    });

    const drawn = [];
    room.status = "playing";
    room.winnerFound = false;

    for (let i = 0; i < drawSequence.length; i++) {
      const number = drawSequence[i];
      drawn.push(number);
      room.drawnNumbers = drawn;
      broadcastToRoom(roomKey, { type: "drawNumber", stake, number, index: i + 1 });
      console.log(`🎱 Drawn number ${number} (${i + 1}/${drawSequence.length})`);

      // ✅ Inline pattern check (no Worker crash)
      for (const p of ticketsInRoom) {
        const res = checkPatterns(p.cardMatrix, room.primaryPattern, drawn);
        if (res?.matchedPattern) {
          console.log(`🏅 Winner ${p.player} closed ${res.matchedPattern}`);
          room.winnerFound = true;
          broadcastToRoom(roomKey, { type: "drawStopped", stake });

          // ✅ include cardFlat when calling handleEndGame so correct card is used in bingoWin
          await handleEndGame(
            roomKey,
            [{ ...p, cardFlat: p.cardFlat }],
            drawn,
            room.primaryPattern
          );
          return;
        }
      }

      if (room.winnerFound) break;
      await wait(room.drawInterval || 2000);
    }

    // ✅ No winner → force one
    if (!room.winnerFound) {
      console.warn(`⚠️ No natural winner — forcing ${selected?.player}`);
      broadcastToRoom(roomKey, { type: "drawStopped", stake });
      await handleEndGame(roomKey, [selected], drawn, room.primaryPattern);
    }
  } catch (err) {
    console.error(`💥 runDraw crashed for ${roomKey}:`, err);
    scheduleReset(roomKey, RESET_DELAY_MS);
  }
}





// =======================================================
// FIXED handleEndGame(): guarantees correct winner card
// and prevents sending old winning cartella
// =======================================================
async function handleEndGame(roomKey, winners, drawnNumbers, pattern) {
  const room = rooms[roomKey];
  if (!room) return;

  broadcastToRoom(roomKey, { type: "drawStopped", stake: room.stake });

  // 1️⃣ Resolve winners and get payouts + balances
  const outcome = await resolveWinners(roomKey, winners, drawnNumbers.length, pattern);
  const { winPerPlayer = 0, winnerBalances = {} } = outcome;
  const winnerPids = new Set(winners.map((w) => w.player));

  // NEW: dedupe - send only one result per player per round (prevents multiple modals)
  const sentPlayers = new Set();

  // 2️⃣ Notify players
  for (const [pkey, bets] of players.entries()) {
    if (!Array.isArray(bets) || bets.length === 0) continue;

    for (const bet of bets) {
      if (bet.agent !== room.agent || bet.stake !== room.stake) continue;

      // NEW: only send one message per player
      if (sentPlayers.has(bet.player)) continue;

      const isWinner = winnerPids.has(bet.player);

      if (isWinner) {
        const winnerInfo = winners.find((w) => w.player === bet.player);
        const correctCard = winnerInfo?.cardFlat || bet.card;

        const res = checkPatterns(chunkIntoMatrix(correctCard, 5), pattern, drawnNumbers);
        const winCells = Array.isArray(res?.matchedCells) ? res.matchedCells : [];
        const winNumbers = extractWinNumbersFromFlatCard(correctCard, winCells);

        try {
          if (winnerInfo?.ticketId) {
            await Ticket.updateOne(
              { _id: winnerInfo.ticketId },
              {
                $set: {
                  WinCells: winCells,
                  WinNumbers: winNumbers,
                  DrawnNumbers: drawnNumbers,
                  WinPatternKey: pattern,
                  updatedAt: new Date(),
                },
              }
            );
          }
        } catch (e) {
          console.warn("⚠️ Failed to persist win details:", e?.message || e);
        }

        safeSend(bet.ws, {
          type: "bingoWin",
          player: bet.player,
          agent: bet.agent,
          shop: bet.shop,
          stake: bet.stake,
          payout: winPerPlayer,
          pattern,
          card: correctCard,
          cartelaId: bet.cartelaId || null,
          winningCells: winCells,
          newBalance: winnerBalances[bet.player],
          message: "🎉 Congratulations! You won this round.",
        });

        sentPlayers.add(bet.player);
      } else {
        safeSend(bet.ws, {
          type: "bingoLose",
          player: bet.player,
          agent: bet.agent,
          shop: bet.shop,
          stake: bet.stake,
          card: bet.card,
          message: "😢 You lost this round.",
        });

        sentPlayers.add(bet.player);
      }
    }
  }

  // 3️⃣ Stop draw and cleanup
  room.winnerFound = true;
  room.status = "finished";

  // ✅ Also immediately mark non-winners as Lost
  // FIX: fully scope to today + this game + this room to prevent cross-day updates
  try {
    await Ticket.updateMany(
      {
        agent: room.agent,
        shopName: room.shop,
        game: "Bingo",
        stake: room.stake,
        type: "Placed",
        player: { $nin: Array.from(winnerPids) },
      },
      { $set: { type: "Lost", updatedAt: new Date() } }
    );
  } catch (err) {
    console.error("⚠️ Failed to mark non-winner tickets as Lost:", err);
  }

  console.log(`🏁 Draw complete for ${roomKey} — winner(s): ${Array.from(winnerPids).join(", ")}`);

  // ✅ Schedule cleanup for next round
  scheduleReset(roomKey, RESET_DELAY_MS);
}



function shuffleArray(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function wait(ms) {
  return new Promise(res => setTimeout(res, ms));
}

// =======================================================
// CLEANER scheduleReset(): full memory + DB cleanup after draw
// =======================================================
async function scheduleReset(roomKey, delayMs = RESET_DELAY_MS) {
  const room = getRoom(roomKey);
  if (!room) return;

  // Stop all timers
  if (room.interval) clearInterval(room.interval);
  if (room._drawTimeout) clearTimeout(room._drawTimeout);
  if (room._postResultTimeout) clearTimeout(room._postResultTimeout);
  room.interval = room._drawTimeout = room._postResultTimeout = null;

  console.log(`♻️ Deep cleanup scheduled for ${roomKey} in ${delayMs}ms`);

  setTimeout(async () => {
    try {
      const [agent, stakeStr] = roomKey.split("_");
      const stake = parseInt(stakeStr, 10);
      const roomShop = room.shop || null;

      // CHANGE: do NOT filter by Date -> only unresolved "Placed" should exist anyway
      await Ticket.updateMany(
        { agent, shopName: roomShop, game: "Bingo", type: "Placed", stake },
        { $set: { type: "Lost", updatedAt: new Date() } }
      );

      // 2️⃣ Notify all clients to reset UI
      for (const ws of [...room.clients]) {
        safeSend(ws, {
          type: "roomReset",
          stake,
          message: "🧹 Room cleaned — new round starting...",
        });
      }

      // 3️⃣ Clear in-memory bets for this stake (but keep DB)
      for (const [pkey, bets] of [...players.entries()]) {
        if (!Array.isArray(bets)) continue;
        const keep = [];
        for (const bet of bets) {
          if (bet.agent === agent && bet.stake === stake) {
            tickets.delete(String(bet.ticketId)); // remove from cache only
          } else {
            keep.push(bet);
          }
        }
        if (keep.length === 0) players.delete(pkey);
        else players.set(pkey, keep);
      }

      // 4️⃣ Reset all in-room memory
      room.clients.clear();
      room.takenCartelas.clear();
      room.cartelaOwners.clear();
      room.status = "none";
      room.drawNumber += 1;
      room.countdown = room.maxTime;
      room._accumulatedMs = 0;
      room._lastTickMs = 0;
      room.winnerDeclared = false;
      room.resolving = false;
      room.winnerFound = false;
      room.drawnNumbers = [];
      room.drawIndex = 0;

      // 5️⃣ Reload pattern + timing for next round
      try {
        const setting = await getBingoSetting(agent, room.shop);
        room.primaryPattern = setting.primaryPattern;
        room.secondaryPattern = setting.secondaryPattern;
        room.secondaryEnabled = setting.secondaryEnabled;
        room.drawLength = setting.drawLength;
        room.shopEdge = setting.shopEdge;
        room.drawInterval = setting.drawIntervalMs;
        console.log(`♻️ Room ${roomKey} pattern reloaded (${room.primaryPattern})`);
      } catch (err) {
        console.warn(`⚠️ Pattern reload failed for ${roomKey}:`, err.message);
        room.primaryPattern = "anyHorizontal";
      }

      // 6️⃣ Broadcast new state for next round
      broadcastRoomStatus(roomKey);
      broadcastRoomUpdate(roomKey);
      broadcastCartelaStatus(roomKey);

      console.log(`✅ Room ${roomKey} fully cleaned and ready for next draw`);
      startDrawCycle(roomKey);
    } catch (err) {
      console.error(`❌ Cleanup error in ${roomKey}:`, err);
      setTimeout(() => startDrawCycle(roomKey), 2000);
    }
  }, delayMs);
}


/**
 * NEW: If the server stays up overnight, in-memory room/cartela state and players map can
 * contain yesterday's tickets. This clears only stale (non-today) state for this room key.
 */
function ensureRoomIsForToday(roomKey) {
  const room = getRoom(roomKey);
  if (!room) return;

  const today = getDate();
  if (room.currentDate === today) return;

  // CHANGE: do NOT clear anything on day change.
  // If cartela is money, it must carry over past midnight.
  console.warn(`🗓️ Day rollover for ${roomKey}: ${room.currentDate} -> ${today}. Carry-over enabled; keeping tickets/cartelas.`);
  room.currentDate = today;

  // optional: keep UI fresh
  broadcastCartelaStatus(roomKey);
  broadcastRoomStatus(roomKey);
  broadcastRoomUpdate(roomKey);
}

// ==================================================
// WEBSOCKET SERVER AND HANDLERS
// ==================================================

const WS_OPEN = 1;

function safeSend(ws, obj) {
  try {
    if (ws && ws.readyState === WS_OPEN) ws.send(JSON.stringify(obj));
  } catch (err) {
    console.error("Failed to send WebSocket message:", err);
  }
}

/**
 * Returns an active (OPEN) ws in this room for the same agent+player, or null.
 * Also removes stale/non-open sockets from room.clients.
 */
function findActivePlayerSocketInRoom(room, agent, player) {
  if (!room?.clients) return null;

  let found = null;
  for (const client of room.clients.values()) {
    // prune stale
    if (!client || client.readyState !== WS_OPEN) {
      room.clients.delete(client);
      continue;
    }
    if (client.agent === agent && client.player === player) {
      found = client;
      break;
    }
  }
  return found;
}

function chunkIntoMatrix(card, size) {
  const matrix = [];
  for (let i = 0; i < card.length; i += size) matrix.push(card.slice(i, i + size));
  return matrix;
}

// NEW: fix "getPlayerOwnedCartelas not defined" + return cartelas owned by this player in this room
function getPlayerOwnedCartelas(agent, player, room) {
  try {
    if (!room?.cartelaOwners) return [];
    const pkey = `${agent}_${player}`;
    const owned = [];
    for (const [cartelaId, owner] of room.cartelaOwners.entries()) {
      if (owner === pkey) owned.push(cartelaId);
    }
    return owned;
  } catch {
    return [];
  }
}

async function handleGetCartelaCard(ws, data) {
  try {
    // NEW: bind agent/player to token (prevents fetching someone else's cartela)
    if (!requirePlayerAuth(ws)) return;
    const agent = ws.auth.agent;
    const player = ws.auth.player;
    const { stake, cartelaId } = data || {};
    if (!stake || !cartelaId) {
      return safeSend(ws, { type: "error", message: "Missing parameters for getCartelaCard" });
    }

    const roomKey = getRoomKey(agent, stake);
    ensureRoomIsForToday(roomKey);

    // CHANGE: allow fetching carried ticket regardless of Date
    const ticket = await Ticket.findOne({
      agent,
      player,
      stake,
      game: "Bingo",
      order: cartelaId,
      type: { $in: ["Placed", "Pending"] },
    }).lean();

    if (!ticket || !ticket.data?.[0]?.Cartela) {
      return safeSend(ws, {
        type: "cartelaCard",
        stake,
        cartelaId,
        card: [],
        message: `No cartela found for ${cartelaId}`,
      });
    }

    const card = ticket.data[0].Cartela.flat();
    safeSend(ws, {
      type: "cartelaCard",
      stake,
      cartelaId,
      card,
      message: "Cartela card data sent",
    });

    console.log(`🧩 Sent cartelaCard for ${agent}_${player} cartela=${cartelaId}`);
  } catch (err) {
    console.error("❌ handleGetCartelaCard error:", err);
    safeSend(ws, { type: "error", message: err.message || "Failed to get cartela card" });
  }
}

async function handleRemoveCartela(ws, data) {
  try {
    // NEW: bind agent/player to token
    if (!requirePlayerAuth(ws)) return;
    const agent = ws.auth.agent;
    const player = ws.auth.player;
    const { stake, cartelaId, company } = data || {};
    if (!stake || !cartelaId) {
      return safeSend(ws, { type: "error", message: "Missing parameters for removeCartela" });
    }

    const roomKey = getRoomKey(agent, stake);
    ensureRoomIsForToday(roomKey);

    const room = getRoom(roomKey);
    if (!room)
      return safeSend(ws, { type: "error", message: `Room not found for stake ${stake}` });

    // ✅ safety: only allow cancel before draw starts
    if (room.status === "playing" || room.status === "finished") {
      return safeSend(ws, {
        type: "error",
        message: "Cannot cancel/refund cartela after the game has started.",
      });
    }

    const pkey = `${agent}_${player}`;
    const allBets = players.get(pkey) || [];
    const bet = allBets.find((b) => b.cartelaId === cartelaId);

    const owner = room.cartelaOwners.get(cartelaId);
    if (!owner) {
      return safeSend(ws, { type: "error", message: `Cartela ${cartelaId} not found in room.` });
    }
    if (owner !== pkey) {
      return safeSend(ws, { type: "error", message: `Cartela ${cartelaId} not owned by you.` });
    }

    // 🧹 Remove ownership in memory (prevents others taking it while we cancel)
    room.cartelaOwners.delete(cartelaId);
    room.takenCartelas.delete(cartelaId);

    let refundedBalance = null;
    let refundAmount = null;

    // ✅ SECURITY: derive refund from DB ticket (NOT from client "stake")
    const moneyKey = `money.0.${agent}`;
   

    // Atomically delete the exact ticket first to prevent double-refund
    const ticketFilter = {
      agent,
      player,
      stake: room.stake,              // trust server room stake
      game: "Bingo",
      order: cartelaId,
      type: "Placed",                 // only cancel active placed tickets
      ...(bet?.ticketId ? { _id: bet.ticketId } : {}),
    };

    const deletedTicket = await Ticket.findOneAndDelete(ticketFilter).lean();

    if (!deletedTicket) {
      // If nothing was deleted, do not refund (prevents double credit / fake cancels)
      return safeSend(ws, {
        type: "error",
        message: "No active ticket found to cancel (already cancelled or not placed).",
      });
    }

    refundAmount = Number(deletedTicket.stake || room.stake || 0);

    // 1️⃣ Refund stake (based on deleted ticket)
    const prevPath = `$${moneyKey}`;
    const refundDate = getDate();
    const refundTime = getTime();
    const playerDoc = await Player.findOneAndUpdate(
      { agent, phone: player },
      [
        { $set: { __prevBal: { $ifNull: [prevPath, 0] } } },
        { $set: { [moneyKey]: { $add: ["$__prevBal", refundAmount] } } },
        {
          $set: {
            transaction: {
              $slice: [
                {
                  $concatArrays: [
                    { $ifNull: ["$transaction", []] },
                    [{
                      company: deletedTicket.company || company,
                      agent,
                      shop: deletedTicket.shopName || room?.shop || "",
                      cashier: null,
                      money: refundAmount,
                      prevBalance: "$__prevBal",
                      balance: { $add: ["$__prevBal", refundAmount] },
                      date: refundDate,
                      time: refundTime,
                      state: "deposit",
                      game: "Bingo",
                      ticketId: deletedTicket?._id || null,
                    }],
                  ],
                },
                -30,
              ],
            },
          },
        },
        { $unset: "__prevBal" },
      ],
      { new: true }
    );
    refundedBalance = playerDoc?.money?.[0]?.[agent] || 0;

    // 2️⃣ Reverse PlayerReport (use deleted ticket's company if available)
    // Reverse report still uses today's Date (refund happened today)
    const date = getDate();
    await PlayerReport.findOneAndUpdate(
      { company: deletedTicket.company || company, agent, player, Date: date }, // FIX: date
      { $inc: { Stake: -refundAmount, GGR: -refundAmount, NetBalance: -refundAmount } },
      { upsert: true }
    );

    // 3️⃣ Remove only this bet from memory (if present)
    if (bet?.ticketId) {
      const updatedBets = allBets.filter((b) => b.cartelaId !== cartelaId);
      if (updatedBets.length > 0) players.set(pkey, updatedBets);
      else players.delete(pkey);
      tickets.delete(String(bet.ticketId));
    }

    // 🔊 Broadcast updated cartela availability
    const taken = Array.from(room.takenCartelas);
    for (const client of room.clients) {
      safeSend(client, { type: "cartelaStatus", stake: room.stake, taken });
    }

    // ✅ Send confirmation with updated balance
    safeSend(ws, {
      type: "cartelaRemoved",
      stake: room.stake,
      cartelaId,
      refunded: refundAmount,
      balance: refundedBalance,
      message: `Cartela ${cartelaId} removed successfully and refunded ${refundAmount} ETB.`,
    });

    recomputeAndBroadcast(roomKey);
  } catch (err) {
    console.error("❌ handleRemoveCartela error:", err);
    safeSend(ws, { type: "error", message: "Failed to remove cartela and refund." });
  }
}

async function handleGetMyCartelas(ws, data) {
  try {
    if (!requirePlayerAuth(ws)) return;
    const agent = ws.auth.agent;
    const player = ws.auth.player;

    const { stake } = data || {};
    if (!stake) return safeSend(ws, { type: "error", message: "Missing stake" });

    const key = getRoomKey(agent, stake);
    const room = getRoom(key);
    if (!room) return safeSend(ws, { type: "error", message: `Room not found for stake ${stake}` });

    // NEW: clear yesterday state before answering
    ensureRoomIsForToday(key);

    // 1) Prefer in-memory ownership
    let owned = getPlayerOwnedCartelas(agent, player, room);

    // 2) Fallback: rebuild from DB without Date filter (carry-over)
    if (!owned || owned.length === 0) {
      const rows = await Ticket.find({
        agent,
        player,
        stake,
        game: "Bingo",
        type: { $in: ["Placed", "Pending"] },
      }).select({ order: 1 }).lean();

      const pkey = `${agent}_${player}`;
      owned = (rows || []).map(r => r.order).filter(v => v != null);

      // reflect into room state (so cartelaStatus is consistent)
      for (const cartelaId of owned) {
        room.takenCartelas.add(cartelaId);
        room.cartelaOwners.set(cartelaId, pkey);
      }
    }

    return safeSend(ws, { type: "yourCartelas", stake, owned });
  } catch (err) {
    console.error("❌ handleGetMyCartelas error:", err);
    return safeSend(ws, { type: "error", message: err.message || "Failed to load cartelas" });
  }
}

function createBingoNamespace() {
  wssBingo = new WebSocketServer({ noServer: true });

  // NEW: basic inbound limit to avoid memory/CPU abuse
  const MAX_MESSAGE_BYTES = 64 * 1024;

  // NEW: rate limit + heartbeat (stability)
  const BINGO_RATE_WINDOW_MS = Number(process.env.BINGO_RATE_WINDOW_MS || 1000);
  const BINGO_RATE_MAX = Number(process.env.BINGO_RATE_MAX || 30);

  function rateLimitOk(ws) {
    const now = Date.now();
    if (!ws._rl) ws._rl = { ts: now, count: 0 };
    if (now - ws._rl.ts > BINGO_RATE_WINDOW_MS) ws._rl = { ts: now, count: 0 };
    ws._rl.count += 1;
    return ws._rl.count <= BINGO_RATE_MAX;
  }

  const pingInterval = setInterval(() => {
    try {
      for (const room of Object.values(rooms)) {
        if (!room?.clients) continue;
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

  wssBingo.on("close", () => clearInterval(pingInterval));

  // NOTE: req is passed from server.js via wssBingo.emit('connection', ws, req)
  wssBingo.on("connection", (ws, req) => {
    // NEW: heartbeat tracking
    ws.isAlive = true;
    ws.on("pong", () => { ws.isAlive = true; });

    // NEW: authenticate once per connection
    ws.auth = null;
    try {
      const token = readTokenFromReq(req);
      const payload = token ? verifyAuthToken(token) : null;
      ws.auth = normalizeAuthPayload(payload);
    } catch {
      ws.auth = null;
    }

    // keep compatibility with existing code that reads ws.agent/ws.player
    if (ws.auth) {
      ws.agent = ws.auth.agent;
      ws.player = ws.auth.player;
    }

    ws.on("message", async (raw) => {
      try {
        // NEW: rate limit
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

        // NEW: optionally accept token in-message to (re)authenticate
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

          case "joinRoom":
            // reject if client tries to override identity
            if (data?.agent && data?.player && !assertIdentity(ws, data.agent, data.player)) return;
            return handleJoinRoom(ws, data);

          case "leaveRoom":
            if (data?.agent && data?.player && !assertIdentity(ws, data.agent, data.player)) return;
            return handleLeaveRoom(ws, data);

          case "removeCartela":
            if (data?.agent && data?.player && !assertIdentity(ws, data.agent, data.player)) return;
            return handleRemoveCartela(ws, data);

          case "placeBet":
            if (data?.agent && data?.player && !assertIdentity(ws, data.agent, data.player)) return;
            return await handlePlaceBet(ws, data);

          case "getMyCartelas":
            if (data?.agent && data?.player && !assertIdentity(ws, data.agent, data.player)) return;
            return handleGetMyCartelas(ws, data);

          case "getCartelaCard":
            // optional: reject if client tries to override identity
            if (data?.agent && data?.player && !assertIdentity(ws, data.agent, data.player)) return;
            return handleGetCartelaCard(ws, data);

          case "getBingoHistory":
            if (data?.agent && data?.player && !assertIdentity(ws, data.agent, data.player)) return;
            return handleGetBingoHistory(ws, data);

          default:
            return;
        }
      } catch (err) {
        safeSend(ws, { type: "error", message: err.message || "Invalid message format" });
      }
    });

    ws.on("close", () => handleDisconnect(ws));
  });

  return { wss: wssBingo };
}

async function handleGetSummary(ws, data) {
  try {
    const { agent, shop } = data;
    if (!agent) {
      return safeSend(ws, { type: "error", message: "Agent required" });
    }

    // derive stakes from defaultTimes mapping so timing JSON for room list matches configured times
    const defaultStakes = Object.keys(defaultTimes).map(Number).sort((a, b) => a - b);

    const setting = await getBingoSetting(agent, shop);
    for (const stake of defaultStakes) {
      const key = getRoomKey(agent, stake);
      if (!rooms[key]) {
        rooms[key] = createRoom(stake);
        rooms[key].agent = agent;
        rooms[key].shop = shop || null;
        rooms[key].primaryPattern = setting.primaryPattern;
        rooms[key].secondaryPattern = setting.secondaryPattern;
        rooms[key].secondaryEnabled = setting.secondaryEnabled;
        rooms[key].drawLength = setting.drawLength;
        startDrawCycle(key);
        console.log(`🔄 Auto-initialized room ${key} with pattern=${setting.primaryPattern}`);
      }

      // NEW: prevent cross-day merge for long-running servers
      ensureRoomIsForToday(key);
    }

    const summary = await buildAgentSummary(agent);
    safeSend(ws, { type: "roomSummary", summary });
    ws.agent = agent;
    console.log(`✅ Sent room summary for agent=${agent}`);
  } catch (err) {
    console.error("❌ handleGetSummary error:", err);
    safeSend(ws, { type: "error", message: err.message || "Failed to get summary" });
  }
}

async function handlePlaceBet(ws, data) {
  try {
    // NEW: prevent impersonation — bind identity to token, do not trust message agent/player
    if (!requirePlayerAuth(ws)) return;

    const agent = ws.auth.agent;
    const player = ws.auth.player;
    const company = ws.auth.company || (data ? data.company : null);

    const { card, stake, cartelaId } = data || {};

    const agentDoc = await AdminModel.findOne({ username: agent }).lean();
    if (!agentDoc) return safeSend(ws, { type: "error", message: "Agent not found" });
    if (!agentDoc?.OnlineShop) return safeSend(ws, { type: "error", message: "Virtual shop not created" });

    const shop = agentDoc.OnlineShop;

    if (!Array.isArray(card) || card.length !== 25) {
      return safeSend(ws, { type: "error", message: "Invalid card format" });
    }

    if (!stake) {
      return safeSend(ws, { type: "error", message: "Missing stake" });
    }

    const key = getRoomKey(agent, stake);
    const room = getRoom(key);
    if (!room) return safeSend(ws, { type: "error", message: "Invalid stake room" });

    // NEW: ensure room has agent (some flows can create room without handleGetSummary)
    room.agent = room.agent || agent;

    // NEW: clear yesterday state before using this room
    ensureRoomIsForToday(key);

    room.shop = shop;

    // stamp socket identity (server-trusted)
    ws.agent = agent;
    ws.player = player;
    ws.roomKey = key;
    ws.stake = stake;

    // reject duplicate active socket for same phone in this room
    const existing = findActivePlayerSocketInRoom(room, agent, player);
    if (existing && existing !== ws) {
      return safeSend(ws, {
        type: "error",
        message: "This phone number is already connected in this room. Request cancelled.",
      });
    }

    // ensure this socket is registered for room events
    if (!room.clients.has(ws)) room.clients.add(ws);

    const pkey = `${agent}_${player}`;
    if (cartelaId) {
      const owner = room.cartelaOwners.get(cartelaId);
      if (owner && owner !== pkey) return safeSend(ws, { type: "error", message: "Cartela already taken" });
      room.takenCartelas.add(cartelaId);
      room.cartelaOwners.set(cartelaId, pkey);
    }

    const ticketResult = await processBingoTicket({
      company,
      agent,
      shopName: shop,
      player,
      data: [{ Cartela: chunkIntoMatrix(card, 5), stake }],
      stake,
      cartelaId,
      ws,
    });

    // NEW: persist bet in memory so handleEndGame can emit bingoWin/bingoLose
    const betObj = {
      ws,
      card, // always flat[25]
      stake: Number(stake),
      ticketId: ticketResult._id,
      company,
      agent,
      shop,
      cartelaId: cartelaId || null,
      player,
      Date: getDate(),
    };

    const existingBets = players.get(pkey) || [];
    // replace if same cartelaId already exists (reconnect/duplicate protection)
    const withoutSame = Array.isArray(existingBets)
      ? existingBets.filter(b => String(b?.cartelaId) !== String(betObj.cartelaId))
      : [];
    players.set(pkey, [...withoutSame, betObj]);
    tickets.set(String(ticketResult._id), betObj);

    // CHANGE: send ONE betAccepted with consistent shape (flat[25])
    safeSend(ws, {
      type: "betAccepted",
      draw: room.drawNumber,
      ticketId: ticketResult._id,
      balance: ticketResult.balance ?? (ticketResult.playerData?.money?.[0]?.[agent] || 0),
      card, // always flat[25]
      cartelaId: cartelaId || null,
      stake,
    });

    recomputeAndBroadcast(key);
  } catch (error) {
    console.error("❌ handlePlaceBet error:", error);
    safeSend(ws, { type: "error", message: error.message });
  }
}


async function handleJoinRoom(ws, data) {
  try {
    // NEW: bind agent/player to token
    if (!requirePlayerAuth(ws)) return;
    const agent = ws.auth.agent;
    const player = ws.auth.player;

    const { stake, shop } = data || {};
    if (!stake) return safeSend(ws, { type: "error", message: "Missing stake/agent/player" });

    const key = getRoomKey(agent, stake);
    const room = getRoom(key);
    if (!room) {
      return safeSend(ws, { type: "error", message: `Room not found for stake ${stake}` });
    }

    // NEW: clear yesterday state before reattaching/rebuilding
    ensureRoomIsForToday(key);

    // 🧩 Basic socket registration
    ws.roomKey = key;
    ws.agent = agent;
    ws.player = player;
    ws.shop = shop;
    ws.stake = stake;
    room.clients.add(ws);

    const pkey = `${agent}_${player}`;
    let bets = players.get(pkey);

    // 🧠 Case 1: Player already had tickets in memory
    if (reattachPlayerSocket(pkey, ws, room)) {
      bets = players.get(pkey);
      console.log(`🔁 ${pkey} rejoined room ${key} with ${bets.length} in-memory ticket(s)`);

      for (const bet of bets) {
        safeSend(ws, {
          type: "betAccepted",
          draw: room.drawNumber,
          ticketId: bet.ticketId,
          card: bet.card,
          cartelaId: bet.cartelaId,
          stake: bet.stake,
          message: "Reconnected to active game",
        });
      }
    }

    // 🧠 Case 2: No memory found → rebuild from DB
    if (!bets || bets.length === 0) {
      const activeTickets = await Ticket.find({
        agent,
        player,
        stake,
        game: "Bingo",
        type: { $in: ["Placed", "Pending"] },
      }).lean();

      if (activeTickets.length > 0) {
        const rebuilt = activeTickets.map(t => ({
          ws,
          card: (Array.isArray(t.data?.[0]?.Cartela) ? t.data[0].Cartela : []).flat(),
          stake: t.stake,
          ticketId: t._id,
          company: t.company,
          agent: t.agent,
          shop: t.shopName,
          cartelaId: t.order || null,
          player: t.player,
          // NEW: store ticket day
          Date: t.Date || getDate(),
        }));

        players.set(pkey, rebuilt);
        for (const bet of rebuilt) {
          room.takenCartelas.add(bet.cartelaId);
          room.cartelaOwners.set(bet.cartelaId, pkey);
          safeSend(ws, {
            type: "betAccepted",
            draw: room.drawNumber,
            ticketId: bet.ticketId,
            card: bet.card,
            cartelaId: bet.cartelaId,
            stake: bet.stake,
            message: "Rejoined active ticket from DB",
          });
        }

        console.log(`🧩 Restored ${rebuilt.length} ticket(s) from DB for ${pkey}`);
      }
    }

    // ✅ Send updated ownership info
    safeSend(ws, {
      type: "yourCartelas",
      stake,
      owned: getPlayerOwnedCartelas(agent, player, room),
    });

    safeSend(ws, {
      type: "cartelaStatus",
      stake,
      taken: Array.from(room.takenCartelas),
    });

    recomputeAndBroadcast(key);
  } catch (err) {
    console.error("❌ handleJoinRoom error:", err);
    safeSend(ws, { type: "error", message: err.message || "Failed to join room" });
  }
}

async function handleLeaveRoom(ws, data) {
  try {
    // NEW: bind agent/player to token
    if (!requirePlayerAuth(ws)) return;
    const agent = ws.auth.agent;
    const player = ws.auth.player;

    const { stake } = data || {};
    if (!stake) return safeSend(ws, { type: "error", message: "Missing agent/player/stake" });

    const roomKey = getRoomKey(agent, stake);
    const room = getRoom(roomKey);
    if (!room) return safeSend(ws, { type: "error", message: `Room not found for ${roomKey}` });

    const pkey = `${agent}_${player}`;
    const bets = players.get(pkey);

    // Always remove socket from active clients
    if (ws && room.clients.has(ws)) room.clients.delete(ws);

    if (Array.isArray(bets) && bets.length > 0) {
      // ✅ Preserve all tickets (soft leave)
      for (const bet of bets) {
        if (bet.ws === ws) bet.ws = null;
      }
      safeSend(ws, {
        type: "leftRoom",
        stake,
        message: `You have left room ${stake} (bets preserved)`,
      });
    } else {
      // ❌ No active bets — free everything
      freeAllCartelasOfPlayerInRoom(room, pkey);
      players.delete(pkey);
      safeSend(ws, {
        type: "leftRoom",
        stake,
        message: `You have left room ${stake}`,
      });
    }

    recomputeAndBroadcast(roomKey);

    if (room.clients.size === 0 && room.cartelaOwners.size === 0) {
      room.status = "none";
      room.countdown = room.maxTime;
      broadcastRoomStatus(roomKey);
    }

    const summary = await buildAgentSummary(agent);
    broadcastSummaryToAgent(agent, summary);
  } catch (err) {
    console.error("❌ handleLeaveRoom error:", err);
    safeSend(ws, { type: "error", message: err.message || "Failed to leave room" });
  }
}

// ==================================================
// UPGRADED: broadcastSummaryToAgent() with fallback broadcast
// ==================================================
function broadcastSummaryToAgent(agent, summary) {
  try {
    let totalSent = 0;
    const json = JSON.stringify({ type: "roomSummary", summary });

    // 1️⃣ Primary: broadcast to all connected room clients of this agent
    for (const room of Object.values(rooms)) {
      if (room.agent === agent && room.clients && room.clients.size > 0) {
        for (const client of room.clients.values()) {
          if (client && client.readyState === WS_OPEN) {
            client.send(json);
            totalSent++;
          }
        }
      }
    }

    // 2️⃣ Fallback: if no active clients in rooms, send to all active player sockets of this agent
    if (totalSent === 0) {
      for (const [pkey, bets] of players.entries()) {
        if (!Array.isArray(bets) || bets.length === 0) continue;

        for (const bet of bets) {
          if (bet.agent === agent && bet.ws && bet.ws.readyState === WS_OPEN) {
            bet.ws.send(json);
            totalSent++;
          }
        }
      }

      if (totalSent > 0) {
        console.log(`📡 Fallback summary broadcast → ${totalSent} player sockets for agent=${agent}`);
      }
    }

    // 3️⃣ Logging and diagnostics
    if (totalSent > 0) {
      console.log(`📢 Broadcasted updated summary to ${totalSent} client(s) of agent=${agent}`);
    } else {
      console.warn(`⚠️ No active sockets found for agent=${agent} during summary broadcast`);
    }
  } catch (err) {
    console.error("❌ broadcastSummaryToAgent error:", err);
  }
}



function handleDisconnect(ws) {
  const key = ws.roomKey;
  if (!key || !getRoom(key)) return;

  const room = getRoom(key);
  room.clients.delete(ws);

  if (ws.agent && ws.player) {
    const pkey = `${ws.agent}_${ws.player}`;
    const bets = players.get(pkey);

    if (Array.isArray(bets) && bets.length > 0) {
      // ✅ Soft disconnect: keep all cartelas, just clear sockets
      for (const bet of bets) {
        if (bet.ws === ws) bet.ws = null;
      }
      console.log(`⚡ Soft disconnect preserved ${bets.length} bets for ${pkey}`);
    } else {
      // ❌ No bets — free cartelas
      freeAllCartelasOfPlayerInRoom(room, pkey);
      players.delete(pkey);
      console.log(`🧹 Cleared cartelas for ${pkey} (no active bets)`);
    }
  }

  recomputeAndBroadcast(key);
}



async function broadcastRoomStatus(roomKey) {
  const room = rooms[roomKey];
  if (!room) return;

  const possibleWin = await calcJackpot(room); // ✅ awaited properly
  const payload = {
    type: "roomStatus",
    stake: room.stake,
    status: room.status,
    countdown: room.countdown,
    maxTime: room.maxTime,
    active: new Set(room.cartelaOwners.values()).size,
    possibleWin,
    drawNumber: room.drawNumber,
    primaryPattern: room.primaryPattern || "anyHorizontal",
  };

  broadcastToRoom(roomKey, payload);
}


function broadcastCartelaStatus(roomKey) {
  const room = rooms[roomKey];
  if (!room) return;
  const payload = {
    type: "cartelaStatus",
    stake: room.stake,
    taken: Array.from(room.takenCartelas),
  };
  broadcastToRoom(roomKey, payload);
}

async function broadcastRoomUpdate(roomKey) {
  const room = rooms[roomKey];
  if (!room) return;
  const activeCount = room.cartelaOwners ? new Set(room.cartelaOwners.values()).size : 0;
  const possibleWin = await calcJackpot(room); // ✅ now real-time from DB

  const payload = {
    type: "roomUpdate",
    stake: room.stake,
    active: activeCount,
    possibleWin,
  };
  broadcastToRoom(roomKey, payload);
}

// ==================================================
// Helper: Broadcast message to entire room
// ==================================================
// ==================================================
// UPGRADED: broadcastToRoom() with fallback broadcast
// ==================================================
function broadcastToRoom(roomKey, data) {
  try {
    const room = rooms[roomKey];
    if (!room) {
      console.warn(`⚠️ broadcastToRoom: Room not found for key ${roomKey}`);
      return;
    }

    const json = JSON.stringify(data);
    let totalSent = 0;

    // 1️⃣ Primary: send to all clients in this room
    if (room.clients && room.clients.size > 0) {
      for (const client of room.clients.values()) {
        if (client && client.readyState === WS_OPEN) {
          client.send(json);
          totalSent++;
        }
      }
    }

    // 2️⃣ Fallback: also broadcast to all player sockets with same agent & stake
    // (This ensures players who placed bets but didn’t call joinRoom still receive updates)
    if (totalSent === 0) {
      const [agent, stakeStr] = roomKey.split("_");
      const stake = parseInt(stakeStr);

      for (const [pkey, bets] of players.entries()) {
        if (!Array.isArray(bets) || bets.length === 0) continue;

        for (const bet of bets) {
          if (bet.agent === agent && bet.stake === stake && bet.ws && bet.ws.readyState === WS_OPEN) {
            bet.ws.send(json);
            totalSent++;
          }
        }
      }

      if (totalSent > 0)
        console.log(`📡 Fallback broadcast → ${totalSent} player sockets (agent=${room.agent}, stake=${stake})`);
    }

    // 3️⃣ Logging for debugging
    switch (data.type) {
      case "drawNumber":
        console.log(`🎱 Sent drawNumber ${data.number} → ${totalSent} clients in ${roomKey}`);
        break;
      case "drawStart":
        console.log(`🎬 Broadcast drawStart → ${roomKey} (${totalSent} clients)`);
        break;
      case "drawStopped":
        console.log(`🛑 Broadcast drawStopped → ${roomKey} (${totalSent} clients)`);
        break;
      case "roomStatus":
        console.log(`📊 roomStatus update → ${roomKey} (${totalSent} clients)`);
        break;
      case "roomUpdate":
        console.log(`🔄 roomUpdate broadcast → ${roomKey} (${totalSent} clients)`);
        break;
      default:
        if (totalSent === 0) console.warn(`⚠️ broadcastToRoom(${roomKey}) sent to 0 clients`);
        break;
    }
  } catch (err) {
    console.error(`❌ broadcastToRoom(${roomKey}) failed:`, err);
  }
}


async function buildAgentSummary(agent) {
  const summary = {};
  // use same mapping as defaultTimes so the lobby shows the correct timed rooms
  const stakes = Object.keys(defaultTimes).map(Number).sort((a, b) => a - b);

  for (const stake of stakes) {
    const key = getRoomKey(agent, stake);
    const room = rooms[key] || createRoom(stake);

    // ✅ Fetch current pattern from MongoDB
    let dbPattern = room.primaryPattern || "anyHorizontal";
    try {
      const setting = await getBingoSetting(agent, room.shop);
      dbPattern = setting.primaryPattern || dbPattern;
    } catch (err) {
      console.warn(`⚠️ buildAgentSummary failed to get pattern for ${key}:`, err.message);
    }

    const activeCount = room.cartelaOwners
      ? new Set(room.cartelaOwners.values()).size
      : 0;
    const possibleWin = await calcJackpot(room); // ✅ async

    summary[stake] = {
      active: activeCount,
      possibleWin,
      countdown: room.countdown,
      maxTime: room.maxTime,
      status: room.status,
      primaryPattern: dbPattern,
      drawNumber: room.drawNumber || 1,
    };
  }

  return summary;
}

async function calcJackpot(room) {
  try {
    if (!room || !room.agent || !room.stake) return 0;
    const { agent, shop, stake } = room;
    const count = room.takenCartelas?.size || 0;
    if (count === 0) return 0;

    // 🧠 Fetch the specific shop profile (not global agent doc)
    const shopDoc = await Shop.findOne({ agent, shopName: shop }).lean();
    if (!shopDoc || !shopDoc.BingoSetting) return count * stake;

    const shopEdge = parseFloat(shopDoc.BingoSetting.shopEdgePercent || 0);
    const totalCollected = count * stake;
    const totalAfterEdge = totalCollected - totalCollected * (shopEdge / 100);

    return totalAfterEdge;
  } catch (err) {
    console.error("calcJackpot error:", err);
    return 0;
  }
}

// =======================================================
// AUTO SUMMARY LOOP: push live countdowns to all lobby clients
// =======================================================
setInterval(async () => {
  try {
    // Collect all unique agents that have active rooms
    const activeAgents = new Set(Object.values(rooms).map(r => r.agent).filter(Boolean));

    for (const agent of activeAgents) {
      // Only send summary if at least one room is counting down
      const activeCountdownRooms = Object.values(rooms).filter(
        r => r.agent === agent && r.status === "countdown"
      );
      if (activeCountdownRooms.length === 0) continue;

      // Build the summary and broadcast to all clients watching that agent
      const summary = await buildAgentSummary(agent);
      broadcastSummaryToAgent(agent, summary);
    }
  } catch (err) {
    console.error("❌ Auto-summary broadcast error:", err);
  }
}, 2000); // run every 2 seconds

/**
 * Reattach a reconnecting socket to any existing in-memory bets for this agent+player.
 * Returns true if at least one bet was reattached.
 */
function reattachPlayerSocket(pkey, ws, room) {
  const bets = players.get(pkey);
  if (!Array.isArray(bets) || bets.length === 0) return false;

  let reattached = false;

  // Bind new socket to all bets for this player
  for (const bet of bets) {
    if (!bet) continue;
    if (bet.ws !== ws) {
      bet.ws = ws;
      reattached = true;
    }

    // Ensure cartela ownership is reflected in room state
    if (bet.cartelaId != null) {
      room.takenCartelas.add(bet.cartelaId);
      room.cartelaOwners.set(bet.cartelaId, pkey);
    }
  }

  // Ensure this socket receives broadcasts
  if (room?.clients) room.clients.add(ws);

  return reattached;
}

// NEW: helpers for history
function normalizeTicketStatus(type) {
  const t = String(type || "").toLowerCase();
  if (t === "won") return "win";
  if (t === "lost") return "lose";
  if (t === "pending" || t === "placed") return "pending";
  return t || "unknown";
}

function parsePlacedOnMs(placedOn) {
  // placedOn example: "YYYY-MM-DD HH:mm:ss"
  if (!placedOn) return null;
  const m = moment(String(placedOn), "YYYY-MM-DD HH:mm:ss", true);
  return m.isValid() ? m.valueOf() : null;
}

// NEW: WS handler - last 24h bingo history (player-bound)
async function handleGetBingoHistory(ws, data) {
  try {
    if (!requirePlayerAuth(ws)) return;
    const agent = ws.auth.agent;
    const player = ws.auth.player;

    const hours = Math.min(Math.max(Number(data?.hours || 24), 1), 168); // 1..168
    const limit = Math.min(Math.max(Number(data?.limit || 200), 1), 500);

    const sinceMs = Date.now() - hours * 60 * 60 * 1000;

    // query a superset, then filter by placedOn/createdAt
    const rows = await Ticket.find({
      agent,
      player,
      game: "Bingo",
      type: { $in: ["Placed", "Pending", "Won", "Lost"] },
    })
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();

    const items = (rows || [])
      .map((t) => {
        const placedMs = t.createdAt ? new Date(t.createdAt).getTime() : parsePlacedOnMs(t.placedOn);
        return { t, placedMs };
      })
      .filter(({ placedMs }) => placedMs == null || placedMs >= sinceMs) // if no time, still include
      .map(({ t }) => {
        const status = normalizeTicketStatus(t.type);
        const cartelaId = t.order ?? null;

        const patternsWon = Array.isArray(t.Win) ? t.Win : (t.Win ? [t.Win] : []);
        const winCells = Array.isArray(t.WinCells) ? t.WinCells : [];
        const winNumbers = Array.isArray(t.WinNumbers)
          ? t.WinNumbers
          : extractWinNumbersFromFlatCard(
              (Array.isArray(t.data?.[0]?.Cartela) ? t.data[0].Cartela : []).flat(),
              winCells
            );

        // optional: show selected cartela numbers (flattened) for UI
        const selectedCartela = (Array.isArray(t.data?.[0]?.Cartela) ? t.data[0].Cartela : []).flat();

        return {
          ticketId: String(t._id),
          status, // pending | lose | win
          placedOn: t.placedOn || null,
          date: t.Date || null,
          time: t.placedOn ? String(t.placedOn).split(" ")[1] : null,
          stake: Number(t.stake || 0),
          payout: Number(t.Payout || 0),
          patternType: t.WinPatternKey || patternsWon?.[0] || null,
          patterns: patternsWon,
          cartelaId,
          selectedCartela,
          winCells,
          winNumbers, // "win pattern number list"
        };
      });

    safeSend(ws, { type: "bingoHistory", hours, count: items.length, items });
  } catch (err) {
    console.error("❌ handleGetBingoHistory error:", err);
    safeSend(ws, { type: "error", message: err.message || "Failed to load bingo history" });
  }
}
// (no-op) Unrelated to Checkers resign/broadcastMatch issues.
module.exports = { createBingoNamespace };