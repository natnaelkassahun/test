const AdminModel = require('../../../models/adminModel');
const {getDate,analyzeNumbers,isString } = require('../../../util/util');
const {oddTypeSelection} = require('../../../ShopState');
const {RandomUniqueNum,UpdateKenoEventDraw,UpdateWinTickets} = require('./kenoUtil2');
//onst cron = require('node-cron');
const TicketModel = require('../../../models/TicketModel');
const CashierreportModel = require('../../../models/cashierreportModel');
const PlayerportModel = require('../../../models/playerportModel');
const fs = require('fs');
const path = require('path');


global.KenoTime2;
global.JackpotState2 = true;
global.isTheSystemSterted2 = false;

global.SocketObject2;
global.IsBettingAllowed2 = false;
global.KenoActiveAgents2 = {};
global.IsJackpotReady2 = false;


global.KenoClusterTicket2 = {}
global.KenoAgentList2 = []
global.KenoTotalBet2 ={}

// Constants
const KENO_DRAW_FILE = path.join(__dirname, 'keno_draw2.json');

// Load KenoDraw from file or initialize it
// Load KenoDraw from file or initialize it
function loadKenoDraw2() {
    try {
        if (fs.existsSync(KENO_DRAW_FILE)) {
            const fileContent = fs.readFileSync(KENO_DRAW_FILE, 'utf-8');
            const data = JSON.parse(fileContent);
            global.KenoDraw2 = data?.KenoDraw2 || 1401; 
        } else {
            global.KenoDraw2 = 1401;
            saveKenoDraw(); // Create the file with the default value
        }
    } catch (error) {
        global.KenoDraw2 = 1401; // Fallback to default value
        saveKenoDraw(); // Attempt to recreate the file with the default value
    }
}

// Save KenoDraw to file
function saveKenoDraw() {
    try {
        const tempFile = `${KENO_DRAW_FILE}.tmp`; // Use a temporary file for safe writes
        const data = { KenoDraw2: global.KenoDraw2 };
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
        KenoActiveAgents2 = {}

        const agentMap = {};
        const playerMap = {};
        const placedByMap = {};

        const AgentSet = new Set();
        const ShopPlayerSet = new Set();
        const OnlinePlayerSet = new Set();
    
        await TicketModel.find({ game: "Keno2", gameID: (KenoDraw2-1).toString(), Date: getDate(),canceledBy: "", redeemedBy:"",Win: { $size: 0 }})
        .then(async(tickets)=>{
        
        //console.log(`main tickets = .........`)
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

         
    
        //console.log(`mail_1 Agent${AgentList}`)

        if (AgentList.length > 0) {
           
            //console.log(` AgentList = ${AgentList}`)
            KenoActiveAgents2["NoTicket"] = RandomUniqueNum(80, 20);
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
                    
                   
                    if (clusterTicket[Agent].length) {
                        clusterTicket[Agent].forEach((numbers) => {
                            //console.log(numbers)
                            let intersection;
                            let odd;
                            const length = numbers.length;
                            if(isString(length)){
                                intersection = length
                                if(analyzeNumbers(testJackpotResult) === length){
                                  odd =  length === "HEADS" || length === "TAILS" ? 2 : 4
                                }else{
                                  odd =  0
                                }
                                
                            }else{
                                intersection =  length.filter((element) => testJackpotResult.includes(element));                                
                                odd = Odds[length.length][intersection.length] || 0;
                            }
                           
                            
                            totalWin += odd * parseInt(numbers.stake);
                            totalBet += parseInt(numbers.stake);
 
                        });
                    }

                      const { playerStake, playerNetBalance } = agentReportToday.length> 0 ? agentReportToday[0] : { playerStake: 0, playerNetBalance: 0 };
                      const { cashierStake, cashierNetBalance } = cashiertReportToday.length > 0 ? cashiertReportToday[0] : { cashierStake: 0, cashierNetBalance: 0 };

                      const IdealNet = ((playerStake + cashierStake)-totalBet) * (RTP / 100);
                      const ActualNet = (playerStake - playerNetBalance) + cashierNetBalance;
                      const  BonusToday = ActualNet - IdealNet;
                      //console.log(`BonusToday = ${JSON.stringify(BonusToday)}`)
                      

                     const Bonus = BonusToday;
                     let betLevel=0;
                     let totalTickets = 0;
                     

                     for (const cashier of ShopPlayerstList) { 
                         if (Array.isArray(cashierPlayers[cashier])) {
                             totalTickets += cashierPlayers[cashier].length;                             
                         }
                     }

                     let totalPlayers = totalTickets + OnlinePlayerstList.length
                     //console.log(`totalPlayers = ${totalPlayers}`,totalTickets , OnlinePlayerstList.length)

                     const AV = totalPlayers === 0 ? 0 : parseInt(totalBet/totalPlayers)
                     
                     // Define base values for each range
                     let baseBetLevel;
                     if (totalBet <= 50) {
                        baseBetLevel = 650;
                    }else if (totalBet <= 150) {
                        baseBetLevel = 1000;
                    }else if (totalBet <= 300) {
                        baseBetLevel = 3000;
                    } else if (totalBet <= 450) {
                        baseBetLevel = 4000;
                    } else if (totalBet <= 550) {
                        baseBetLevel = 5000;
                    } else {
                        baseBetLevel = 6000;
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


                    if(totalPlayers < 7 && Bonus > 0){
                        betLevel = totalBet + parseInt(baseBetLevel/3) + Bonus;
                    }

                    if(OnlinePlayerstList.length < 6 && ShopPlayerstList.length === 0){
                        betLevel = totalBet + (2 * parseInt(totalBet) )
                    }

                    //console.log(`totalPlayers = ${totalPlayers}`,OnlinePlayerstList.length)
                    //console.log(`totalBet = ${totalBet}`)
                    //console.log(`Bonus = ${Bonus}`)
                    //console.log(`AV = ${AV}`)
                    //console.log(`betLevel = ${betLevel}`)
                    //console.log(agentConfig.YesterdayBonus,agentConfig.KenoNet,agentConfig.Net)


                    if(agentConfig.YesterdayBonus >= agentConfig.KenoNet && agentConfig.Net != ActualNet && OnlinePlayerstList.length === 0){
                        betLevel += agentConfig.YesterdayBonus - Bonus
                    }


                     if (totalWin <= betLevel) {
                         KenoActiveAgents2[Agent] = testJackpotResult;
                         await UpdateWinTickets(groupedByAgent[Agent],agentConfig.company, Agent, Odds, AgentList);
                    
                         break;
                     }

                     if (totalWin < minTotalWin) {
                        minTotalWin = totalWin;
                        bestResult = testJackpotResult;
                     }
                
                     if (index === 19 && bestResult) {
                        KenoActiveAgents2[Agent] = bestResult;
                        await UpdateWinTickets(groupedByAgent[Agent], agentConfig.company, Agent, Odds, AgentList);
                     }
                }
              })
            }
            
        } else {
            KenoActiveAgents2["NoTicket"] = RandomUniqueNum(80, 20);
            UpdateKenoEventDraw("NoTicket", AgentList);
        }
    })
    } catch (error) {
        console.error("Error in riskChecker:", error);
        throw error; // Re-throw the error to be caught by the caller of riskChecker
    }
};



// Start Timer Function
function kenoTimer2() {
    setInterval(() => {
      const today = new Date();
      const totalSecondsOfDay = today.getHours() * 3600 + today.getMinutes() * 60 + today.getSeconds() + 120;
      const x = 225; // Adjust x value as needed
  
      const top = 86400 / x;
      let loopTime = (totalSecondsOfDay * top) / 86400;
      loopTime = (loopTime - Math.floor(loopTime)) * x;
  
      if (x - loopTime < x - 60) {
        JackpotState2 = true;
        KenoTime2 = Math.floor(x - loopTime);
        isTheSystemSterted2 = true;
        IsBettingAllowed2 = true;
        IsJackpotReady2 = false;
        let m = parseInt(KenoTime2/60)
        let s = KenoTime2 % 60 
        //console.log(`keno_2 top : ${m}:${s}  =  ${KenoDraw2}`);
      } else {
        KenoTime2 = 0;
        IsBettingAllowed2 = false;
  
        if (JackpotState2 && isTheSystemSterted2) {
          JackpotState2 = false;
          KenoDraw2++;
          IsJackpotReady2 = true;
          saveKenoDraw(); // Save the updated KenoDraw value
          riskChecker();
        } else {
          KenoClusterTicket2 = {};
          KenoAgentList2 = [];
          KenoTotalBet2 = {};
        }
        let m = parseInt((60 - (x - (Math.floor(x - loopTime))))/60)
        let s = (60 - (x - (Math.floor(x - loopTime)))) % 60 
        //console.log(`keno_2 bottom : ${m}: ${s}   =  ${KenoDraw2}`);
      }
    }, 1000);
  }
  
module.exports = {kenoTimer2,loadKenoDraw2};

