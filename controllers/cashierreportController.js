const cashierreportModel = require('../models/cashierreportModel');
const CashierReportModel = require('../models/cashierreportModel');
const TicketModel  = require('../models/TicketModel');
const {getDate,getTime} = require('../util/util');
const { format } = require('date-fns');
 

const addCashierReport = async(cashier,date) => {
    try {
        const setBetslip = async () => {
            const ticket = new CashierReportModel({
                shop: cashier.shopName,
                Cashier: cashier.placedBy,
                tickets: 1,
                Stake: cashier.stake,
                Date: date,
                PayoutAmount: 0,
                PayoutCount: 0,
                UnclaimedAmount: 0,
                UnclaimedCount: 0,
                RevokedAmount: 0,
                RevokedCount: 0,
                GGR: 0,
                NetBalance: cashier.stake,
                limit: cashier.limit,
                currentLimit: 0
            });
    
            const savedTicket = await ticket.save(); // Await the save operation
    
            return savedTicket; // Return the saved document
        };
    
        const savedTicket = await setBetslip(); // Execute the async function
    
        return res.status(200).send(savedTicket); // Send response with saved ticket
    } catch (error) {
        console.error('Error saving ticket:', error);
        return res.status(500).send({ error: "Failed to save ticket" });
    }
    
}

const verifyCashierLimit = async (req, res, next) => {
    try {
        const { casher } = req.method === "GET" ? req.query : req.body;
    
        // Check if user exists for today's date
        const user = await CashierReportModel.findOne({ Cashier: casher, Date: getDate() });
    
    
        if (user) {
            if (user.state !== "Normal") {
                 return res.status(404).send({ error: "You have exceeded your cashier limit" });
            }
        }
    
        next(); // Proceed to the next middleware or route handler
    } catch (error) {
        console.error('Error in cashier verification:', error);
        return res.status(500).send({ error: "Verification Error" });
    }
    
 
 }
const getAllCashierReport = async (req, res) => {
    try {
        const pagination = parseInt(req.query.size) || 10;
        const pageNumber = parseInt(req.query.start) || 0;
        const globalFilter = req.query.globalFilter || "";
        const sorting = req.query.sorting || "";
        const dataFilter = JSON.parse(req.query.data || "{}");
    
        const agent = req.query.agent || "";
        const company = req.query.company || "";
        const access = req.query.access || "";
    
        // Build match conditions
        const matchConditions = [];
    
        if (company !== "" && access !== "SupperAdmin") {
            matchConditions.push({ company: { $regex: company, $options: "i" } });
        }
        if (agent !== "" && ["Manager", "Agent", "AgentManager"].includes(access)) {
            matchConditions.push({ agent: agent });
        }
        if (dataFilter.date && dataFilter.date.length > 0) {
            const dateMatch = dataFilter.date[0] === dataFilter.date[1]
                ? { Date: dataFilter.date[0] }
                : { Date: { $gt: dataFilter.date[0], $lte: dataFilter.date[1] } };
            matchConditions.push(dateMatch);
        }
        if (access === "SupperAdmin" && dataFilter.company) {
            matchConditions.push({ company: dataFilter.company });
        }
        if (["SupperAdmin", "SupperManager", "SupperAgent", "Finance", "IT"].includes(access) && dataFilter.agent) {
            matchConditions.push({ agent: dataFilter.agent });
        }
        if (["SupperAdmin", "SupperManager", "SupperAgent", "Finance", "IT","Agent","AgentManager","Manager"].includes(access) && dataFilter.shop) {
            matchConditions.push({ shop: dataFilter.shop });
        }
        if (["SupperAdmin", "SupperManager", "SupperAgent", "Finance", "IT","Agent","AgentManager","Manager"].includes(access) && dataFilter.cashier) {
            matchConditions.push({ Cashier: dataFilter.cashier });
        }
    
        // Prepare sort filter
        let sortFilter = {};
        if (dataFilter.sort) {
            switch (dataFilter.sort) {
                case "Stake":
                    sortFilter = { Stake: dataFilter.order === "ASC" ? 1 : -1 };
                    break;
                case "NetBalance":
                    sortFilter = { NetBalance: dataFilter.order === "ASC" ? 1 : -1 };
                    break;
                case "GGR":
                    sortFilter = { GGR: dataFilter.order === "ASC" ? 1 : -1 };
                    break;
                case "Tickets":
                    sortFilter = { tickets: dataFilter.order === "ASC" ? 1 : -1 };
                    break;
                default:
                    sortFilter = { NetBalance: -1 };
                    //sortFilter = { tickets: dataFilter.order === "ASC" ? 1 : -1 };
            }
        } else {
            sortFilter = { NetBalance: -1 };
            //sortFilter = { tickets: dataFilter.order === "ASC" ? 1 : -1 };
        }
    
        // Aggregate pipeline stages
        const aggregationPipeline = [
            { $match: matchConditions.length > 0 ? { $and: matchConditions } : {} },
            {
                $group: {
                    _id: { company: "$company", agent: "$agent",shop:"$shop", Cashier: "$Cashier"},
                    Stake: { $sum: "$Stake" },
                    tickets: { $sum: "$tickets" },
                    PayoutAmount: { $sum: "$PayoutAmount" },
                    UnclaimedAmount: { $sum: "$UnclaimedAmount" },
                    RevokedAmount: { $sum: "$RevokedAmount" },
                    card: { $sum: "$card" },
                    withdrawal: { $sum: "$withdrawal" },
                    GGR: { $sum: "$GGR" },
                    NetBalance: { $sum: "$NetBalance" }
                }
            },
            { $sort: sortFilter },
            { $skip: pageNumber },
            { $limit: pagination }
        ];

        // Aggregate pipeline stages
        const aggregationPipeline2 = [
            { $match: matchConditions.length > 0 ? { $and: matchConditions } : {} },
            {
                $group: {
                    _id: { company: "$company", agent: "$agent",shop: "$shop", Cashier: "$Cashier"},
                    Stake: { $sum: "$Stake" },
                    tickets: { $sum: "$tickets" },
                    PayoutAmount: { $sum: "$PayoutAmount" },
                    UnclaimedAmount: { $sum: "$UnclaimedAmount" },
                    RevokedAmount: { $sum: "$RevokedAmount" },
                    card: { $sum: "$card" },
                    withdrawal: { $sum: "$withdrawal" },
                    GGR: { $sum: "$GGR" },
                    NetBalance: { $sum: "$NetBalance" }
                }
            },
            { $sort: { NetBalance: -1 }},
        ];
    
        // Execute queries
        const [allcashierQuery,cashierQuery, countQuery, sumQuery] = await Promise.all([
            CashierReportModel.aggregate(aggregationPipeline2),
            CashierReportModel.aggregate(aggregationPipeline),
            CashierReportModel.countDocuments(matchConditions.length > 0 ? { $and: matchConditions } : {}),
            CashierReportModel.aggregate([
                { $match: matchConditions.length > 0 ? { $and: matchConditions } : {} },
                {
                    $group: {
                        _id: null,
                        sumNETResult: { $sum: "$NetBalance" },
                        sumGrossStake: { $sum: "$Stake" },
                        sumTickets: { $sum: "$tickets" },
                        sumClaimedWinning: { $sum: "$PayoutAmount" }
                    }
                }
            ])
        ]);
    
        // Prepare response object
        const result = {
            allCashiers:allcashierQuery,
            cashier: cashierQuery,
            NETResult: sumQuery.length > 0 ? sumQuery[0].sumNETResult : 0,
            Tickets: sumQuery.length > 0 ? sumQuery[0].sumTickets : 0,
            GrossStake: sumQuery.length > 0 ? sumQuery[0].sumGrossStake : 0,
            ClaimedWinning: sumQuery.length > 0 ? sumQuery[0].sumClaimedWinning : 0,
            count: parseInt(countQuery),
            date: dataFilter.date[0] === dataFilter.date[1]? `${dataFilter.date[0]}`: `${dataFilter.date[0]} --- ${dataFilter.date[1]}`
        };
    
        // Send response
        return res.status(201).send(result);
    
    } catch (error) {
        console.error('Error in fetching data:', error);
        return res.status(404).send({ error: "Fetching Error" });
    }
 } 

 const getAllCashierLimit= async (req, res) => {
    try {
        const { size, start, data = "{}", agent = "", company = "", access = "" } = req.query;

        const pagination = parseInt(size) || 10;
        const pageNumber = parseInt(start) || 0;
        const dataFilter = JSON.parse(data) || {};

        const arr = [];
        const arr2 = [];

        // Build arr2 based on company and access
        if (company !== "" && access !== "SupperAdmin") {
            arr2.push({ "company": { $regex: company, $options: "i" } });
        }
        if (agent !== "" && ["Agent", "Manager", "AgentManager"].includes(access)) {
            arr2.push({ "agent": { $regex: agent, $options: "i" } });
        }
        arr2.push({ "Date": getDate() });

        // Build arr based on access level and dataFilter
        if (access === "SupperAdmin" && dataFilter.company !== "") {
            arr.push({ "company": { $regex: dataFilter.company, $options: "i" } });
        } else if (["SupperAdmin", "SupperManager", "SupperAgent", "Finance", "IT"].includes(access)) {
            if (dataFilter.agent !== "") {
                arr.push({ "agent": { $regex: dataFilter.agent, $options: "i" } });
            }
        }
        if (dataFilter.shop !== "") {
            arr.push({ "shop": { $regex: dataFilter.shop, $options: "i" } });
        }
        if (dataFilter.cashier !== "") {
            arr.push({ "Cashier": { $regex: dataFilter.cashier, $options: "i" } });
        }
        if (dataFilter.status !== "") {
            arr.push({ "status": { $regex: dataFilter.status, $options: "i" } });
        }
        arr.push({ "Date": getDate() });

        const aggregationPipeline2 = [
            { $match:  arr.length > 1 || arr2.length > 1 ? { $and: [...arr, ...arr2] } : { "Date": getDate() } },
            {
                $project:{
                    _id:0,
                    Date: 1,
                    company: 1,
                    agent: 1,
                    shop:1,
                    Cashier:1,
                    tickets: 1,   
                    Stake:1,
                    PayoutAmount:1,
                    card:1,
                    withdrawal:1,
                    currentLimit:1,
                    limit:1,                 
                    NetBalance: 1,
                    extendHistory:1
                 }
            },
            { $sort: { NetBalance: -1 }},
        ];

        const [cashier, count] = await Promise.all([
            CashierReportModel.aggregate(aggregationPipeline2),
            CashierReportModel.countDocuments(
                arr.length > 1 || arr2.length > 1 ? { $and: [...arr, ...arr2] } : { "Date": getDate() }
            ),
            
        ]);

        return res.status(201).send({ 
            cashier: cashier, 
            count: parseInt(count),
            date: getDate()
        });
    } catch (error) {
        console.error('Error:', error);
        return res.status(404).send({ error: "Fetching Error" });
    }
 } 

 const getCashierReport = async (req, res) => {
    try {
        const cashier = req.query.cashier || "";
        const filters = JSON.parse(req.query.filters || '[]'); // Ensure filters is an array
        const shop = req.query.shop || "";
        const agent = req.query.agent || "";
        const company = req.query.company || "";
        
        const queryConditions = [];
        
        if (company) queryConditions.push({ "company": company });
        if (agent) queryConditions.push({ "agent": agent });
        if (shop) queryConditions.push({ "shop": shop });
        if (cashier) queryConditions.push({ "Cashier": cashier });
        
        if (filters.length > 0) {
            const dateFilter = filters.find(f => f.id === "date");
            if (dateFilter) {
                const date = new Date(dateFilter.value);
                const formattedDate = format(date.toLocaleString(), 'yyyy-MM-dd');
                queryConditions.push({ "Date": formattedDate });
            }
        } else {
            queryConditions.push({ "Date": getDate() });
        }
        
        const cashierReport = await CashierReportModel.find({ $and: queryConditions });
        return res.status(200).send({ cashier: cashierReport });
    } catch (error) {
        console.error("Error in fetching cashier report:", error);
        return res.status(500).send({ error: "Fetching Error" });
    }
    
 } 
 const CashierReport = async(cashier,date) => {
    try {
        let existingCashier = await CashierReportModel.findOne({ Cashier: cashier.placedBy });

        if (existingCashier) {
            const tickets = parseInt(existingCashier.tickets) + 1;
            const Stake = parseInt(existingCashier.Stake) + parseInt(cashier.stake);

            // Update existing cashier report
            existingCashier = await CashierReportModel.findOneAndUpdate(
                { Cashier: cashier.placedBy },
                {
                    shop: cashier.shopName,
                    tickets: tickets,
                    Stake: Stake,
                    Date: date
                },
                { new: true } // To return the updated document
            );
        } else {
            // Add new cashier report
            existingCashier = await addCashierReport(cashier, date); // Assuming addCashierReport is defined elsewhere
        }

        return existingCashier; // Return the updated or newly added cashier report
    } catch (error) {
        console.error('Error updating or adding cashier report:', error);
        throw error; // Re-throw the error to be caught by the caller
    }

  }
const resetCashierLimit  = async (req, res) => {
    try {
        const { cashier, date } = req.query;
    
        const updatedCashier = await CashierReportModel.findOneAndUpdate(
            { Cashier: cashier, Date: date },
            { state: "Normal", currentLimit: 0 },
            { new: true } // To return the updated document
        );
    
        if (updatedCashier) {
            return res.status(200).send(updatedCashier);
        } else {
            return res.status(404).send({ error: "Cashier report not found" });
        }
    } catch (error) {
        console.error('Error updating cashier report:', error);
        return res.status(500).send({ error: "Failed to update cashier report" });
    }
    
}

const updateCashierLimit = async (req, res) => {
    try {
        const profile = req.query.profile ? JSON.parse(req.query.profile) : {};

         // Validate required fields
         if (!profile?.Agent || !profile?.Cashier || !profile?.MoneyLeft  || !profile?.Limit || !profile?.Date ) {
            return res.status(400).json({ error: "All parameters (Cashier, MoneyLeft, Limit and Date) are required." });
         }

         // Fetch agent data
         const cashierData = await cashierreportModel.findOne({Cashier: profile.Cashier, Date: profile.Date});
         if (!cashierData) {
                    return res.status(404).json({ error: "Company not found" });
         }
         
        if (!cashierData.currentLimit) {
                     return res.status(404).json({ error: "Cashier already redeemed" });
        }

         // Calculate money left and validate
        const moneyLeft = cashierData.currentLimit - profile.MoneyLeft;
        if (moneyLeft < 0 ){
            return res.status(404).json({ error: "Wrong data input..!" });
       }

        const result = await CashierReportModel.findOneAndUpdate(
            { Cashier: profile.Cashier, Date: profile.Date },
            {
                $set: {
                      state: "Normal",
                      currentLimit: 0
                },
                $inc: {
                    moneyLeft: moneyLeft // Will be added or updated
                },
                $push: {
                    extendHistory: {
                        $each: [
                            {   agent: profile.Agent,
                                cashier: profile.Cashier, // Use `company` from the query
                                limit: cashierData.limit,
                                currentLimit: cashierData.currentLimit,
                                moneyLeft: moneyLeft || 0, // Default to 0 if `moneyLeft` is null
                                Time: `${getTime()}`
                            }
                        ],
                        $slice: -10, // Keeps only the last 10 entries
                    }
                }
            },
            {
                returnDocument: "after",
                projection: {
                    status: 1,
                    limit: 1,
                    currentLimit: 1,
                    Date: 1,
                    moneyLeft: 1,
                    extendHistory: 1,
                },
                upsert: true // Create a document if none exists
            }
        );

        if (!result) {
            return res.status(404).send({ error: "No document found for the specified company." });
        }

        return res.status(200).send(result);
    } catch (error) {
        console.error("Error updating company limit:", error);
        return res.status(500).send({ error: "An error occurred while processing the request." });
    }
};
module.exports = {
    addCashierReport,
    getAllCashierReport,
    getAllCashierLimit,
    CashierReport,
    getCashierReport,
    verifyCashierLimit,
    resetCashierLimit,
    updateCashierLimit
 }