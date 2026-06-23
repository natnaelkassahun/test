"use strict";

const { WebSocketServer } = require("ws");
const crypto = require("crypto");
const moment = require("moment");

const Ticket = require("../../models/TicketModel");
const Player = require("../../models/playerModel");
const PlayerReport = require("../../models/playerportModel");

let jwt = null;
try { jwt = require("jsonwebtoken"); } catch { jwt = null; }

const WS_OPEN = 1;

// -----------------------------
// LuckyLoot (Multi Hot 5 style RTP)
// -----------------------------
// IMPORTANT FIXES:
// 1) NO stake refund on wins (credit winnings only)  ✅ standard RTP definition
// 2) Apply payout scaling so long-run RTP targets ~96% (Multi Hot 5 typical) ✅
// 3) Reports: Payout stats count ONLY winnings, not bet refund ✅
// 4) Ticket: Payout/TotalWin store winnings (credited amount) ✅

// symbols / paytable (your original)
const SYMBOLS = ["🍑", "🍉", "🍒", "🍇", "💎", "🍀", "🃏"];
const WILD = "🃏";
const PAYTABLE = {
  "🃏": 40,
  "💎": 30,
  "🍀": 18,
  "🍇": 12,
  "🍒": 8,
  "🍉": 6,
  "🍑": 4,
};
const SYMBOL_WEIGHTS = [12, 12, 10, 10, 6, 4, 1];

// multipliers (keep your list, but you can change later)
const MULTIPLIERS = [1, 2, 3, 4, 5];

// RTP tuning:
// Your original math (with these exact symbols/paytable/paylines/multipliers) has EV >> 1.
// We scale down the raw winnings so long-run RTP ~= TARGET_RTP.
// You can override with env if you tweak paytable/multipliers later.
const TARGET_RTP = Number(process.env.LUCKYLOOT_TARGET_RTP || 0.96);

// This value is calibrated for YOUR current structure to land near ~0.96 RTP.
// If you change PAYTABLE / MULTIPLIERS / paylines / symbol weights, update this.
const DEFAULT_PAYOUT_SCALE = Number(process.env.LUCKYLOOT_PAYOUT_SCALE || 17.48);

// Safety: don’t allow bad scale values
const PAYOUT_SCALE = Number.isFinite(DEFAULT_PAYOUT_SCALE) && DEFAULT_PAYOUT_SCALE > 0
  ? DEFAULT_PAYOUT_SCALE
  : 17.48;

function getDate() {
  return moment().format("YYYY-MM-DD");
}
function getTime() {
  return moment().format("HH:mm:ss");
}

function safeSend(ws, obj) {
  try {
    if (ws && ws.readyState === WS_OPEN) ws.send(JSON.stringify(obj));
  } catch {}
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

function readTokenFromReqMeta(req) {
  try {
    const u = new URL(req.url, "http://localhost");
    const t = u.searchParams.get("token");
    if (t) return t;
  } catch {}
  const auth = req?.headers?.authorization || req?.headers?.Authorization;
  if (typeof auth === "string") {
    const m = auth.match(/^Bearer\s+(.+)$/i);
    if (m && m[1]) return m[1].trim();
  }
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

function weightedSymbolIndex() {
  const total = SYMBOL_WEIGHTS.reduce((s, w) => s + w, 0);
  let roll = crypto.randomInt(0, total);
  for (let i = 0; i < SYMBOL_WEIGHTS.length; i++) {
    roll -= SYMBOL_WEIGHTS[i];
    if (roll < 0) return i;
  }
  return 0;
}

function buildGridFromCenters(centers) {
  return centers.map((centerIndex) => {
    const topIndex = (centerIndex - 1 + SYMBOLS.length) % SYMBOLS.length;
    const bottomIndex = (centerIndex + 1) % SYMBOLS.length;
    return [SYMBOLS[topIndex], SYMBOLS[centerIndex], SYMBOLS[bottomIndex]];
  });
}

function resolveLineWinSymbol(symbols) {
  let base = null;
  for (const s of symbols) {
    if (s !== WILD) { base = s; break; }
  }
  if (!base) base = WILD;
  for (const s of symbols) {
    if (s !== base && s !== WILD) return null;
  }
  return base;
}

function evaluatePaylines(grid) {
  const paylines = [
    [0, 0, 0],
    [1, 1, 1],
    [2, 2, 2],
    [0, 1, 2],
    [2, 1, 0],
  ];

  let total = 0;
  const wins = [];
  for (let i = 0; i < paylines.length; i++) {
    const line = paylines[i];
    const symbols = line.map((rowIdx, reelIdx) => grid[reelIdx][rowIdx]);
    const winSymbol = resolveLineWinSymbol(symbols);
    if (winSymbol) {
      total += PAYTABLE[winSymbol] || 0;
      wins.push(i);
    }
  }
  return { totalBaseWin: total, winningLines: wins };
}

// Convert raw payout to scaled winnings targeting desired RTP
function calcWinnings({ totalBaseWin, bet, multiplier }) {
  // raw win before scaling (your original math)
  const raw = Math.max(0, Math.floor(totalBaseWin * bet * multiplier));

  // scaled winnings (credited amount)
  const scaled = Math.max(0, Math.floor(raw / PAYOUT_SCALE));

  return { rawWin: raw, winAmount: scaled };
}

async function createLuckyLootTicket({ agent, player, company, stake, data, shop }) {
  const date = getDate();
  const ticketData = {
    company,
    agent,
    shopName: shop || "",
    player,
    gameID: "LuckyLoot",
    game: "LuckyLoot",
    type: "Placed",
    placedBy: player,
    Date: date,
    placedOn: `${date} ${getTime()}`,
    stake,
    bet: stake,
    Payout: 0,     // will be set to WINNINGS (credited) later
    TotalWin: 0,   // winnings (credited)
    data: [data],
  };
  return new Ticket(ticketData).save();
}

async function updatePlayerReportOnBet({ agent, player, company, stake }) {
  const date = getDate();
  await PlayerReport.findOneAndUpdate(
    { company, agent, player, Date: date },
    {
      $setOnInsert: { company, agent, player, Date: date },
      $inc: { tickets: 1, Stake: stake, GGR: stake, NetBalance: stake },
    },
    { upsert: true }
  );
}

async function updatePlayerReportOnPayout({ agent, player, company, payout }) {
  // payout here MUST be only WINNINGS (credited amount), NOT bet refund
  if (!Number.isFinite(payout) || payout <= 0) return;
  const date = getDate();
  await PlayerReport.findOneAndUpdate(
    { company, agent, player, Date: date },
    { $inc: { UnclaimedAmount: payout, UnclaimedCount: 1, GGR: -payout } },
    { upsert: true }
  );
}

function createLuckyLootNamespace() {
  const wss = new WebSocketServer({ noServer: true });

  wss.on("connection", (ws, req) => {
    ws._connId = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;

    const reqToken = readTokenFromReqMeta(req);
    if (reqToken && jwt) {
      try {
        const payload = verifyAuthToken(reqToken);
        const auth = normalizeAuthPayload(payload || {});
        if (auth) ws.auth = auth;
      } catch {}
    }

    ws.on("message", async (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }

      const type = String(msg?.type || "");
      if (!type) return;

      if (type === "luckylootSubscribe") {
        const t = readTokenFromMsg(msg) || reqToken;

        if (t && jwt) {
          try {
            const payload = verifyAuthToken(t);
            const auth = normalizeAuthPayload({ ...payload, ...msg });
            if (auth) ws.auth = auth;
          } catch {}
        } else {
          const auth = normalizeAuthPayload(msg);
          if (auth) ws.auth = auth;
        }

        if (!ws?.auth?.agent || !ws?.auth?.player) {
          safeSend(ws, { type: "error", message: "Unauthorized" });
          return;
        }

        const playerDoc = await Player.findOne({ agent: ws.auth.agent, phone: ws.auth.player }).lean();
        const balance = Number(playerDoc?.money?.[0]?.[ws.auth.agent] || 0);

        safeSend(ws, {
          type: "luckylootSubscribed",
          balance,
          agent: ws.auth.agent,
          player: ws.auth.player,
          rtpTarget: TARGET_RTP,
          payoutScale: PAYOUT_SCALE,
        });
        return;
      }

      if (type === "luckylootSpin") {
        if (!ws?.auth?.agent || !ws?.auth?.player) {
          safeSend(ws, { type: "error", message: "Unauthorized" });
          return;
        }

        const bet = Math.max(1, Math.floor(Number(msg.bet || 0)));
        if (!Number.isFinite(bet) || bet <= 0) {
          safeSend(ws, { type: "error", message: "Invalid bet" });
          return;
        }

        const agent = ws.auth.agent;
        const player = ws.auth.player;
        const company = ws.auth.company || msg.company || "";
        const shop = msg.shop || "";

        const moneyKey = `money.0.${agent}`;

        // we do best-effort refund if a later error happens after debit
        let debited = false;

        try {
          const updatedPlayer = await Player.findOneAndUpdate(
            { agent, phone: player, [moneyKey]: { $gte: bet } },
            { $inc: { [moneyKey]: -bet } },
            { new: true }
          );

          if (!updatedPlayer) {
            safeSend(ws, { type: "error", message: "Not enough balance" });
            return;
          }
          debited = true;

          const balanceAfterDebit = Number(updatedPlayer?.money?.[0]?.[agent] || 0);
          const prevBalanceBeforeDebit = Math.max(0, balanceAfterDebit + Number(bet || 0));

          await updatePlayerReportOnBet({ agent, player, company, stake: bet });

          // spin result
          const centers = Array.from({ length: 3 }, () => weightedSymbolIndex());
          const grid = buildGridFromCenters(centers);

          const multiplierIndex = crypto.randomInt(0, MULTIPLIERS.length);
          const multiplier = MULTIPLIERS[multiplierIndex];

          const lineResult = evaluatePaylines(grid);

          // baseWin is your "totalBaseWin * bet" (for display/debug)
          const baseWin = lineResult.totalBaseWin * bet;

          // Calculate scaled winnings for Multi Hot 5 style RTP
          const { rawWin, winAmount } = calcWinnings({
            totalBaseWin: lineResult.totalBaseWin,
            bet,
            multiplier,
          });

          // IMPORTANT: credit ONLY winnings (no stake refund)
          const creditAmount = winAmount;

          // Save ticket
          const ticket = await createLuckyLootTicket({
            agent,
            player,
            company,
            stake: bet,
            shop,
            data: {
              centers,
              grid,
              multiplier,
              winningLines: lineResult.winningLines,
              baseWin,
              rawWin,       // unscaled (debug)
              winAmount,    // scaled winnings (credited)
              payoutScale: PAYOUT_SCALE,
              rtpTarget: TARGET_RTP,
            },
          });

          // log ticket transaction (bet)
          await Player.updateOne(
            { agent, phone: player },
            {
              $push: {
                transaction: {
                  $each: [{
                    company,
                    agent,
                    shop: shop || "",
                    cashier: null,
                    money: bet,
                    prevBalance: prevBalanceBeforeDebit,
                    balance: balanceAfterDebit,
                    date: getDate(),
                    time: getTime(),
                    state: "ticket",
                    game: "LuckyLoot",
                    ticketId: ticket._id,
                  }],
                  $slice: -30,
                },
              },
            }
          );

          await Ticket.updateOne(
            { _id: ticket._id },
            {
              $set: {
                type: creditAmount > 0 ? "Won" : "Lost",
                // store what you actually credited:
                Payout: creditAmount,
                TotalWin: creditAmount,
                data: [{
                  centers,
                  grid,
                  multiplier,
                  winningLines: lineResult.winningLines,
                  baseWin,
                  rawWin,
                  winAmount,
                  payoutScale: PAYOUT_SCALE,
                  rtpTarget: TARGET_RTP,
                }],
                updatedAt: new Date(),
              },
            }
          );

          let balance = Number(updatedPlayer?.money?.[0]?.[agent] || 0);

          if (creditAmount > 0) {
            const playerBefore = await Player.findOne({ agent, phone: player }).lean();
            const currentBalance = Number(playerBefore?.money?.[0]?.[agent] || 0);
            const newBalance = currentBalance + creditAmount;
            await Player.updateOne(
              { agent, phone: player },
              {
                $set: { [moneyKey]: newBalance },
                $push: {
                  transaction: {
                    $each: [{
                      company,
                      agent,
                      shop: shop || "",
                      cashier: null,
                      money: creditAmount,
                      prevBalance: currentBalance,
                      balance: newBalance,
                      date: getDate(),
                      time: getTime(),
                      state: "win",
                      game: "LuckyLoot",
                      ticketId: ticket._id,
                    }],
                    $slice: -30,
                  },
                },
              }
            );
            balance = newBalance;

            // report ONLY winnings
            await updatePlayerReportOnPayout({ agent, player, company, payout: creditAmount });
          }

          safeSend(ws, {
            type: "luckylootSpinResult",
            centers,
            multiplierIndex,
            multiplier,
            winningLines: lineResult.winningLines,

            bet,
            baseWin,

            // keep both fields so UI can show either:
            rawWin,            // old unscaled computed win (debug)
            winAmount,         // scaled winnings (credited)
            credited: creditAmount,

            // If your UI expects "payout" key, point it to winnings:
            payout: creditAmount,

            // If you want to display total return without crediting it:
            totalReturnDisplay: creditAmount > 0 ? (bet + creditAmount) : 0,

            payoutScale: PAYOUT_SCALE,
            rtpTarget: TARGET_RTP,

            balance,
            ticketId: ticket._id,
          });
        } catch (err) {
          // best-effort refund if we already debited bet
          if (debited) {
            try {
              await Player.updateOne(
                { agent, phone: player },
                { $inc: { [moneyKey]: bet } }
              );
            } catch {}
          }
          safeSend(ws, { type: "error", message: "Spin failed" });
        }
      }
    });
  });

  return { wss };
}

module.exports = { createLuckyLootNamespace };