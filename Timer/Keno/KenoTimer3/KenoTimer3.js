const AdminModel = require('../../../models/adminModel');
const {getDate,analyzeNumbers,isString } = require('../../../util/util');
const {oddTypeSelection} = require('../../../ShopState');
const {RandomUniqueNum,UpdateKenoEventDraw,UpdateWinTickets} = require('./kenoUtil3');
//onst cron = require('node-cron');
const TicketModel = require('../../../models/TicketModel');
const CashierreportModel = require('../../../models/cashierreportModel');
const PlayerportModel = require('../../../models/playerportModel');
const fs = require('fs');
const path = require('path');


global.KenoTime3;
global.JackpotState3 = true;
global.isTheSystemSterted3 = false;

global.SocketObject3;
global.IsBettingAllowed3 = false;
global.KenoActiveAgents3 = {};
global.IsJackpotReady3 = false;


global.KenoClusterTicket3 = {}
global.KenoAgentList3 = []
global.KenoTotalBet3 = {}

// Constants
const KENO_DRAW_FILE = path.join(__dirname, 'keno_draw3.json');

// Load KenoDraw from file or initialize it
function loadKenoDraw3() {
    try {
        if (fs.existsSync(KENO_DRAW_FILE)) {
            const fileContent = fs.readFileSync(KENO_DRAW_FILE, 'utf-8');
            const data = JSON.parse(fileContent);
            global.KenoDraw3 = data?.KenoDraw3 || 1401;
        } else {
            global.KenoDraw3 = 1401;
            saveKenoDraw(); // Create the file with the default value
        }
    } catch (error) {
        global.KenoDraw3 = 1401; // Fallback to default value
        saveKenoDraw(); // Attempt to recreate the file with the default value
    }
}

// Save KenoDraw to file
function saveKenoDraw() {
    try {
        const tempFile = `${KENO_DRAW_FILE}.tmp`; // Use a temporary file for safe writes
        const data = { KenoDraw3: global.KenoDraw3 };
        fs.writeFileSync(tempFile, JSON.stringify(data, null, 2), 'utf-8'); // Write JSON data to temp file
        fs.renameSync(tempFile, KENO_DRAW_FILE); 
    } catch (error) {
        console.error('Error saving KenoDraw:', error.message);
    }
}

const riskChecker = async () => {
    try {
        let cashierPlayers = {}
        let numerofPlayers = {};
        
        let clusterTicket = {};
        // FIX: remove undefined global
        // KenoActiveAgents2 = {}
        KenoActiveAgents3 = {}

        const agentMap = {};
        const playerMap = {};
        const placedByMap = {};

        const AgentSet = new Set();
        const ShopPlayerSet = new Set();
        const OnlinePlayerSet = new Set();

        await TicketModel.find({ game: "Keno3", gameID: (KenoDraw3-1).toString(), Date: getDate(),canceledBy: "", redeemedBy:"",Win: { $size: 0 }})
        .then(async(tickets)=>{

        console.log(`main tickets = ${JSON.stringify(tickets)}`)
        tickets.forEach(ticket => {
            if (ticket.agent && typeof ticket.agent === 'string') {
               agentMap[ticket.agent] = agentMap[ticket.agent] || [];
               agentMap[ticket.agent].push(...(Array.isArray(ticket.data) ? ticket.data : []));
            }

            if (ticket.player && typeof ticket.player === 'string') {
               playerMap[ticket.player] = playerMap[ticket.player] || [];
               playerMap[ticket.player].push(ticket);
            }

            if (ticket.placedBy && typeof ticket.placedBy === 'string') {
               placedByMap[ticket.placedBy] = placedByMap[ticket.placedBy] || [];
               placedByMap[ticket.placedBy].push(ticket);
            }
       });

       Object.keys(agentMap).forEach(agent => {
             if (!clusterTicket[agent]) {
                 clusterTicket[agent] = agentMap[agent];
                 AgentSet.add(agent);
              }
       });

       Object.keys(playerMap).forEach(player => {
              if (!numerofPlayers[player]) {
                  numerofPlayers[player] = playerMap[player];                    
                  OnlinePlayerSet.add(player);
              }
       });

       Object.keys(placedByMap).forEach(placedBy => {
              if (!cashierPlayers[placedBy]) {
                   cashierPlayers[placedBy] = placedByMap[placedBy];
                   ShopPlayerSet.add(placedBy)
              }
       });

         // Convert Sets to Arrays if needed
         const AgentList = Array.from(AgentSet);
         const ShopPlayerstList = Array.from(ShopPlayerSet);
         const OnlinePlayerstList = Array.from(OnlinePlayerSet);

        if (AgentList.length > 0) {
            KenoActiveAgents3["NoTicket"] = RandomUniqueNum(80, 20);
            UpdateKenoEventDraw("NoTicket", AgentList);

            for (const Agent of AgentList) {
                const matchConditions = [];
                matchConditions.push({ agent: Agent });
                matchConditions.push({ Date: getDate() });
                
                const aggregationPipeline = [
                        { $match: { $and: matchConditions } },
                        {
                            $group: {
                                _id: null,
                                playerStake: { $sum: "$Stake" },                            
                                playerNetBalance: { $sum: "$UnclaimedAmount" }
                            }
                        },
                 ];
                 const aggregationPipeline2 = [
                    { $match: { $and: matchConditions } },
                    {
                        $group: {
                            _id: null,
                            cashierStake: { $sum: "$Stake" },                            
                            cashierNetBalance: { $sum: "$NetBalance" }
                        }
                    },
             ];
                 Promise.all([
                    AdminModel.findOne({ username: Agent }),
                    PlayerportModel.aggregate(aggregationPipeline),
                    CashierreportModel.aggregate(aggregationPipeline2),
                 ])
                .then(async([agentConfig, agentReportToday,cashiertReportToday])=>{
                const Odds = oddTypeSelection(agentConfig.odd);
                const multiplayer =  10;
                const RTP = multiplayer
                let Limit = 1
                Limit = parseInt(1/Limit)

                const filteredTickets = tickets.filter(
                    (ticket) =>
                      ticket.company === agentConfig.company &&
                      ticket.agent === Agent
                );
                // Group tickets by agent
                const groupedByAgent = filteredTickets.reduce((result, ticket) => {
                      if (!result[ticket.agent]) {
                          result[ticket.agent] = [];
                      }
                      result[ticket.agent].push(ticket);
                      return result;
                }, {});

                let minTotalWin = Infinity;
                let bestResult = null;

                for (let index = 0; index < 20; index++) {
                    let totalWin = 0;
                    let totalBet = 0;
                    let testJackpotResult = RandomUniqueNum(80, 20);
                    
                    if (clusterTicket[Agent] && clusterTicket[Agent].length) {
                        clusterTicket[Agent].forEach((entry) => {
                            // NORMALIZE each bet entry
                            let stake = parseInt(entry?.stake ?? 0) || 0;
                            let numsArr = Array.isArray(entry?.numbers) ? entry.numbers
                                        : (Array.isArray(entry) ? entry : null);
                            let type = (entry && isString(entry.type)) ? String(entry.type).toUpperCase() : null;

                            let odd = 0;

                            if (type) {
                              // HEADS/TAILS/EVENS/ODDS etc based on analyzeNumbers
                              const resType = analyzeNumbers(testJackpotResult);
                              odd = (resType === type) ? ((type === 'HEADS' || type === 'TAILS') ? 2 : 4) : 0;
                            } else if (Array.isArray(numsArr)) {
                              // number hits
                              const hits = numsArr.filter((n) => testJackpotResult.includes(n)).length;
                              odd = (Odds[numsArr.length] && Odds[numsArr.length][hits]) || 0;
                            }

                            totalWin += odd * stake;
                            totalBet += stake;
                        });
                    }

                      const { playerStake, playerNetBalance } = agentReportToday.length> 0 ? agentReportToday[0] : { playerStake: 0, playerNetBalance: 0 };
                      const { cashierStake, cashierNetBalance } = cashiertReportToday.length > 0 ? cashiertReportToday[0] : { cashierStake: 0, cashierNetBalance: 0 };

                      const IdealNet = ((playerStake + cashierStake)-totalBet) * (RTP / 100);
                      const ActualNet = (playerStake - playerNetBalance) + cashierNetBalance;
                      const  BonusToday = ActualNet - IdealNet;

                     const Bonus = BonusToday;
                     let betLevel=0;
                     let totalTickets = 0;
                     
                     for (const cashier of ShopPlayerstList) { 
                         if (Array.isArray(cashierPlayers[cashier])) {
                             totalTickets += cashierPlayers[cashier].length;                             
                         }
                     }

                     let totalPlayers = totalTickets + OnlinePlayerstList.length
                     const AV = totalPlayers === 0 ? 0 : parseInt(totalBet/totalPlayers)
                     
                     // Define base values for each range
                     let baseBetLevel;
                     if (totalBet <= 50) {
                        baseBetLevel = 2000;
                    }else if (totalBet <= 150) {
                        baseBetLevel = 3000;
                    }else if (totalBet <= 300) {
                        baseBetLevel = 6000;
                    } else if (totalBet <= 450) {
                        baseBetLevel = 8000;
                    } else if (totalBet <= 550) {
                        baseBetLevel = 12000;
                    } else {
                        baseBetLevel = 15000;
                    }

                    // Calculate initial betLevel with Bonus
                    betLevel = totalBet + baseBetLevel + Bonus;

                    if(AV > 300){
                        betLevel = totalBet + 300                   
                    }else{
                        // Apply adjustment if Bonus is negative
                        if (Bonus < 0) {
                            if (parseInt(baseBetLevel / 2) +  Bonus  < 1000){
                                if(totalPlayers > 10){
                                     betLevel = totalBet + 650;
                                }else{
                                     betLevel = totalBet + 250;
                                }
                            }else{
                                if(totalPlayers > 10){
                                     betLevel = parseInt(baseBetLevel / 3) 
                                }else{
                                     betLevel = parseInt(baseBetLevel / 4) 
                                }
                            } 
                        }
                    }

                    if(totalPlayers < 2 && Bonus > 0){
                        betLevel = totalBet + parseInt(baseBetLevel/3) + Bonus;
                    }

                    if(OnlinePlayerstList.length < 2 ){
                        betLevel = totalBet + (4 * parseInt(totalBet) )
                    }

                    //if(agentConfig.YesterdayBonus >= agentConfig.KenoNet && agentConfig.Net != ActualNet && OnlinePlayerstList.length === 0){
                    //    betLevel += agentConfig.YesterdayBonus - Bonus
                    //}

                     if (totalWin <= betLevel) {
                         KenoActiveAgents3[Agent] = testJackpotResult;
                         await UpdateWinTickets(groupedByAgent[Agent],agentConfig.company, Agent, Odds, AgentList);
                         break;
                     }

                     if (totalWin < minTotalWin) {
                        minTotalWin = totalWin;
                        bestResult = testJackpotResult;
                     }
                
                     if (index === 19 && bestResult) {
                        KenoActiveAgents3[Agent] = bestResult;
                        await UpdateWinTickets(groupedByAgent[Agent], agentConfig.company, Agent, Odds, AgentList);
                     }
                }
              }).catch(err => {
                console.error(`Agent ${Agent} aggregation/update failed:`, err);
              })
            }
            
        } else {
            KenoActiveAgents3["NoTicket"] = RandomUniqueNum(80, 20);
            UpdateKenoEventDraw("NoTicket", AgentList); // AgentList is [] here
        }
    }).catch(err => {
        console.error("TicketModel.find failed:", err);
    })
    } catch (error) {
        console.error("Error in riskChecker:", error);
        // keep your original throw if you want, but timer now catches it
        // throw error;
    }
};



// Start Timer Function
function kenoTimer3() {
    setInterval(() => {
      const today = new Date();
      const totalSecondsOfDay = today.getHours() * 3600 + today.getMinutes() * 60 + today.getSeconds();
      const x = 120; // Adjust x value as needed
  
      const top = 86400 / x;
      let loopTime = (totalSecondsOfDay * top) / 86400;
      loopTime = (loopTime - Math.floor(loopTime)) * x;
  
      if (x - loopTime < x - 60) {
        JackpotState3 = true;
        KenoTime3 = Math.floor(x - loopTime);
        isTheSystemSterted3 = true;
        IsBettingAllowed3 = true;
        IsJackpotReady3 = false;
        let m = parseInt(KenoTime3/60)
        let s = KenoTime3 % 60
        //console.log(`keno_3 top : ${m}:${s}  =  ${KenoDraw3}`);
      } else {
        KenoTime3 = 0;
        IsBettingAllowed3 = false;

        if (JackpotState3 && isTheSystemSterted3) {
          JackpotState3 = false;
          KenoDraw3++;
          IsJackpotReady3 = true;
          saveKenoDraw(); // Save the updated KenoDraw value
          // make this safe in case riskChecker throws
          riskChecker().catch(err => console.error("riskChecker failed:", err));
        } else {
          KenoClusterTicket3 = {};
          KenoAgentList3 = [];
          KenoTotalBet3 = {};
        }
        let m = parseInt((60 - (x - (Math.floor(x - loopTime))))/60)
        let s = (60 - (x - (Math.floor(x - loopTime)))) % 60
        //console.log(`keno_3 bottom : ${m}: ${s}   =  ${KenoDraw3}`);
      }
    }, 1000);
  }

module.exports = {kenoTimer3,loadKenoDraw3};
