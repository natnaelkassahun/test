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
 * @param {number} range - The range of numbers.
 * @param {number} outputCount - Number of random numbers to generate.
 * @returns {Array} - Array of unique random numbers.
 */
function RandomUniqueNum(range, outputCount) {
    let arr = [];

    for (let i = 1; i <= range; i++) {
        arr.push(i);
    }

    const Result = [];

    for (let i = 1; i <= outputCount; i++) {
        const random = Math.floor(generator.random() * (range - i));
        Result.push(arr[random]);
        arr[random] = arr[range - i];
    }

    return Result;
}

/**
 * Updates the Keno event draw for a given agent and updates KenoDraw if necessary.
 * @param {string} agent - The agent username.
 * @param {Array} AgentList - List of agents involved.
 */
const UpdateKenoEventDraw = async (agent, AgentList) => {
    try {
        const currentDate = getDate();
        const val = await eventModel.find({ agent, draw: (KenoDraw2-1).toString(), date: currentDate });

        if (val.length > 0) {
            await eventModel.deleteMany({ agent, draw: (KenoDraw2-1).toString(), date: currentDate });
        }

        const events = new eventModel({
            agent,
            gameType: "KENO2",
            draw: (KenoDraw2-1).toString(),
            winNumber: KenoActiveAgents2[agent].toString(),
            date: currentDate,
            status: "Completed"
        });

        const seved = await events.save();
        return seved
    } catch (error) {
        console.error("Error in UpdateKenoEventDraw:", error);
        throw error;
    }
};




/**
 * Updates winning tickets for a given agent based on KenoActiveAgents and agent odds.
 * @param {string} agent - The agent username.
 * @param {Object} odds - Odds configuration for the agent.
 * @param {Array} AgentList - List of agents involved.
 */
const UpdateWinTickets = async (Tickets,company, agent, odds, AgentList) => {
  try {
    let ActiveCashier = {};
    let ActivePlayer = {};
    let updatePromises = [];
    let agentTotalWin = 0;

    // Fetch relevant tickets
    const tickets = Tickets
    
    // Update Keno event draw
    try {
      await UpdateKenoEventDraw(agent, AgentList);
    } catch (error) {
      console.error(`Error updating Keno event draw for agent ${agent}:`, error);
    }

    // Process each ticket
    for (const ticket of tickets) {
      try {
        let totalWin = 0;
        const win = [];

        for (const numbers of ticket.data) {
          let intersection;
          let odd;
          try {
            const length = numbers.length;
            if(isString(length)){
              intersection = length
              if(analyzeNumbers(KenoActiveAgents2[agent]) === length){
                odd =  length === "HEADS" || length === "TAILS" ? 2 : 4
              }else{
                odd =  0
              }
              
            }else{
              intersection = length.filter((element) =>
                KenoActiveAgents2[agent]?.includes(element)
              );
              odd = odds[length.length]?.[intersection.length] || 0;
            }
            
            

            win.push({
              id: ticket._id,
              KenoDraw: KenoDraw2 - 1,
              stake: Math.abs(numbers.stake),
              time: ticket.placedOn,
              odd: odd,
              Numbers: length,
              WinJackpotNumber: isString(length) ? analyzeNumbers(KenoActiveAgents2[agent]) : KenoActiveAgents2[agent],
              Win: isString(length) ? analyzeNumbers(KenoActiveAgents2[agent]) === length ? length : "" : intersection.length > 0 ? intersection : [],
              BetWin: Math.abs(odd * numbers.stake),
              spinGroup: "",
            });

            totalWin += Math.abs(odd * parseInt(numbers.stake, 10));
          } catch (error) {
            console.error(
              `Error processing ticket numbers for ticket ${ticket._id}:`,
              error
            );
          }
        }

        agentTotalWin += totalWin;

        // Update ActiveCashier or ActivePlayer based on ticket type
        if (!ticket.player) {
          if (ActiveCashier[ticket.placedBy]) {
            ActiveCashier[ticket.placedBy][1] += totalWin;
            if (totalWin > 0) {
              ActiveCashier[ticket.placedBy][2] += 1;
            }
          } else {
            ActiveCashier[ticket.placedBy] = [0, totalWin, totalWin > 0 ? 1 : 0];
          }
        } else {
          if (ActivePlayer[ticket.player]) {
            ActivePlayer[ticket.player][1] += totalWin;
            if (totalWin > 0) {
              ActivePlayer[ticket.player][2] += 1;
            }
          } else {
            ActivePlayer[ticket.player] = [0, totalWin, totalWin > 0 ? 1 : 0];
          }
        }

        //console.log("ActiveCashier",JSON.stringify(ActiveCashier))
        //console.log("ActivePlayer",JSON.stringify(ActivePlayer))
        //console.log("totalWin",totalWin)

        // Prepare ticket update promise
        updatePromises.push(
          TicketModel.findOneAndUpdate(
            { _id: ticket._id },
            { $set: { Unclaimed: totalWin, TotalWin: totalWin, Win: win } }
          )
        );
      } catch (error) {
        console.error(`Error processing ticket ${ticket._id}:`, error);
      }
    }

    // Execute all updates
    const updateResults = await Promise.allSettled(updatePromises);
    updateResults.forEach((result) => {
      if (result.status === "rejected") {
        console.error("Failed ticket update:", result.reason);
      }
    });

    // Update Keno cashier report
    try {
      await updateKenoCashierReport(company, agent, ActiveCashier, ActivePlayer);
    } catch (error) {
      console.error("Error updating Keno cashier report:", error);
    }
  } catch (error) {
    console.error("Error in UpdateWinTickets:", error);
    throw new Error("Internal Server Error");
  }
};



/**
 * Updates the cashier report for Keno with unclaimed amount and counts.
 * @param {string} agent - The agent username.
 * @param {Object} ActiveCashier - Object containing active cashier data.
 * @param {Array} ActiveCashierList - List of active cashiers.
 * @param {Array} AgentList - List of agents involved.
 */
const updateKenoCashierReport = async (company, agent, ActiveCashier, ActivePlayer) => {
  const currentDate = getDate(); // Reuse the value across the function

  //console.log(ActiveCashier,ActivePlayer)

  // Validate input data
  if (!ActiveCashier || typeof ActiveCashier !== 'object') {
    throw new Error('Invalid ActiveCashier data');
  }
  if (!ActivePlayer || typeof ActivePlayer !== 'object') {
    throw new Error('Invalid ActivePlayer data');
  }

  // Start a transaction for atomic updates
  const session = await mongoose.startSession();
  session.startTransaction();

  try {
    // Prepare bulk operations for cashier updates
    const cashierBulkOperations = Object.keys(ActiveCashier).map((Cashier) => {
      const unclaimedCount = ActiveCashier[Cashier]?.[2] || 0;
      const unclaimedAmount = ActiveCashier[Cashier]?.[1] || 0;

      if (typeof unclaimedCount !== 'number' || typeof unclaimedAmount !== 'number') {
        console.error(`Invalid data for Cashier ${Cashier}`);
        return null; // Skip invalid entries
      }

      return {
        updateOne: {
          filter: { Cashier, Date: currentDate },
          update: {
            $inc: {
              UnclaimedCount: unclaimedCount,
              UnclaimedAmount: unclaimedAmount,
              GGR: -unclaimedAmount,
            },
          },
        },
      };
    }).filter(Boolean); // Remove null entries

    // Prepare bulk operations for player updates
    const playerBulkOperations = Object.keys(ActivePlayer).map((Player) => {
      const playerKey = String(Player);
      const unclaimedCount = ActivePlayer[Player]?.[2] || 0;
      const unclaimedAmount = ActivePlayer[Player]?.[1] || 0;

      if (typeof unclaimedCount !== 'number' || typeof unclaimedAmount !== 'number') {
        throw new Error(`Invalid data for player ${Player}`);
      }

      return {
        updateOne: {
          filter: { agent, player: playerKey, Date: currentDate },
          update: {
            $inc: {
              UnclaimedCount: unclaimedCount,
              UnclaimedAmount: unclaimedAmount,
              GGR: -unclaimedAmount,
            },
          },
        },
      };
    });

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

    // Prepare bulk operations for player account updates
    const playerAccountBulkOperations = Object.keys(ActivePlayer).map((PlayerPhone) => {
      const playerKey = String(PlayerPhone);
      const agentKey = `money.0.${agent}`;
      const unclaimedAmount = Number(ActivePlayer[PlayerPhone]?.[1] || 0);

      if (!Number.isFinite(unclaimedAmount)) {
        throw new Error(`Invalid unclaimedAmount for PlayerPhone ${PlayerPhone}`);
      }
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
                  game: "Keno2",
                }],
                $slice: -30,
              },
            },
          },
        },
      };
    }).filter(Boolean);

    // Execute bulk operations
    if (cashierBulkOperations.length > 0) {
      await CashierReportModel.bulkWrite(cashierBulkOperations, { session });
    }

    if (playerBulkOperations.length > 0) {
      await PlayerportModel.bulkWrite(playerBulkOperations, { session });
    }

    if (playerAccountBulkOperations.length > 0) {
      await PlayerModel.bulkWrite(playerAccountBulkOperations, { session });
    }

    // Update the agent limit once all updates are successful
    
    await updateAgentLimit(company, agent);

    // Commit the transaction
    await session.commitTransaction();
  } catch (error) {
    // Abort the transaction on error
    await session.abortTransaction();
    console.error('Error in updateKenoCashierReport:', error);
    throw error;
  } finally {
    // End the session
    session.endSession();
  }
};


  

module.exports = {
    UpdateKenoEventDraw,
    UpdateWinTickets,
    RandomUniqueNum
};
