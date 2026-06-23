const AdminModel = require('../../../models/adminModel');
const CashierReportModel = require('../../../models/cashierreportModel');
const RetailReportModel = require('../../../models/retailreportModel');
const eventModel = require('../../../models/eventModel');
const TicketModel = require('../../../models/TicketModel');
const {getDate,getTime} = require('../../../util/util');
const {updateAgentLimit} = require('../../reportUtil');
var MersenneTwister = require('mersenne-twister');
const playerModel = require('../../../models/playerModel');
const playerportModel = require('../../../models/playerportModel');
var generator = new MersenneTwister();

const mongoose = require('mongoose');
function SpinRandomUniqueNum(range, outputCount) {
    const random = Math.floor(generator.random()*range)

          return random
}



const UpdateSpinEventDraw = async(agent,AgentList)=>{
    try {
        const events = await eventModel.find({ agent: agent, draw: (SpinDraw-1).toString(), date: getDate() });
    
        if (events.length > 0) {
            await eventModel.deleteMany({ agent: agent, draw: (SpinDraw-1).toString(), date: getDate() });
        }
    
        const newEvent = new eventModel({
            agent: agent,
            gameType: "SPIN",
            draw: (SpinDraw-1).toString(),
            winNumber: SpinActiveAgents[agent].toString(),
            date: getDate(),
            status: "Completed"
        });
    
        const updated = await newEvent.save()
    
   
        return updated; // Assuming you want to return the newly saved event
    } catch (error) {
        console.error('Error in processing event:', error);
        throw new Error("Internal Server Error");
    }
    

}

const win_number_mode = (num)=>{
    let Dozens = ""
    let Column = ""
    let OddEven = ""
    let HighLow = ""
    let Colors = ""
    let Sectors = ""
    let Neighbors = ""
    let Number ;
    let Split = ""
    let _3line = ""
    let Corner = ""
    let Six = ""
    let _4 = ""

    Number = num[0]

    

    Neighbors = num[0]

    const column1 = [3,6,9,12,15,18,21,24,27,30,33,36]
    let intersection = num.filter(element => column1.includes(element));
    if(intersection.length > 0)
          Column = "Col 1"
    const column2 = [2,5,8,11,14,17,20,23,26,29,32,35]
    intersection = num.filter(element => column2.includes(element));
    if(intersection.length > 0)
          Column = "Col 2"
    const column3 = [1,4,7,10,13,16,19,22,25,28,31,34]
    intersection = num.filter(element => column3.includes(element));
    if(intersection.length > 0)
          Column = "Col 3"
    
    const orange = [32,15,19,4,21,2]
    intersection = num.filter(element => orange.includes(element));
    if(intersection.length > 0)
         Sectors = "orange (32/15/19/4/21)"

    const blue = [25,17,34,6,27,13] 
    intersection = num.filter(element => blue.includes(element));
    if(intersection.length > 0)
         Sectors = "blue (25/17/34/6/27/13)"

    const purple = [36,11,30,8,23,10] 
    intersection = num.filter(element => purple.includes(element));
    if(intersection.length > 0)
         Sectors = "purple (36/11/30/8/23)"

    const green = [5,24,16,33,1,20] 
    intersection = num.filter(element => green.includes(element));
    if(intersection.length > 0)
         Sectors = "green (5/24/16/33/1/20)"

    const yellow = [14,31,9,22,18,29]
    intersection = num.filter(element => yellow.includes(element));
    if(intersection.length > 0)
         Sectors = "yellow (14/31/9/22/18/29)"

    const white = [7,28,12,35,3,26] 
    intersection = num.filter(element => white.includes(element));
    if(intersection.length > 0)
         Sectors = "white (7/28/12/35/3/26)"
    

    const low = []
    const high = []
    const even = []
    const odd = []
    const _1st = []
    const _2nd = []
    const _3rd = []
    for (let index = 1; index < 37; index++) {
      if(index <= 12){ 
            _1st.push(index) 
      }else  if(index > 12 && index <= 24){
            _2nd.push(index) 
      }else  if(index > 24 && index <= 36){ 
            _3rd.push(index) 
      }

      if(index > 18){ 
          high.push(index) 
      }else{
          low.push(index) 
      } 

      if(index%2 == 0){  
          even.push(index)  
      }else{
          odd.push(index)
      }     
    }

    intersection = num.filter(element => low.includes(element));
        if(intersection.length > 0)
            HighLow = "Low"
    intersection = num.filter(element => high.includes(element));
        if(intersection.length > 0)
            HighLow = "High"
    intersection = num.filter(element => even.includes(element));
        if(intersection.length > 0)
            OddEven = "even"
    intersection = num.filter(element => odd.includes(element));
        if(intersection.length > 0)
            OddEven = "odd"

    intersection = num.filter(element => _1st.includes(element));
        if(intersection.length > 0)
            Dozens = "1st 12"
    intersection = num.filter(element => _2nd.includes(element));
        if(intersection.length > 0)
            Dozens = "2nd 12"
    intersection = num.filter(element => _3rd.includes(element));
        if(intersection.length > 0)
            Dozens = "3rd 12"


    const red = [32,19,21,25,34,27,36,30,23,5,16,1,14,9,18,7,12,3]
    const black = [15,4,2,17,6,13,11,8,10,24,33,20,31,22,29,28,35,26]
    intersection = num.filter(element => red.includes(element));
        if(intersection.length > 0)
            Colors = "red"
    intersection = num.filter(element => black.includes(element));
        if(intersection.length > 0)
            Colors = "black"

    Split = `Split (${num[0]})`    

    _3line = `3line (${num[0]})`
    

    Corner = `Corner (${num[0]})` 
   

    Six = `Six (${num[0]})` 


    _4 = `first4 (${num[0]})`
  
    

    const result = {"Number":Number,"Neighbors": Neighbors,"Sectors": Sectors, "Dozens" :Dozens,"Column": Column ,"OddEven":OddEven,"HighLow":HighLow,"Colors":Colors , "Split" :Split,"3line": _3line ,"Corner":Corner,"Six":Six,"4":_4} 
    //console.log(result)
    return result
}

const UpdateWinTickets = async (Tickets,company, agent, AgentList) => {
  let ActiveCashier = {};
  let ActivePlayer = {};
  let updatePromises = [];
  let agentTotalWin = 0;

  try {
    // Fetch tickets
    const tickets = Tickets

    // Update Spin event draw
    try {
      await UpdateSpinEventDraw(agent, AgentList);
    } catch (error) {
      console.error(`Error updating Spin event draw for agent ${agent}:`, error);
    }

    if (tickets.length > 0) {
      const strings = ["Number", "Neighbors", "Column", "Dozens", "HighLow", "OddEven", "Colors", "Sectors", "Split", "3line", "Corner", "Six", "4"];
      const Odds = [36, 7, 3, 3, 2, 2, 2, 6, 18, 12, 9, 6, 9];

      for (const ticket of tickets) {
        try {
          let totalWin = 0;
          const win = [];
          const ticketID = ticket._id;
          const cashier = ticket.placedBy;

          for (const numbers of ticket.data) {
            try {
              const length = numbers.length;
              const spinGroup = numbers.mode;

              const winState = win_number_mode(SpinActiveAgents[agent]);
              const intersection = winState[spinGroup];
              let odd = 0;

              if (["Neighbors", "Split", "Corner", "3line", "Six", "4"].includes(spinGroup)) {
                if (length.filter((element) => SpinActiveAgents[agent]?.includes(element)).length > 0) {
                  odd = Odds[strings.indexOf(spinGroup)] || 0;
                }
              } else if (intersection === length[0]) {
                odd = Odds[strings.indexOf(spinGroup)] || 0;
              }

              win.push({
                id: ticketID,
                SpinDraw: SpinDraw - 1,
                stake: numbers.stake,
                odd: odd,
                Numbers: length,
                WinJackpotNumber: winState,
                Win: intersection,
                BetWin: odd * numbers.stake,
                spinGroup: spinGroup,
                time: ticket.placedOn,
              });

              totalWin += odd * parseInt(numbers.stake || 0, 10);
            } catch (error) {
              console.error(`Error processing ticket numbers for ticket ${ticket._id}:`, error);
            }
          }

          agentTotalWin += totalWin;

          // Update ActiveSpinCashierList or ActiveSpinPlayerCashier based on ticket type
          if (!ticket.player) {
            if (ActiveCashier[cashier]) {
              ActiveCashier[cashier][1] += totalWin;
              if (totalWin > 0) {
                ActiveCashier[cashier][2] += 1;
              }
            } else {
              ActiveCashier[cashier] = [0, totalWin, totalWin > 0 ? 1 : 0];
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
    }

    // Execute all updates
    const updateResults = await Promise.allSettled(updatePromises);
    updateResults.forEach((result) => {
      if (result.status === "rejected") {
        console.error("Failed ticket update:", result.reason);
      }
    });

    // Update Spin cashier report
    try {
      await updateSpinCashierReport(company, agent, ActiveCashier, ActivePlayer);
    } catch (error) {
      console.error("Error updating Spin cashier report:", error);
    }
  } catch (error) {
    console.error("Error in UpdateWinTickets:", error);
    throw new Error("Internal Server Error");
  }
};

const updateSpinCashierReport = async (company, agent, ActiveCashier, ActivePlayer) => {
    const currentDate = getDate(); // Reuse the value across the function
  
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
        const players = await playerModel.find(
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
                    game: "Spin",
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
        await playerportModel.bulkWrite(playerBulkOperations, { session });
      }
  
      if (playerAccountBulkOperations.length > 0) {
        await playerModel.bulkWrite(playerAccountBulkOperations, { session });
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
    SpinRandomUniqueNum,
    win_number_mode,
    UpdateSpinEventDraw,
    UpdateWinTickets,
}
