const eventModel = require('../../../models/eventModel');
const TicketModel = require('../../../models/TicketModel');
const CashierReportModel = require('../../../models/cashierreportModel');
const { getDate, getTime, analyzeNumbers, isString } = require('../../../util/util');
const { updateAgentLimit } = require('../../reportUtil');
const MersenneTwister = require('mersenne-twister');
const generator = new MersenneTwister();
const adminModel = require('../../../models/adminModel');
const PlayerportModel = require('../../../models/playerportModel');
const PlayerModel = require('../../../models/playerModel');

const mongoose = require('mongoose');

/**
 * Generates an array of unique random numbers within a specified range.
 * @param {number} range
 * @param {number} outputCount
 * @returns {number[]}
 */
function RandomUniqueNum(range, outputCount) {
  const arr = [];
  for (let i = 1; i <= range; i++) arr.push(i);

  const Result = [];
  for (let i = 1; i <= outputCount; i++) {
    const random = Math.floor(generator.random() * (range - i));
    Result.push(arr[random]);
    arr[random] = arr[range - i];
  }
  return Result;
}

/**
 * Writes a completed KENO3 event for the previous draw of the agent.
 * Expects globals: KenoDraw3, KenoActiveAgents3
 */
const UpdateKenoEventDraw = async (agent, AgentList) => {
  try {
    const currentDate = getDate();
    const prevDrawStr = (KenoDraw3 - 1).toString();

    // Clean any duplicate rows for idempotency
    const existing = await eventModel.find({ agent, draw: prevDrawStr, date: currentDate });
    if (existing.length > 0) {
      await eventModel.deleteMany({ agent, draw: prevDrawStr, date: currentDate });
    }

    const evt = new eventModel({
      agent,
      gameType: 'KENO3',
      draw: prevDrawStr,
      winNumber: KenoActiveAgents3[agent]?.toString(),
      date: currentDate,
      status: 'Completed',
    });
    return await evt.save();
  } catch (error) {
    console.error('Error in UpdateKenoEventDraw:', error);
    throw error;
  }
};

/**
 * Retry helper for transient transaction errors.
 */
async function runWithTxnRetry(fn, { maxRetries = 5, baseDelayMs = 50 } = {}) {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      const isTransient =
        err?.errorLabels?.includes('TransientTransactionError') ||
        err?.errorLabels?.includes('UnknownTransactionCommitResult');

      if (!isTransient || attempt >= maxRetries) {
        throw err;
      }
      const delay = baseDelayMs * Math.pow(2, attempt) + Math.floor(Math.random() * 50);
      await new Promise((r) => setTimeout(r, delay));
      attempt++;
    }
  }
}

/**
 * Updates winning tickets and synchronized reports for a given agent.
 * Expects globals: KenoActiveAgents3, KenoDraw3
 */
const UpdateWinTickets = async (Tickets, company, agent, odds, AgentList) => {
  try {
    // 1) Write the event row (best-effort, outside txn)
    try {
      await UpdateKenoEventDraw(agent, AgentList);
    } catch (e) {
      console.error(`UpdateKenoEventDraw failed for agent ${agent}:`, e);
    }

    // 2) Build all per-ticket results + per-actor aggregates
    const ActiveCashier = {};
    const ActivePlayer = {};
    const ticketUpdates = [];

    const drawResult = KenoActiveAgents3[agent] || [];
    const prevDraw = (KenoDraw3 - 1);

    for (const ticket of Tickets) {
      let totalWin = 0;
      const win = [];

      for (const numbers of ticket.data) {
        try {
          const stakeNum = Math.abs(parseFloat(numbers.stake) || 0);
          const pick = numbers.length;

          let odd = 0;
          let hits = [];
          let winJackpot = Array.isArray(drawResult) ? drawResult : analyzeNumbers(drawResult);

          if (isString(pick)) {
            const resultStr = analyzeNumbers(drawResult);
            odd = (pick === 'HEADS' || pick === 'TAILS') ? (resultStr === pick ? 2 : 0) : 0;
            hits = (resultStr === pick) ? [pick] : [];
          } else {
            const chosen = Array.isArray(pick) ? pick : [];
            hits = chosen.filter((n) => drawResult?.includes(n));
            const len = chosen.length;
            odd = (odds?.[len]?.[hits.length]) || 0;
          }

          const betWin = Math.abs(odd * stakeNum);
          totalWin += betWin;

          win.push({
            id: ticket._id,
            KenoDraw: prevDraw,
            stake: stakeNum,
            time: ticket.placedOn,
            odd: odd,
            Numbers: pick,
            WinJackpotNumber: isString(pick) ? analyzeNumbers(drawResult) : drawResult,
            Win: isString(pick)
              ? (analyzeNumbers(drawResult) === pick ? [pick] : [])
              : (hits.length > 0 ? hits : []),
            BetWin: betWin,
            spinGroup: '',
          });
        } catch (err) {
          console.error(`Error processing numbers for ticket ${ticket._id}:`, err);
        }
      }

      const wonCount = win.some(w => (w.BetWin || 0) > 0) ? 1 : 0;
      if (!ticket.player) {
        const key = ticket.placedBy;
        if (!ActiveCashier[key]) ActiveCashier[key] = [0, 0, 0];
        ActiveCashier[key][1] += totalWin;
        ActiveCashier[key][2] += wonCount;
      } else {
        const key = ticket.player;
        if (!ActivePlayer[key]) ActivePlayer[key] = [0, 0, 0];
        ActivePlayer[key][1] += totalWin;
        ActivePlayer[key][2] += wonCount;
      }

      ticketUpdates.push({
        updateOne: {
          filter: { _id: ticket._id },
          update: {
            $set: {
              Unclaimed: totalWin,
              TotalWin: totalWin,
              Win: win,
            },
          },
          upsert: false,
        },
      });
    }

    // 3) Execute all writes in ONE transaction with fallback for non-replica Mongo
    let txnSucceeded = false;
    try {
      await runWithTxnRetry(async () => {
        const session = await mongoose.startSession();
        try {
          await session.withTransaction(async () => {
            const writeConcern = { w: 'majority' };

            // Tickets bulk update
            if (ticketUpdates.length > 0) {
              await TicketModel.bulkWrite(ticketUpdates, {
                session,
                ordered: false,
                writeConcern,
              });
            }

            // Cashier/Player/Wallet reports
            await updateKenoCashierReport(company, agent, ActiveCashier, ActivePlayer, session);

          }, {
            readConcern: { level: 'majority' },
            writeConcern: { w: 'majority' },
            readPreference: 'primary',
          });
          txnSucceeded = true;
        } finally {
          session.endSession();
        }
      });
    } catch (txErr) {
      if (txErr?.code === 20 || /Transaction numbers/i.test(txErr?.message)) {
        console.warn('⚠️ MongoDB standalone detected — retrying UpdateWinTickets without transaction...');
        if (ticketUpdates.length > 0) {
          await TicketModel.bulkWrite(ticketUpdates, { ordered: false });
        }
        await updateKenoCashierReport(company, agent, ActiveCashier, ActivePlayer, null);
        txnSucceeded = true;
      } else {
        throw txErr;
      }
    }

    // 4) Update agent limit AFTER successful commit or fallback
    if (txnSucceeded) {
      try {
        await updateAgentLimit(company, agent);
      } catch (err) {
        console.error('updateAgentLimit post-commit failed:', err);
      }
    }

  } catch (error) {
    console.error('Error in UpdateWinTickets:', error);
    throw new Error('Internal Server Error');
  }
};

/**
 * Updates the cashier report and player port + wallet for Keno.
 * NOTE: must be called INSIDE an active transaction; pass the session.
 */
const updateKenoCashierReport = async (company, agent, ActiveCashier, ActivePlayer, session) => {
  const currentDate = getDate();

  if (!ActiveCashier || typeof ActiveCashier !== 'object') {
    throw new Error('Invalid ActiveCashier data');
  }
  if (!ActivePlayer || typeof ActivePlayer !== 'object') {
    throw new Error('Invalid ActivePlayer data');
  }

  const writeConcern = { w: 'majority' };

  // Cashier bulk ops
  const cashierBulkOperations = Object.keys(ActiveCashier).map((Cashier) => {
    const unclaimedCount = Number(ActiveCashier[Cashier]?.[2] || 0);
    const unclaimedAmount = Number(ActiveCashier[Cashier]?.[1] || 0);
    if (!Number.isFinite(unclaimedCount) || !Number.isFinite(unclaimedAmount)) return null;

    return {
      updateOne: {
        filter: { Cashier, Date: currentDate },
        update: {
          $setOnInsert: { Cashier, Date: currentDate, Company: company, Agent: agent },
          $inc: {
            UnclaimedCount: unclaimedCount,
            UnclaimedAmount: unclaimedAmount,
            GGR: -unclaimedAmount,
          },
        },
        upsert: true,
      },
    };
  }).filter(Boolean);

  // Player report bulk ops
  const playerBulkOperations = Object.keys(ActivePlayer).map((PlayerPhone) => {
    const playerKey = String(PlayerPhone);
    const unclaimedCount = Number(ActivePlayer[PlayerPhone]?.[2] || 0);
    const unclaimedAmount = Number(ActivePlayer[PlayerPhone]?.[1] || 0);
    if (!Number.isFinite(unclaimedCount) || !Number.isFinite(unclaimedAmount)) return null;

    return {
      updateOne: {
        filter: { agent, player: playerKey, Date: currentDate },
        update: {
          $setOnInsert: { agent, player: playerKey, Date: currentDate, company },
          $inc: {
            UnclaimedCount: unclaimedCount,
            UnclaimedAmount: unclaimedAmount,
            GGR: -unclaimedAmount,
          },
        },
        upsert: true,
      },
    };
  }).filter(Boolean);

  const playerPhones = Object.keys(ActivePlayer).map((phone) => String(phone));
  const playerBalanceMap = new Map();
  if (playerPhones.length > 0) {
    const players = await PlayerModel.find(
      { phone: { $in: playerPhones }, agentlist: { $in: [agent] } },
      { phone: 1, money: 1 }
    ).session(session);
    players.forEach((player) => {
      playerBalanceMap.set(
        String(player.phone),
        Number(player?.money?.[0]?.[agent] || 0)
      );
    });
  }

  // Player wallet updates
  const playerAccountBulkOperations = Object.keys(ActivePlayer).map((PlayerPhone) => {
    const playerKey = String(PlayerPhone);
    const unclaimedAmount = Number(ActivePlayer[PlayerPhone]?.[1] || 0);
    if (!Number.isFinite(unclaimedAmount)) return null;
    if (unclaimedAmount <= 0) return null;

    const agentKey = `money.0.${agent}`;
    const currentBalance = Number(playerBalanceMap.get(playerKey) || 0);
    const newBalance = currentBalance + unclaimedAmount;
    return {
      updateOne: {
        filter: { phone: playerKey, agentlist: { $in: [agent] } },
        update: {
          $set: { [agentKey]: newBalance },
          $push: {
            transaction: {
              $each: [{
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
                game: "Keno3",
              }],
              $slice: -30,
            },
          },
        },
      },
    };
  }).filter(Boolean);

  if (cashierBulkOperations.length > 0) {
    await CashierReportModel.bulkWrite(cashierBulkOperations, {
      session,
      ordered: false,
      writeConcern,
    });
  }

  if (playerBulkOperations.length > 0) {
    await PlayerportModel.bulkWrite(playerBulkOperations, {
      session,
      ordered: false,
      writeConcern,
    });
  }

  if (playerAccountBulkOperations.length > 0) {
    await PlayerModel.bulkWrite(playerAccountBulkOperations, {
      session,
      ordered: false,
      writeConcern,
    });
  }
};

module.exports = {
  UpdateKenoEventDraw,
  UpdateWinTickets,
  RandomUniqueNum,
};
