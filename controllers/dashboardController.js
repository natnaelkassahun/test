const TicketModel = require('../models/TicketModel');
const RetailreportModel = require('../models/retailreportModel');
const CashierreportModel = require('../models/cashierreportModel');
const {getDate,getTime} = require('../util/util');
const playerportModel = require('../models/playerportModel');
const adminModel = require('../models/adminModel');
const playerModel = require('../models/playerModel');
const { JSON } = require('sequelize');
//const cashierreportModel = require('../models/cashierreportModel');



async function FrankNet(req, res) {
  const { date } = req.query;
  const access = req.query.access || "";
  const company = req.query.company || "";

  let DateVal = [];
  if (company && access !== "SupperAdmin") {
    DateVal.push({ company });
  }

  // Check if the start and end dates are the same or different
  const [startDate, endDate] = date.split(",");
  if (startDate === endDate) {
    DateVal.push({ Date: startDate });
  } else {
    DateVal.push({ Date: { $gt: startDate, $lte: endDate } });
  }

  try {
    const commonAggregation = [
      { $match: { $and: DateVal } },
      {
        $group: {
          _id: "$company",
          totalNetBalance: { $sum: { $subtract: ["$Stake", "$UnclaimedAmount"] } },
          totalCard: { $sum: "$card" },
          totalWithdrawal: { $sum: "$withdrawal" }
        }
      },
      { $project: { result: "$totalNetBalance" } }
    ];

    const commonAggregation2 = [
      { $match: { $and: DateVal } },
      {
        $group: {
          _id: "$company",
          totalNetBalance: { $sum: { $subtract: ["$Stake", "$PayoutAmount"] } },
          totalCard: { $sum: "$card" },
          totalWithdrawal: { $sum: "$withdrawal" }
        }
      },
      { $project: { result: "$totalNetBalance" } }
    ];

    const [aggregatedData, aggregatedData2] = await Promise.all([
      playerportModel.aggregate(commonAggregation),
      CashierreportModel.aggregate(commonAggregation2)
    ]);

    if (!aggregatedData.length && !aggregatedData2.length) {
      return res.status(404).json({ error: "No data found for the provided filters." });
    }

    // Fetch admin data for relevant companies and map shares
    const companyIds = [...new Set([...aggregatedData, ...aggregatedData2].map(d => d._id))];
    const admins = await adminModel.find({ access: "SupperAgent", company: { $in: companyIds } });

    const adminLookup = admins.reduce((lookup, admin) => {
      lookup[admin.company] = parseInt(admin.share);
      return lookup;
    }, {});

    // Helper function to calculate final results
    const calculateFinalResults = dataSet =>
      dataSet.map(data => {
        const share = adminLookup[data._id] || 0;
        //console.log(data._id,share,data.result)
        return {
          company: data._id,
          finalResult: ((data.result * share) / 100).toFixed(2),
          share
        };
      });

    const finalResult = calculateFinalResults(aggregatedData);
    const finalResult2 = calculateFinalResults(aggregatedData2);

    // Calculate total sums
    const totalSum = finalResult.reduce((sum, data) => sum + parseFloat(data.finalResult), 0);
    const totalSum2 = finalResult2.reduce((sum, data) => sum + parseFloat(data.finalResult), 0);

    // Send the final result to the client
    return res.status(200).json({
      results: finalResult,
      results2: finalResult2,
      totalSum,
      totalSum2
    });
  } catch (error) {
    console.error("Error in FrankNet:", error);
    return res.status(500).json({ error: "Server error during aggregation" });
  }
}



const CompanyNet = async (req, res) => {
  try {
    const { date, agent = "", access = "", company = "" } = req.query;

    let agentFliter = "";
    if (agent && ["Agent", "Manager", "AgentManager"].includes(access)) {
      agentFliter = agent;
    }

    // Precompute date conditions
    const [startDate, endDate] = date.split(",");
    let DateVal = [];

    // Apply company filter only if access is not 'SupperAdmin'
    if (company && access !== "SupperAdmin") {
      DateVal.push({ company });
    }

    // Date filter
    DateVal.push(
      startDate === endDate
        ? { Date: startDate }
        : { Date: { $gt: startDate, $lte: endDate } }
    );

    // Common aggregation pipeline
    const commonAggregation = [
      { $match: { $and: DateVal } },
      {
        $group: {
          _id: "$agent", // Group by agent
          totalNetBalance: { $sum: { $subtract: ["$Stake", "$UnclaimedAmount"] } },
          totalCard: { $sum: "$card" },
          totalWithdrawal: { $sum: "$withdrawal" }
        }
      },
      { $project: { result: "$totalNetBalance" } }
    ];

    const commonAggregation2 = [
      { $match: { $and: DateVal } },
      {
        $group: {
          _id: "$agent", // Group by agent
          totalNetBalance: { $sum: { $subtract: ["$Stake", "$PayoutAmount"] } },
          totalCard: { $sum: "$card" },
          totalWithdrawal: { $sum: "$withdrawal" }
        }
      },
      { $project: { result: "$totalNetBalance" } }
    ];

    // Step 1: Aggregate from both playerportModel and cashierreportModel
    const [aggregatedData, aggregatedData2] = await Promise.all([
      playerportModel.aggregate(commonAggregation),
      CashierreportModel.aggregate(commonAggregation2)
    ]);

    if (!aggregatedData.length && !aggregatedData2.length) {
      return res.status(404).json({ error: 'No data found for the provided filters.' });
    }

    // Step 2: Fetch admin data for all agents in one query
    const agentIds = [...new Set([...aggregatedData, ...aggregatedData2].map(d => d._id))];
    const admins = await adminModel.find({ username: { $in: agentIds } });

    // Create a lookup for admin shares
    const adminLookup = admins.reduce((lookup, admin) => {
      lookup[admin.username] = parseInt(admin.share);
      return lookup;
    }, {});

    // Helper function to calculate final results
    const calculateFinalResults = (dataSet) =>
      dataSet.map(data => {
        const share = adminLookup[data._id] || 0;
        return {
          agent: data._id,
          finalResult: ((data.result * share) / 100).toFixed(2),
          share
        };
      });

    // Step 3: Calculate final results for both datasets
    const finalResult = calculateFinalResults(aggregatedData);
    const finalResult2 = calculateFinalResults(aggregatedData2);

    // Calculate total sums
    const totalSum = finalResult.reduce((sum, data) => sum + parseFloat(data.finalResult), 0);
    const totalSum2 = finalResult2.reduce((sum, data) => sum + parseFloat(data.finalResult), 0); // Ensure correct field is used

    // Step 4: Aggregate total money in account using playerModel
    const aggregationPipeline3 = [
      { $match: {} },
      { $unwind: "$money" },
      { $match: { [`money.${agentFliter}`]: { $exists: true } } },
      {
        $group: {
          _id: company, // Group by company
          totalMoney: { $sum: `$money.${agentFliter}` }
        }
      },
      { $sort: { totalMoney: -1 } }
    ];

    const TotalInAccount = agentFliter ? await playerModel.aggregate(aggregationPipeline3) : [{ totalMoney: 0 }];

    // Step 5: Send the final result to the client
    return res.status(200).json({
      results: finalResult,
      results2: finalResult2,
      totalSum: totalSum.toFixed(2),
      totalSum2: totalSum2.toFixed(2),
      TotalInAccount
    });
  } catch (error) {
    console.error('Error in CompanyNet:', error);
    return res.status(500).json({ error: 'Server error during aggregation' });
  }
};


    




// Utility function to get sum from aggregation result
function getSum(aggregationResult, key) {
  return aggregationResult.length > 0 ? (aggregationResult[0][key].length > 0 ? aggregationResult[0][key][0].sumTicket : 0) : 0;
}

// Utility function to get group count from aggregation result
function getGroupCount(aggregationResult, key) {
  return aggregationResult.length > 0 ? (aggregationResult[0][key].length > 0 ? aggregationResult[0][key][0].numOfGroups : 0) : 0;
}


const getDashboardData = async (req, res) => {
  try {
    const { date, agent, company,access } = req.query;
    
    const arr = [];
    const arr2 = [];

    // Build arr and arr2 based on query parameters
    if (company !== "" && access !== "SupperAdmin") {
        arr2.push({ "company": company });
        arr.push({ "company": company });
    }

    if (agent !== "" && ["Agent", "Manager", "AgentManager"].includes(access)) {
        arr2.push({ "agent": agent });
        arr.push({ "agent": agent });
    }

    if (date.split(",")[0] === date.split(",")[1]) {
        arr2.push({ "Date": date.split(",")[0] });
        arr.push({ "Date": getDate() });
    } else {
        arr2.push({ "Date": { $gte: date.split(",")[0], $lte: date.split(",")[1] } });
        arr.push({ "Date": getDate() });
    }

   

  
    // Aggregate query to fetch dashboard ticket sums
    const sumDashboardTicket = await CashierreportModel.aggregate([
        {
            $facet: {
                sumGrossStake: [{ $match: { $and: arr2 } }, { $group: { _id: null, sumTicket: { $sum: "$Stake" } } }],
                sumClaimedWinning: [{ $match: { $and: arr2 } }, { $group: { _id: null, sumTicket: { $sum: "$PayoutAmount" } } }],
                sumUnClaimedWinning: [{ $match: { $and: arr2 } }, { $group: { _id: null, sumTicket: { $sum: "$UnclaimedAmount" } } }],
                TotalActiveToday: [{ $match: { $and: arr2 } }, { $group: { _id: "$shop", count: { $sum: 1 } } }, { $group: { _id: null, numOfGroups: { $sum: 1 } } }],
                sumPayinTicket: [{ $match: { $and: arr2 } }, { $group: { _id: null, sumTicket: { $sum: "$tickets" } } }],
                sumPayoutTicket: [{ $match: { $and: arr2 } }, { $group: { _id: null, sumTicket: { $sum: "$PayoutCount" } } }],
                sumUnclaimedTicket: [{ $match: { $and: arr2 } }, { $group: { _id: null, sumTicket: { $sum: "$UnclaimedCount" } } }],
                sumGGR: [{ $match: { "GGR": { $gt: 0 } } }, { $group: { _id: null, sumTicket: { $sum: 1 } } }],
                TodayActiveShop: [{ $match: { $and: arr } }, { $group: { _id: "$shop", count: { $sum: 1 } } }, { $group: { _id: null, numOfGroups: { $sum: 1 } } }],
            }
        }
    ]);

    // Aggregate query to fetch dashboard ticket sums
    const sumDashboardOnlineTicket = await playerportModel.aggregate([
      {
          $facet: {
              sumGrossStake: [{ $match: { $and: arr2 } }, { $group: { _id: null, sumTicket: { $sum: "$Stake" } } }],
              sumClaimedWinning: [{ $match: { $and: arr2 } }, { $group: { _id: null, sumTicket: { $sum: "$PayoutAmount" } } }],
              sumUnClaimedWinning: [{ $match: { $and: arr2 } }, { $group: { _id: null, sumTicket: { $sum: "$UnclaimedAmount" } } }],
              sumCard: [{ $match: { $and: arr2 } }, { $group: { _id: null, sumTicket: { $sum: "$card" } } }],
              sumWithdraw: [{ $match: { $and: arr2 } }, { $group: { _id: null, sumTicket: { $sum: "$withdrawal" } } }],
              TotalActiveToday: [{ $match: { $and: arr2 } }, { $group: { _id: "$player", count: { $sum: 1 } } }, { $group: { _id: null, numOfGroups: { $sum: 1 } } }],
              sumPayinTicket: [{ $match: { $and: arr2 } }, { $group: { _id: null, sumTicket: { $sum: "$tickets" } } }],
              sumPayoutTicket: [{ $match: { $and: arr2 } }, { $group: { _id: null, sumTicket: { $sum: "$PayoutCount" } } }],
              sumUnclaimedTicket: [{ $match: { $and: arr2 } }, { $group: { _id: null, sumTicket: { $sum: "$UnclaimedCount" } } }],
              sumGGROnline: [{ $match: { "GGR": { $gt: 0 } } }, { $group: { _id: null, sumTicket: { $sum: 1 } } }],
              TodayActiveShop: [{ $match: { $and: arr } }, { $group: { _id: "$player", count: { $sum: 1 } } }, { $group: { _id: null, numOfGroups: { $sum: 1 } } }],
          }
          
      }
  ]);


    // Prepare response object
    const response = {
        DashUnClaimedWinning: getSum(sumDashboardTicket, "sumUnClaimedWinning"),

        DashGrossStake: getSum(sumDashboardTicket, "sumGrossStake"),
        DashOnlineGrossStake:  getSum(sumDashboardOnlineTicket, "sumGrossStake"),

        DashClaimedWinning: getSum(sumDashboardTicket, "sumClaimedWinning"),
        DashOnlineClaimedWinning: getSum(sumDashboardOnlineTicket, "sumUnClaimedWinning"),

        DashNetInCash: getSum(sumDashboardOnlineTicket, "sumCard")-getSum(sumDashboardOnlineTicket, "sumWithdraw"),

        ActiveShop: getGroupCount(sumDashboardTicket, "TotalActiveToday"),
        ActiveToday: getGroupCount(sumDashboardTicket, "TodayActiveShop"),
        ActivePlayer: getGroupCount(sumDashboardOnlineTicket, "TotalActiveToday"),
        ActivePlayerToday:  getGroupCount(sumDashboardOnlineTicket, "TodayActiveShop"),

        numPayinTicket: getSum(sumDashboardTicket, "sumPayinTicket"),
        numPayoutTicket: getSum(sumDashboardTicket, "sumPayoutTicket") ,
        numUnclaimedTicket: getSum(sumDashboardTicket, "sumUnclaimedTicket") ,
        numGGR: getSum(sumDashboardTicket, "sumGGR"),
        numGGROnline: getSum(sumDashboardOnlineTicket, "sumGGROnline"),

        numPayinTicketOnline: getSum(sumDashboardOnlineTicket, "sumPayinTicket"),
        numPayoutTicketOnline: getSum(sumDashboardOnlineTicket, "sumUnclaimedTicket"),
        numUnclaimedTicketOnline: getSum(sumDashboardOnlineTicket, "sumUnclaimedTicket") ,
        numGGROnline: getSum(sumDashboardOnlineTicket, "sumUnClaimedWinning")
    };

   

    return res.status(201).send(response);

} catch (error) {
    console.error("Error fetching dashboard data:", error);
    return res.status(404).send({ error: "Fetching Error" });
}

}


const getLimitData = async (req, res) => {
  try {
    const { date, agent, company, share,access } = req.query;
    const myshare = share/100

    const arr2 = [];

    // Build arr and arr2 based on query parameters
    if (company !== "" && access !== "SupperAdmin") {
        arr2.push({ "company": company });
    }

    

    if (agent !== "" && ["Agent", "Manager", "AgentManager"].includes(access)) {
        arr2.push({ "agent": agent });
    }

    
    const start = date.split(" ")[0]; // Convert start date to ISO string
    const end = getDate(); // Current date as ISO string
    if (start === end) {
      arr2.push({ "Date": start }); // Use $eq implicitly
    } else {
      arr2.push({ "Date": { $gte: start, $lt: end }});
  }

   //console.log(arr2,start)
  
    // Aggregate query to fetch dashboard ticket sums
    const sumDashboardTicket = await CashierreportModel.aggregate([
        {
            $facet: {
                sumGrossStake: [{ $match: { $and: arr2 } }, { $group: { _id: null, sumTicket: { $sum: "$Stake" } } }],
                sumPayinTicket: [{ $match: { $and: arr2 } }, { $group: { _id: null, sumTicket: { $sum: "$tickets" } } }],

                sumClaimedWinning: [{ $match: { $and: arr2 } }, { $group: { _id: null, sumTicket: { $sum: "$PayoutAmount" } } }],
                sumPayoutTicket: [{ $match: { $and: arr2 } }, { $group: { _id: null, sumTicket: { $sum: "$PayoutCount" } } }],

                sumUnClaimedWinning: [{ $match: { $and: arr2 } }, { $group: { _id: null, sumTicket: { $sum: "$UnclaimedAmount" } } }],
                sumUnclaimedTicket: [{ $match: { $and: arr2 } }, { $group: { _id: null, sumTicket: { $sum: "$UnclaimedCount" } } }],

                sumRevoked: [{ $match: { $and: arr2 } }, { $group: { _id: null, sumTicket: { $sum: "$RevokedAmount" } } }],
                sumRevokedCount: [{ $match: { $and: arr2 } }, { $group: { _id: null, sumTicket: { $sum: "$RevokedCount" } } }],

                sumActiveShops: [{ $match: { $and: arr2 } }, { $group: { _id: null, sumTicket: { $sum: 1 } } }],


                sumGGR: [{ $match: {$and: arr2 }}, { $group: { _id: null, sumTicket: { $sum: "$GGR" } } }],
                sumNET: [{ $match: {$and: arr2 }}, { $group: { _id: null, sumTicket: { $sum: "$NetBalance" } } }],
                share: [{ $match: {$and: arr2 }},  { $group: {_id: null, totalNet: { $sum: "$NetBalance" } }},{$project: {_id: 0,sumTicket: { $multiply: ["$totalNet", {$toDouble:myshare}] }}}]
               
            }
        }
    ]);

    const sumDashboardTicketonline = await playerportModel.aggregate([
      {
          $facet: {
              sumGrossStakeOnline: [{ $match: { $and: arr2 } }, { $group: { _id: null, sumTicket: { $sum: "$Stake" } } }],

              sumPayinTicketOnline: [{ $match: { $and: arr2 } }, { $group: { _id: null, sumTicket: { $sum: "$tickets" } } }],

              sumClaimedWinningOnline: [{ $match: { $and: arr2 } }, { $group: { _id: null, sumTicket: { $sum: "$PayoutAmount" } } }],
              sumPayoutTicketOnline: [{ $match: { $and: arr2 } }, { $group: { _id: null, sumTicket: { $sum: "$PayoutCount" } } }],

              sumUnClaimedWinningOnline: [{ $match: { $and: arr2 } }, { $group: { _id: null, sumTicket: { $sum: "$UnclaimedAmount" } } }],
              sumUnclaimedTicketOnline: [{ $match: { $and: arr2 } }, { $group: { _id: null, sumTicket: { $sum: "$UnclaimedCount" } } }],

              sumRevokedOnline: [{ $match: { $and: arr2 } }, { $group: { _id: null, sumTicket: { $sum: "$RevokedAmount" } } }],
              sumRevokedCountOnline: [{ $match: { $and: arr2 } }, { $group: { _id: null, sumTicket: { $sum: "$RevokedCount" } } }],

              sumActiveShopsOnline: [{ $match: { $and: arr2 } }, { $group: { _id: null, sumTicket: { $sum: 1 } } }],


              sumGGROnline: [{ $match: {$and: arr2 }}, { $group: { _id: null, sumTicket: { $sum: "$GGR" } } }],
              sumNETOnline: [{ $match: {$and: arr2 }}, { $group: { _id: null, sumTicket: { $sum: "$NetBalance" } } }],
              shareOnline: [{ $match: {$and: arr2 }},  { $group: {_id: null, totalNet: { $sum: "$NetBalance" } }},{$project: {_id: 0,sumTicket: { $multiply: ["$totalNet", {$toDouble:myshare}] }}}]
             
          }
      }
  ]);

    // Prepare response object
    const response = {
        DashUnClaimedWinning: getSum(sumDashboardTicket, "sumUnClaimedWinning"),
        DashUnClaimedWinningOnline: getSum(sumDashboardTicketonline, "sumUnClaimedWinningOnline"),

        numUnclaimedTicket: getSum(sumDashboardTicket, "sumUnclaimedTicket"),
        numUnclaimedTicketOnline: getSum(sumDashboardTicketonline, "sumUnclaimedTicketOnline"),

        DashGrossStake: getSum(sumDashboardTicket, "sumGrossStake"),
        DashGrossStakeOnline: getSum(sumDashboardTicketonline, "sumGrossStakeOnline"),

        numPayinTicket: getSum(sumDashboardTicket, "sumPayinTicket"),
        numPayinTicketOnline: getSum(sumDashboardTicketonline, "sumPayinTicketOnline"),

        DashClaimedWinning: getSum(sumDashboardTicket, "sumClaimedWinning"),
        DashClaimedWinningOnline: getSum(sumDashboardTicketonline, "sumClaimedWinningOnline"),

        numPayoutTicket: getSum(sumDashboardTicket, "sumPayoutTicket"),
        numPayoutTicketOnline: getSum(sumDashboardTicketonline, "sumPayoutTicketOnline"),

        DashRevoked: getSum(sumDashboardTicket, "sumRevoked"),
        DashRevokedOnline: getSum(sumDashboardTicketonline, "sumRevokedOnline"),

        numRevoked: getSum(sumDashboardTicket, "sumRevokedCount"),
        numRevokedOnline: getSum(sumDashboardTicketonline, "sumRevokedCountOnline"),

        ActiveShops: getGroupCount(sumDashboardTicket, "sumActiveShops"),
        ActiveOnline: getGroupCount(sumDashboardTicketonline, "sumActiveShopsOnline"),
       
        numGGR: getSum(sumDashboardTicket, "sumGGR"),
        numNET: getSum(sumDashboardTicket, "sumNET"),
        share: getSum(sumDashboardTicket, "share")
    };



    return res.status(201).send(response);

} catch (error) {
    console.error("Error fetching dashboard data:", error);
    return res.status(404).send({ error: "Fetching Error" });
}

}




const getGraphData = async (req, res) => {
  try {
    const { date = "", agent = "", company = "", access = "" } = req.query;

    if (!date || !company) {
      return res.status(400).send({ error: "Date and company are required." });
    }
    

    const query = [];
    if (company && access !== "SupperAdmin") query.push({ company });
    if (agent && ["Agent", "Manager", "AgentManager"].includes(access))
      query.push({ agent });

    const [startDate, endDate] = date.split(",");
    query.push({ Date: { $gte: startDate, $lte: endDate } });
    //query.push({ placedBy: { $ne: null }  });

    const queryCondition = query.length > 0 ? { $and: query } : {};

    const data = await TicketModel.aggregate([
      {
        $addFields: {
          placedOn: {
            $cond: {
              if: { $eq: [{ $type: "$placedOn" }, "string"] },
              then: { $dateFromString: { dateString: "$placedOn" } },
              else: "$placedOn", // If already a Date, leave as is
            },
          },
        },
      },
      { $match: queryCondition },
      {
        $group: {
          _id: {
            date: { $dateToString: { format: "%Y-%m-%d", date: "$placedOn" } },
            hour: { $hour: "$placedOn" },
            halfHour: {
              $cond: [{ $lt: [{ $minute: "$placedOn" }, 30] }, "00", "30"],
            },
          },
          totalStake: { $sum: "$stake" },
          totalPayout: { $sum: "$Payout" },
          totalRevoked: { $sum: "$Revoked" },
          totalUnclaimed: { $sum: "$Unclaimed" },
        },
      },
      {
        $project: {
          _id: 0,
          placedOn: {
            $concat: [
              { $toString: "$_id.hour" },
              ":",
              "$_id.halfHour",
            ],
          },
          totalStake: 1,
          totalPayout: 1,
          totalRevoked: 1,
          totalUnclaimed: 1,
          net: {
            $subtract: [
              { $subtract: ["$totalStake", {$add:["$totalPayout","$totalUnclaimed"]}] },
              "$totalRevoked",
            ],
          },
          rtp: {
            $cond: {
              if: { $eq: ["$totalStake", 0] },
              then: 0,
              else: {
                $multiply: [
                  { $divide: ["$totalPayout", "$totalStake"] },
                  100,
                ],
              },
            },
          },
        },
      },
      { $sort: { "placedOn": 1 } }, // Ensure sorting is by time
      {
        $setWindowFields: {
          partitionBy: null, // Apply cumulative calculation over all documents
          sortBy: { placedOn: 1 },
          output: {
            cumulativeStake: {
              $sum: "$totalStake",
              window: { documents: ["unbounded", "current"] }, // From start to current document
            },
            cumulativePayout: {
              $sum: "$totalPayout",
              window: { documents: ["unbounded", "current"] },
            },
            cumulativeUnclaimed: {
              $sum: "$totalUnclaimed",
              window: { documents: ["unbounded", "current"] },
            },
            cumulativeRevoked: {
              $sum: "$totalRevoked",
              window: { documents: ["unbounded", "current"] },
            },
            cumulativeNet: {
              $sum: "$net",
              window: { documents: ["unbounded", "current"] },
            },
          },
        },
      },
    ]);
    
    
    
    

    console.log(data);

    if (!data.length) {
      return res.status(404).send({
        error: "No data found for the provided filters.",
      });
    }

    return res.status(200).send(data);
  } catch (error) {
    console.error("Error fetching graph data:", error);
    return res.status(500).send({ error: "Internal Server Error" });
  }
};


  
  const getMobileGraghData = async (req, res) => {
    try {
      const { date = "", agent = "", company = "", access: Access = "" } = req.query;
  
      // Initialize the query array
      const query = [];
  
      // Add company filter if needed
      if (company && Access !== "SupperAdmin") {
        query.push({ company });
      }
  
      // Add agent filter if needed
      if (agent && ["Agent", "Manager", "AgentManager"].includes(Access)) {
        query.push({ agent });
      }

  
  
      // Add date filter
      const [startDate, endDate] = date.split(",");
      if (startDate === endDate) {
        query.push({ Date: startDate });
      } else {
        query.push({ Date: { $gt: startDate, $lte: endDate } });
      }
  
      // Build final query condition
      const queryCondition = query.length > 0 ? { $and: query } : {};
  
      // Fetch data from the model
      const slip = await TicketModel.find(queryCondition, {
        _id: 0,
        Payout: 1,
        Unclaimed: 1,
        Revoked: 1,
        stake: 1,
        placedOn: 1,
      });
  
      return res.status(201).send(slip);
    } catch (error) {
      return res.status(404).send({ error: "Fetching Error" });
    }
  };
module.exports = {
    getDashboardData,
    getGraphData,
    getLimitData,
    getMobileGraghData,
    FrankNet,
    CompanyNet
}
