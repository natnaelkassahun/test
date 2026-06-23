const ShopModel = require('../models/shopModel');
const AgentAdmin = require('../models/adminModel');
const eventModel = require('../models/eventModel');
const {getDate} = require('../util/util');

const getconfigFile = async (req, res) => {
    try {
        const Agent = req.query.Agent || "";
        const Type = req.query.type || "";

        const agentQuery = {
            username: Agent,
            $or: [{ access: "Agent" }, { access: "Manager" }]
        };

        const result = await AgentAdmin.findOne(agentQuery);

        // frank-3 does not have a separate SPIN3 gameType — reuse SPIN mapping
        const TempGameType = ["frank-1",""].includes(Type) ? "SPIN" : Type === "frank-2" ? "SPIN2" : Type === "frank-3" ? "SPIN" : "";
        

        const TempKenoDraw = ["frank-1",""].includes(Type) ? KenoDraw : Type === "frank-2" ? KenoDraw2 : Type === "frank-3" ? KenoDraw3 : "";
        // Do not use SpinDraw3 — only support SpinDraw (frank-1) and SpinDraw2 (frank-2)
        const TempSpinDraw = ["frank-1",""].includes(Type) ? SpinDraw : Type === "frank-2" ? SpinDraw2 : "";
        //console.log(result,`Type = ${Type}, TempGameType = ${TempGameType}, TempKenoDraw = ${TempKenoDraw}, TempSpinDraw = ${TempSpinDraw}`);
        if (result) {
            const shopConfig = { isShopExist: true, KenoDraw: TempKenoDraw, SpinDraw: TempSpinDraw ,odd:result.odd };

            const lastSixWinNumbers = await eventModel.aggregate([
                {
                  $match: {
                    $and: [
                      { $or: [{ agent: Agent }, { agent: "NoTicket" }] }, // Include the specified agent or NoTicket
                      { gameType: TempGameType },
                      { date: getDate() } // Filter by today's date
                    ]
                  }
                },
                { $sort: { updatedAt: -1, agent: { $eq: Agent } ? -1 : 1 } }, // Sort by updatedAt descending, prioritize Agent over NoTicket
                {
                  $group: {
                    _id: "$draw", // Group by winNumber to ensure unique numbers
                    latestDocument: { $first: "$$ROOT" } // Take the most recent document for each winNumber
                  }
                },
                { $sort: { "latestDocument.updatedAt": -1 } }, // Sort the grouped documents by updatedAt descending
                { $limit: 6 }, // Limit to the last 6 unique winNumbers
                {
                  $project: {
                    _id: 0, // Exclude _id
                    id: "$_id", // Include only winNumber
                    winNumber: "$latestDocument.winNumber",
                    draw: "$latestDocument.draw", // Include agent for reference
                    updatedAt: "$latestDocument.updatedAt" // Include updatedAt for verification
                  }
                }
              ]);
              
              

              const distinctDraws = await eventModel.distinct("draw", { agent: Agent });
              const frequency = await eventModel.aggregate([
                {
                  $match: {
                    $and: [
                      { gameType: TempGameType },
                      {
                        $or: [
                          { agent: Agent },
                          {
                            $and: [
                              { agent: "NoTicket" },
                              { draw: { $nin: distinctDraws } }
                            ]
                          }
                        ]
                      }
                    ]
                  }
                },
                { $sort: { createdAt: -1 } },
                { $limit: 200 },
                {
                  $group: {
                    _id: "$winNumber",
                    Count: { $sum: 1 }
                  }
                },
                {
                  $project: {
                    _id: 0,
                    winNumber: "$_id",
                    Count: 1
                  }
                }
              ]);
              
              
              
            return res.status(201).send({ shopConfig, shopState: true, Frequency: frequency, lastSixWinNumbers });
        } else {
            return res.status(500).send({ shopConfig: {}, shopState: false });
        }
    } catch (error) {
        console.error('Error:', error);
        return res.status(500).send({ error: "Fetching Error" });
    }
};

const getJackpotNum = async (req, res) => {
    try {
        const Agent = req.query.Agent;
        const gameType = req.query.gameType;
        const player = req.query.player||null;
        const Type = req.query.Type || "";

        console.log(JSON.stringify(req.query))

        const agentQuery = {
            username: Agent,
            $or: [{ access: "Agent" }, { access: "Manager" }]
        };
       
        //console.log(`query = ${JSON.stringify(req.query)}`)
        const TempKenoDraw = ["frank-1",""].includes(Type) ? KenoDraw : Type === "frank-2" ? KenoDraw2 : Type === "frank-3" ? KenoDraw3 : "";
        // Do not use SpinDraw3 — only support SpinDraw (frank-1) and SpinDraw2 (frank-2)
        const TempSpinDraw = ["frank-1",""].includes(Type) ? SpinDraw : Type === "frank-2" ? SpinDraw2 : "";

        const TempKenoActiveAgents = ["frank-1",""].includes(Type) ? KenoActiveAgents : Type === "frank-2" ? KenoActiveAgents2 : Type === "frank-3" ? KenoActiveAgents3 : "";
        // No separate SpinActiveAgents3 — fallback to SpinActiveAgents for frank-3
        const TempSpinActiveAgents = ["frank-1",""].includes(Type) ? SpinActiveAgents : Type === "frank-2" ? SpinActiveAgents2 : Type === "frank-3" ? SpinActiveAgents : "";

        // frank-3 does not have a separate SPIN3 gameType — reuse SPIN mapping
        const TempGameType = ["frank-1",""].includes(Type) ? "SPIN" : Type === "frank-2" ? "SPIN2" : Type === "frank-3" ? "SPIN" : "";

        const result = await AgentAdmin.findOne(agentQuery);
        //console.log(TempKenoActiveAgents[Agent],Agent,KenoDraw3)
        if (result ) {
            if (gameType === "keno" ) {
                if (TempKenoActiveAgents.hasOwnProperty(Agent)) {
                    return res.status(201).send({ JackpotNum: TempKenoActiveAgents[Agent], draw: TempKenoDraw });
                } else {
                    return res.status(201).send({ JackpotNum: TempKenoActiveAgents["NoTicket"], draw: TempKenoDraw });
                }
            } else if(gameType === "spin" ){ // gameType === "SPIN                  
                  
              const distinctDraws = await eventModel.distinct("draw", { agent: Agent });
              const frequency = await eventModel.aggregate([
                {
                  $match: {
                    $and: [
                      { gameType: TempGameType },
                      {
                        $or: [
                          { agent: Agent },
                          {
                            $and: [
                              { agent: "NoTicket" },
                              { draw: { $nin: distinctDraws } }
                            ]
                          }
                        ]
                      }
                    ]
                  }
                },
                { $sort: { createdAt: -1 } },
                { $limit: 200 },
                {
                  $group: {
                    _id: "$winNumber",
                    Count: { $sum: 1 }
                  }
                },
                {
                  $project: {
                    _id: 0,
                    winNumber: "$_id",
                    Count: 1
                  }
                }
              ]);
                  
                  

                if (TempSpinActiveAgents.hasOwnProperty(Agent)) {
                    return res.status(201).send({ JackpotNum: TempSpinActiveAgents[Agent], Frequency: frequency, draw: TempSpinDraw });
                } else {
                    return res.status(201).send({ JackpotNum: TempSpinActiveAgents["NoTicket"], Frequency: frequency, draw: TempSpinDraw  });
                }
            }else {
                return res.status(500).send({ JackpotNum: [] });
            }
        } else {
            return res.status(500).send({ JackpotNum: [] });
        }
    } catch (error) {
        console.error('Error:', error);
        return res.status(500).send({ error: "Fetching Error" });
    }
};

module.exports = {
    getconfigFile,
    getJackpotNum
};
