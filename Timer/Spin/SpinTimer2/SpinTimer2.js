const TicketModel = require('../../../models/TicketModel');
const {SpinRandomUniqueNum,win_number_mode,UpdateWinTickets,UpdateSpinEventDraw} = require('./spinUtil2');
const {getDate,getTime} = require('../../../util/util');
const AdminModel = require('../../../models/adminModel');
const CashierreportModel = require('../../../models/cashierreportModel');
const PlayerportModel = require('../../../models/playerportModel');
const fs = require('fs');
const path = require('path');

global.SpinTime2;
global.GameType2 = "Spin2"
global.SpinJackpotState2 = true;
global.isTheSpinSystemSterted2 = false;
global.SpinSocketObject2;
global.SpinActiveAgents2 = {};
global.IsSpinReady2 = false;


// Constants
const SPIN_DRAW_FILE = path.join(__dirname, 'spin_draw.json');




// Load SpinDraw from file or initialize it
function loadSpinDraw2() {
    try {
        if (fs.existsSync(SPIN_DRAW_FILE)) {
            const data = JSON.parse(fs.readFileSync(SPIN_DRAW_FILE, 'utf-8'));
            if (data && typeof data.SpinDraw2 === 'number') {
                global.SpinDraw2 = data.SpinDraw2; ;
            } else {
                console.warn('SpinDraw file is invalid or missing key. Initializing to default value.');
                global.SpinDraw2 = 2401; // Default value
                saveSpinDraw(); // Save default value
            }
        } else {
            global.SpinDraw2 = 2401; // Default value
            saveSpinDraw(); // Create file with default value
        }
    } catch (error) {
        console.error('Error loading SpinDraw:', error);
        global.SpinDraw2 = 2401; // Fallback to default value
        saveSpinDraw(); // Save fallback value
    }
}

  
 // Save KenoDraw to file
function saveSpinDraw() {
    try {
        const tempFile = `${SPIN_DRAW_FILE}.tmp`; // Use a temporary file for safe writes
        const data = { SpinDraw2: global.SpinDraw2 };
        fs.writeFileSync(tempFile, JSON.stringify(data, null, 2), 'utf-8'); // Write JSON data to temp file
        fs.renameSync(tempFile, SPIN_DRAW_FILE); 
    } catch (error) {
        console.error('Error saving SpinDraw:', error.message);
    }
}
  



const riskChecker = async () => {
    const strings = ["Number","Neighbors","Column","Dozens","HighLow","OddEven","Colors","Sectors","Split","3line","Corner","Six","4"];
    const Odds = [36,7,3,3,2,2,2,6,18,12,9,6,9];

    
    try {
        // Fetch all tickets for the current SpinDraw and date
        // Prepare data structures
        let cashierPlayers = {}
        let numerofPlayers = {};
        let clusterTicket = {};
        SpinActiveAgents2 = {};

        // Preprocess tickets to group by `agent`, `player`, and `placedBy`
        const agentMap = {};
        const playerMap = {};
        const placedByMap = {};

        await TicketModel.find({
            game: "Spin2",
            gameID: (SpinDraw2-1).toString(),
            Date: getDate(),
            canceledBy: "",
            redeemedBy:"",
            Win: { $size: 0 }
        }).then(async(tickets)=>{      
            //console.log(`tickets = ${tickets}`)
        // Process each ticket

        const AgentSet = new Set();
        const ShopPlayerSet = new Set();
        const OnlinePlayerSet = new Set();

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


        //console.log(`OnlinePlayerstList = ${OnlinePlayerstList}`)
        //console.log(`PlayertList = ${PlayerstList}`)
        //console.log(`AgenttList = ${AgentList}`)
        // Update for agents with tickets
        if(AgentList.length > 0){
            SpinActiveAgents2["NoTicket"] = [SpinRandomUniqueNum(37,1)]
            UpdateSpinEventDraw("NoTicket",AgentList) 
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
                    CashierreportModel.aggregate(aggregationPipeline2)
                 ])
                .then(async([agentConfig, agentReportToday,cashiertReportToday])=>{
                    const multiplayer =  10;
                    let Limit = parseInt(agentConfig.RTPLimit) || 1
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
                    const RTP = multiplayer
                    let minTotalWin = Infinity;
                    let bestResult = null;
                    
                    for (let index = 0; index < 20; index++) {
                        var totalWin = 0
                        var totalBet =0  
                        var testJackpotResult =  [SpinRandomUniqueNum(37,1)]
                            if(clusterTicket[Agent].length){
                                clusterTicket[Agent].map((numbers)=>{                          
                                const length = numbers.length
                                const spinGroup = numbers.mode 
                                let odd = 0
                                let intersection;

                                odd = Odds[strings.indexOf(spinGroup)] 
                                const win_state = win_number_mode(testJackpotResult)
                                intersection = win_state[spinGroup]
                                if(spinGroup == "Neighbors" || spinGroup == "Split" || spinGroup == "Corner"  || spinGroup == "3line" || spinGroup == "Six" || spinGroup == "4"){
                                    if(length.filter(element => testJackpotResult.includes(element)).length > 0){
                                        totalWin = totalWin + (odd*parseInt(numbers.stake))
                                    }                                  
                                }else if(intersection === length[0])                                    
                                    totalWin = totalWin + (odd*parseInt(numbers.stake))                   
                                          
                                    totalBet = totalBet + numbers.stake
                                })
                        }

                      const { playerStake, playerNetBalance } = agentReportToday.length> 0 ? agentReportToday[0] : { playerStake: 0, playerNetBalance: 0 };
                      const { cashierStake, cashierNetBalance } = cashiertReportToday.length > 0 ? cashiertReportToday[0] : { cashierStake: 0, cashierNetBalance: 0 };

                      const IdealNet = ((playerStake + cashierStake)-totalBet) * (RTP / 100);
                      const ActualNet = (playerStake - playerNetBalance) + cashierNetBalance;
                      const  BonusToday = ActualNet - IdealNet;
                      //console.log(`BonusToday = ${BonusToday}`)
                      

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

                    
                     let baseBetLevel;
                     if (totalBet <= 50) {
                        baseBetLevel = 650;
                     }else if (totalBet <= 150) {
                        baseBetLevel = 1000;
                     }else if (totalBet <= 300) {
                        baseBetLevel = 3000;
                     }else if (totalBet <= 450) {
                        baseBetLevel = 4000;
                     }else if (totalBet <= 550) {
                        baseBetLevel = 5000;
                     }else {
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
                        SpinActiveAgents2[Agent] = testJackpotResult;                                              
                        UpdateWinTickets(groupedByAgent[Agent],agentConfig.company,Agent,AgentList,Bonus)  
                        return 0
                    }

                    if (totalWin < minTotalWin) {
                        minTotalWin = totalWin;
                        bestResult = testJackpotResult;
                     }
                
                     if (index === 19 && bestResult) {
                        SpinActiveAgents2[Agent] = bestResult;                                              
                        UpdateWinTickets(groupedByAgent[Agent],agentConfig.company,Agent,AgentList,Bonus)  
                     }
                }
                                                          
            })
                            
         }
    }else{
        SpinActiveAgents2["NoTicket"] = [SpinRandomUniqueNum(37,1)]
            UpdateSpinEventDraw("NoTicket",AgentList) 
        }
    })              

    return { SpinActiveAgents2, clusterTicket };

    } catch (error) {
        console.error('Error in riskChecker:', error);
        throw new Error("Internal Server Error");
    }

};

         

// Spin Timer Function
function SpinTimer2() {
    setInterval(() => {
      const today = new Date();
      const totalSecondsOfDay = (today.getHours() * 3600 + today.getMinutes() * 60 + today.getSeconds()) ; // Add 120-second gap;
      const x = 225; // Adjust x value as needed
  
      const top = 86400 / x;
      let loopTime = (totalSecondsOfDay * top) / 86400;
      loopTime = (loopTime - Math.floor(loopTime)) * x;
  
      if (x - loopTime < x - 60) {
        SpinJackpotState2 = true;
        SpinTime2 = parseInt(x - loopTime);
        isTheSpinSystemSterted2 = true;
        IsSpinReady2 = false;
        let m = parseInt(parseInt((x) - loopTime)/60)
        let s = parseInt((x) - loopTime) % 60 
        //console.log(`Spin_2 top : ${m}:${s}    =  ${SpinDraw2}`)
      } else {
        SpinTime2 = 0;
        let m = parseInt((60 -(x-(parseInt((x) - loopTime))))/60)
        let s = (60 -(x-(parseInt((x) - loopTime)))) % 60 
        //console.log(`Spin_2 bottom : ${m}:${s}    =  ${SpinDraw2}`)
        //console.log("result",IsJackpotReady,IsSpinReady)
        if (SpinJackpotState2 && isTheSpinSystemSterted2) {
          SpinJackpotState2 = false;
          SpinDraw2++;
          saveSpinDraw(); // Save updated SpinDraw value
          IsSpinReady2 = true;
          riskChecker();
        }
      }
    }, 1000);
  }
  
  // Exported functions
  module.exports = { SpinTimer2, loadSpinDraw2 };
//startTimer(TotalTime,Jduration);
