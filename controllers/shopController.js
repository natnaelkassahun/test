const ShopModel = require('../models/shopModel');
const RetailreportModel = require('../models/retailreportModel');
const CashierreportModel = require('../models/cashierreportModel');
const FrankreportModel = require('../models/frankreportModel');
const { CashierReport } = require('./cashierreportController');
const {getDate,getTime} = require('../util/util');
const CashierModel = require('../models/cashierModel');
const PlayerportModel = require('../models/playerportModel');
const bcrypt = require("bcrypt");
const playerModel = require('../models/playerModel');
const adminModel = require('../models/adminModel');
const playerportModel = require('../models/playerportModel');
const fs = require('fs');
const TicketModel = require('../models/TicketModel');
const {saveBingoDraw,loadBingoDraw } = require('../Timer/Bingo/Bingo.jsx');
const pdfParse = require('pdf-parse');
const mongoose = require("mongoose");
const shopModel = require('../models/shopModel');
const cashierreportModel = require('../models/cashierreportModel');


function isTodayTuesday() {
  // Get today's date
  const today = new Date();
  
  // Return true only if today is Tuesday (2)
  return  [2,3,4,5,6].includes(today.getDay());
}

function extractDate(datetime) {
  const date = new Date(datetime);
  return date.toISOString().split('T')[0]; // Extract only the date part
}

function calculateDaysBetween(startDate, endDate) {
  // Parse the dates
  const start = new Date(startDate);
  const end = new Date(endDate);
  
  // Calculate the difference in milliseconds
  const differenceInMs = end - start;
  
  // Convert milliseconds to days
  const days = differenceInMs / (1000 * 60 * 60 * 24);
  
  return Math.floor(days);
}



const addShop = async (req, res, next) => {
    try {
        const { company, agent, shopName, shopLocation, odds, numberOfCashier, passwords,activeGames,BingoSetting,shopModeType,share,credit,reportType } = req.body;

    
        // Check if shopName already exists
        const existShopname = await ShopModel.findOne({ shopName });
        if (existShopname) {
            return res.status(400).send({ error: "Please use a unique shopname" });
        }
    
        // Create a new ShopModel instance
        const shop = new ShopModel({
            company,
            agent,
            shopName,
            shopLocation,
            status: "Active",
            action: "",
            oddType: odds,
            numberOfCashier,
            activeGames,
            ExtendDate: `${getDate()} ${getTime()}`,
            BingoSetting:BingoSetting,
            shopModeType:shopModeType || "Frank-1",
            share: share ? `${share}%` : "",
            credit: parseInt(credit) || 0,
            Net: 0,
            limit: 0,
            reportType:reportType
        });
    
        // Save shop to database
        const savedShop = await shop.save();
    
        // Prepare array to hold CashierModel documents and hash passwords
        const documents = [];
        const passwordPromises = passwords.map(async (password, index) => {
            try {
                const hashedPassword = await bcrypt.hash(password.toString(), '$2a$10$CwTycUXWue0Thq9StjUM0u');
                documents.push({
                    company,
                    agent,
                    shop: shopName,
                    firstName: `C${index + 1}`,
                    lastName: "C",
                    userName: `${shopName}.c${index + 1}`,
                    password: hashedPassword,
                    status: "Active",
                    online: "Inactive",
                    limit: 10000
                });
            } catch (error) {
                throw new Error("Error hashing password");
            }
        });
    
        // Wait for all password hashing promises to complete
        await Promise.all(passwordPromises);
    
        // Insert CashierModel documents into database
        const savedCashiers = await CashierModel.insertMany(documents);
    
        // Return response with saved cashiers
        return res.status(201).send(savedCashiers);
    
    } catch (error) {
        console.error("Error saving shop and cashiers:", error);
        return res.status(500).send({ error: "Failed to save shop and cashiers" });
    }
    
}

const getAllShops = async (req, res) => {
    try{
        const pagination = parseInt(req.query.size) ;
        //PageNumber From which Page to Start 
        const pageNumber = parseInt(req.query.start) ;
        const globalFilter = req.query.globalFilter || "" ;
        const columnFilters = req.query.columnFilters || [] ;
        const sorting = req.query.sorting || "" ;

        const dataFliter = JSON.parse(req.query.data) || {} ;

        const agent = req.query.agent || "" ;
        const company = req.query.company || "" ;
        const Access = req.query.access || "" ;

        const arr2 =[]
        if(company!="" && Access != "SupperAdmin") 
            arr2.push({"company": company })
        if(agent!=""&& ["Agent","Manager","AgentManager"].includes(Access)) 
            arr2.push({"agent": agent })
        if(arr2.length == 0)
            arr2.push({})

        const arr =[] 
        if(Access == "SupperAdmin"){
            if(dataFliter.company!="") 
                arr.push({"company": dataFliter.company })
        }else{
            arr.push({"company": company })
        }
        if(["SupperAdmin","SupperManager","SupperAgent","Finance","IT"].includes(Access)){
            if(dataFliter.agent!="") 
                arr.push({"agent": dataFliter.agent })
        }
        if(dataFliter.status!="")
             arr.push({"status": dataFliter.status })
        if(dataFliter.shop!="")
             arr.push({"shopName": dataFliter.shop })
        if(dataFliter.location!="")
             arr.push({"shopLocation": dataFliter.location })

        
        
        ShopModel.find(
            (Access === "SupperAdmin" && arr.length > 0) || arr.length > 1 ? {$and:arr}:{$and:arr2})
        //skip takes argument to skip number of entries 
        .select('company agent shopName shopLocation BingoSetting activeGames shopModeType credit share reportType status online _id')
        .sort({ "updatedAt":dataFliter.order != ""? dataFliter.order == "ASC"?  -1:1:-1})
        .skip(pageNumber)
        .limit(pagination)
        .then(async(shop)=> {
            var count = await ShopModel.countDocuments((Access === "SupperAdmin" && arr.length > 0) || arr.length > 1 ? {$and:arr}:{$and:arr2})
            
            return res.status(201).send({shop:shop,count:parseInt(count)})
                   
        })
        .catch(err => {
            res.status(400).send({
                "err": err
            })
        })
        
    } catch(error){
        return res.status(404).send({error: "Fetching Error"})
    }
 }

 const getAllShopLimit = async (req, res) => {
  try {
    // Parse query parameters with defaults
    const pagination = parseInt(req.query.size) || 10;
    const pageNumber = parseInt(req.query.start) || 0;
    const dataFilter = JSON.parse(req.query.data || '{}');
    const { agent = '', company = '', access = '' } = req.query;

    // Validate pagination parameters
    if (pagination <= 0 || pageNumber < 0) {
      return res.status(400).json({ error: 'Invalid pagination parameters' });
    }

    // Base conditions for all queries
    const conditions = [
      { $or: [{ access: 'Agent' }, { access: 'Manager' }] },
      { AgentType: dataFilter.AgentType },
    ];

    // Add company filter
    if (company && access !== 'SupperAdmin') {
      conditions.push({ company });
    } else if (dataFilter.company && access === 'SupperAdmin') {
      conditions.push({ company: dataFilter.company });
    }

    // Add agent filter
    if (agent && ['Agent', 'Manager', 'AgentManager'].includes(access)) {
      conditions.push({ agent });
    } else if (dataFilter.agent && ['SupperAdmin', 'SupperManager', 'SupperAgent', 'Finance', 'IT'].includes(access)) {
      conditions.push({ username: dataFilter.agent });
    }

    // Add status filter
    if (dataFilter.status) {
      conditions.push({ status: dataFilter.status });
    }

    // Construct MongoDB query
    const query = { $and: conditions } ;

    // Define sort order
    const sortOrder = dataFilter.order === 'ASC' ? 1 : -1;

    // Execute query with pagination and sorting
    const [agents, count] = await Promise.all([
      shopModel
        .find(query)
        .select('_id company agent shopName access firstName lastName username Net share credit limit extendHistory moneyLeft ExtendDate phone status online AgentType')
        .skip(pageNumber * pagination)
        .limit(pagination)
        .sort({ updatedAt: sortOrder })
        .lean(),
      shopModel.countDocuments(query),
    ]);

    // Return response
    return res.status(200).json({ agent: agents, count });
  } catch (error) {
    console.error('Error fetching shop limits:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
};
 const verifyShop = async (req, res, next) => {
    try {
        let shopName;
        if (req.method === "GET") {
            shopName = req.query.shopName;
        } else {
            shopName = req.body.shopName;
        }
    
        // Check if shopName is provided
        if (!shopName) {
            return res.status(400).send({ error: "Missing shopName parameter" });
        }
    
        // Check if the shop exists
        const user = await ShopModel.findOne({ shopName });
    
        if (!user) {
            return res.status(404).send({ error: "Couldn't find shop" });
        }
    
        // Proceed to the next middleware or function if the shop exists
        next();
    
    } catch (error) {
        console.error('Error checking shop existence:', error);
        return res.status(500).send({ error: "Internal Server Error" });
    }
 
 }
 const updateShopBingoSetting = async (req, res) => {
    try {
      const { id, profile } = req.body;
  
      if (!id || !profile) {
        return res.status(400).send({ error: "Missing required parameters" });
      }
  
      const updatedUser = await ShopModel.updateOne(
        { _id: id },
        {
          BingoSetting: profile.bingoSetting || [],
        }
      );
  
      if (updatedUser.modifiedCount === 0) {
        return res.status(404).send({ error: "Shop not found or no changes made" });
      }
  
      return res.status(200).send({
        message: "User updated successfully",
        shop: updatedUser,
      });
  
    } catch (error) {
      console.error("Error updating shop profile:", error);
      return res.status(500).send({ error: "Internal Server Error" });
    }
  };
  
 const updateShopProfile = async (req, res) => {
    try {
      const { id, profile: rawProfile } = req.query;
  
      if (!id || !rawProfile) {
        return res.status(400).send({ error: "Missing required parameters" });
      }
  
      // Parse the profile string into an object
      const profile = JSON.parse(rawProfile);
  
      const updatedUser = await ShopModel.updateOne(
        { _id: id },
        {
          company: profile.Company,
          agent: profile.Agent,
          shopName: profile.ShopName,
          shopLocation: profile.ShopLocation,
          activeGames: profile.activeGames || [],
          shopModeType: profile.shopModeType ,
          credit:profile.credit || 0,
          share: profile.share || 0,
          reportType:profile.reportType || "On Limit"
        }
      );
  
      if (updatedUser.nModified === 0) {
        return res.status(404).send({ error: "Shop not found or no changes made" });
      }
  
      return res.status(201).send({
        message: "User updated successfully",
        shop: updatedUser,
      });
    } catch (error) {
      console.error("Error updating shop profile:", error);
      return res.status(500).send({ error: "Internal Server Error" });
    }
  };
  
  const updateShopOnlineState = async (req, res) => {
    try {
    const { id, OnlineStatus } = req.query;

    // Validate inputs if necessary
    if (!id || !OnlineStatus) {
        return res.status(400).send({ error: "Missing required parameters" });
    }

    const updatedShop = await ShopModel.findByIdAndUpdate(id, { online:OnlineStatus }, { new: true });

    if (!updatedShop) {
        return res.status(404).send({ error: "Shop not found" });
    }

    return res.status(201).send(updatedShop);

} catch (error) {
    console.error('Error updating shop:', error);
    return res.status(500).send({ error: "Internal Server Error" });
}

  }
  const updateShopState = async (req, res) => {
    try {
    const { id, status } = req.query;

    // Validate inputs if necessary
    if (!id || !status) {
        return res.status(400).send({ error: "Missing required parameters" });
    }

    const updatedShop = await ShopModel.findByIdAndUpdate(id, { status }, { new: true });

    if (!updatedShop) {
        return res.status(404).send({ error: "Shop not found" });
    }

    return res.status(201).send(updatedShop);

} catch (error) {
    console.error('Error updating shop:', error);
    return res.status(500).send({ error: "Internal Server Error" });
}

  }
  const deleteShop = async (req, res) => {
    try {
        const { shopId } = req.body;
    
        const deletedShop = await ShopModel.findOneAndDelete({ _id: shopId });
    
        if (!deletedShop) {
            return res.status(404).send({ error: "Shop Not Found" });
        }
    
        return res.status(201).send(deletedShop);
    
    } catch (error) {
        console.error('Error deleting shop:', error);
        return res.status(500).send({ error: "Internal Server Error" });
    }
  }  

  
  const getShopList = async (req, res) => {
    try {

      const company = req.query.company || "";
      const agent = req.query.agent || "";
      const access = req.query.access || ""; // Fixed typo: SupperAdmin to SuperAdmin
      
      // Building query based on parameters
      console.log(JSON.stringify(req.query))
      const query = {};
  
      if (company !== "" && access !== "SupperAdmin") {
        query.company = company;
      }
  
      if (agent !== "" && ["Agent", "Manager", "AgentManager"].includes(access)) {
        query.agent = agent;
      }

      
      // Using async/await for better readability and error handling
      const shops = await ShopModel.find(query)
      .select('shopName -_id')
      .sort({ createdAt: -1 });
      //console.log(JSON.stringify(shops))
      return res.status(200).send(shops);
    } catch (error) {
      console.error('Error in fetching data:', error);
      return res.status(500).send({ error: "Internal Server Error" });
    }
  };
  
 const getAllShopReport = async (req, res) => {
    try {
        const pagination = parseInt(req.query.size) || 10;
        const pageNumber = parseInt(req.query.start) || 0;
        const globalFilter = req.query.globalFilter || "";
        const sorting = req.query.sorting || "";
        const dataFilter = JSON.parse(req.query.data || "{}");
    
        const agent = req.query.agent || "";
        const company = req.query.company || "";
        const access = req.query.access || "";
        
    
        // Prepare match conditions
        const matchConditions = [];
    
        if (company !== "" && access !== "SupperAdmin") {
            matchConditions.push({ company: company });
        }else if(dataFilter.company){
            matchConditions.push({ company: dataFilter.company });
        }
        if (["Agent", "Manager", "AgentManager"].includes(access) && agent !== "") {
            matchConditions.push({ agent: agent });
        }else if(dataFilter.agent){
            matchConditions.push({ agent: dataFilter.agent });
        }


        if (dataFilter.date && dataFilter.date.length > 0) {
            const dateMatch = dataFilter.date[0] === dataFilter.date[1]
                ? { Date: dataFilter.date[0] }
                : { Date: { $gt: dataFilter.date[0], $lte: dataFilter.date[1] } };
            matchConditions.push(dateMatch);
        }
        if (dataFilter.shop) {
            matchConditions.push({ shop: dataFilter.shop });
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
                    _id: { company: "$company", agent: "$agent", shop: "$shop" },
                    Stake: { $sum: "$Stake" },
                    tickets: { $sum: "$tickets" },
                    PayoutAmount: { $sum: "$PayoutAmount" },
                    UnclaimedAmount: { $sum: "$UnclaimedAmount" },
                    RevokedAmount: { $sum: "$RevokedAmount" },
                    card: { $sum: "$card" },
                    withdrawal: { $sum: "$withdrawal" },
                    GGR: { $sum: "$GGR"},
                    NetBalance: { $sum: "$NetBalance"},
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
                    _id: { company: "$company", agent: "$agent", shop: "$shop"},
                    Stake: { $sum: "$Stake" },
                    tickets: { $sum: "$tickets" },
                    PayoutAmount: { $sum: "$PayoutAmount" },
                    UnclaimedAmount: { $sum: "$UnclaimedAmount" },
                    RevokedAmount: { $sum: "$RevokedAmount" },
                    card: { $sum: "$card" },
                    withdrawal: { $sum: "$withdrawal" },
                    GGR: { $sum: "$GGR"},
                    NetBalance: { $sum: "$NetBalance"}
                }
            },
            {
                $project: {
                    _id: 0,  // Exclude the _id field
                    Stake: 1,
                    tickets: 1,
                    PayoutAmount: 1,
                    UnclaimedAmount: 1,
                    RevokedAmount: 1,
                    card: 1,
                    withdrawal: 1,
                    GGR: 1,
                    NetBalance: 1
                }
            },
            { $sort: { NetBalance: -1 }}
        ];
    
    
        // Execute queries
        const [allcashierQuery,cashierQuery, countQuery, sumQuery] = await Promise.all([
            CashierreportModel.aggregate(aggregationPipeline2),
            CashierreportModel.aggregate(aggregationPipeline),
            CashierreportModel.countDocuments(matchConditions.length > 0 ? { $and: matchConditions } : {}),
            CashierreportModel.aggregate([
                { $match: matchConditions.length > 0 ? { $and: matchConditions } : {} },
                {
                    $group: {
                        _id: null,
                        sumCard: { $sum: "$card" },
                        sumWithdrawal: { $sum: "$withdrawal" },
                        sumNETResult: { $sum: "$NetBalance"},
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
            Card: sumQuery.length > 0 ? sumQuery[0].sumCard : 0,
            Withdrawal: sumQuery.length > 0 ? sumQuery[0].sumWithdrawal : 0,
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

 const getAllOnlineShopReport = async (req, res) => {
    try {
        const pagination = parseInt(req.query.size) || 10;
        const pageNumber = parseInt(req.query.start) || 0;
        const globalFilter = req.query.globalFilter || "";
        const sorting = req.query.sorting || "";
        const dataFilter = JSON.parse(req.query.data || "{}");
    
        const agent = req.query.agent || "";
        const company = req.query.company || "";
        const access = req.query.access || "";
        
    
        // Prepare match conditions
        const matchConditions = [];
    
        if (company !== "" && access !== "SupperAdmin") {
            matchConditions.push({ company: company });
        }else if(dataFilter.company){
            matchConditions.push({ company: dataFilter.company });
        }
        if (["Agent", "Manager", "AgentManager"].includes(access) && agent !== "") {
            matchConditions.push({ agent: agent });
        }else if(dataFilter.agent){
            matchConditions.push({ agent: dataFilter.agent });
        }


        if (dataFilter.date && dataFilter.date.length > 0) {
            const dateMatch = dataFilter.date[0] === dataFilter.date[1]
                ? { Date: dataFilter.date[0] }
                : { Date: { $gt: dataFilter.date[0], $lte: dataFilter.date[1] } };
            matchConditions.push(dateMatch);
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
                $lookup: {
                    from: "admins", // Ensure this is the correct collection name
                    localField: "agent", // Field from PlayerportModel
                    foreignField: "username", // Field in the "admins" collection
                    as: "agentInfo" // Output array with matched agent data
                }
            },
            {
                $unwind: {
                    path: "$agentInfo",
                    preserveNullAndEmptyArrays: true // Continue even if there's no match
                }
            },
            {
                $group: {
                    _id: { company: "$company", agent: "$agent"},
                    tickets: { $sum: "$tickets" },
                    Stake: { $sum: "$Stake" },                    
                    UnclaimedAmount: { $sum: "$UnclaimedAmount" },
                    card: { $sum: "$card" },
                    withdrawal: { $sum: "$withdrawal" },
                    GGR: { $sum: {$subtract: ["$Stake" ,"$UnclaimedAmount"]}},
                    share: { $first: "$agentInfo.share" } // Get the share value from agentInfo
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
                $lookup: {
                    from: "admins", // Ensure this is the correct collection name
                    localField: "agent", // Field from PlayerportModel
                    foreignField: "username", // Field in the "admins" collection
                    as: "agentInfo" // Output array with matched agent data
                }
            },
            {
                $unwind: {
                    path: "$agentInfo",
                    preserveNullAndEmptyArrays: true // Continue even if there's no match
                }
            },
            {
                $group: {
                    _id: { company: "$company", agent: "$agent" },
                    tickets: { $sum: "$tickets" },
                    Stake: { $sum: "$Stake" },                    
                    UnclaimedAmount: { $sum: "$UnclaimedAmount" },
                    card: { $sum: "$card" },
                    withdrawal: { $sum: "$withdrawal" },
                    GGR: { $sum: {$subtract: ["$Stake" ,"$UnclaimedAmount"]}},
                    share: { $first: "$agentInfo.share" } // Get the share value from agentInfo
                }
            },
            { $sort: { NetBalance: -1 } }
        ];
        
    
    
        // Execute queries
        const [allcashierQuery,cashierQuery, countQuery, sumQuery] = await Promise.all([
            PlayerportModel.aggregate(aggregationPipeline2),
            PlayerportModel.aggregate(aggregationPipeline),
            PlayerportModel.countDocuments(matchConditions.length > 0 ? { $and: matchConditions } : {}),
            PlayerportModel.aggregate([
                { $match: matchConditions.length > 0 ? { $and: matchConditions } : {} },
                {
                    $group: {
                        _id: null,
                        sumNETResult: { $sum: {$subtract: ["$Stake" ,"$UnclaimedAmount"]}},
                        sumGrossStake: { $sum: "$Stake" },
                        sumTickets: { $sum: "$tickets" },
                        sumCard: { $sum: "$card" },
                        sumWithdrawal: { $sum: "$withdrawal" },
                        sumClaimedWinning: { $sum: "$UnclaimedAmount" }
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
            Card: sumQuery.length > 0 ? sumQuery[0].sumCard : 0,
            Withdrawal: sumQuery.length > 0 ? sumQuery[0].sumWithdrawal : 0,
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

 const getAllCompanyReport = async (req, res) => {
    try {
        const pagination = parseInt(req.query.size) || 10;
        const pageNumber = parseInt(req.query.start) || 0;
        const globalFilter = req.query.globalFilter || "";
        const sorting = req.query.sorting || "";
        const dataFilter = JSON.parse(req.query.data || "{}");
    
        const agent = req.query.agent || "";
        const company = req.query.company || "";
        const access = req.query.access || "";
    
        // Prepare match conditions
        const matchConditions = [];
    
        if (dataFilter.company) {
            matchConditions.push({ company: dataFilter.company });
        }
        if (dataFilter.agent) {
            matchConditions.push({ agent: dataFilter.agent });
        }
        if (dataFilter.date && dataFilter.date.length > 0) {
            const dateMatch = dataFilter.date[0] === dataFilter.date[1]
                ? { Date: dataFilter.date[0] }
                : { Date: { $gt: dataFilter.date[0], $lte: dataFilter.date[1] } };
            matchConditions.push(dateMatch);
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
                $lookup: {
                    from: "admins", // The "admins" collection
                    let: { companyField: "$company" }, // Pass local field from main collection
                    pipeline: [
                        {
                            $match: {
                                $expr: {
                                    $and: [
                                        { $eq: ["$company", "$$companyField"] }, // Match by company
                                        { $eq: ["$access", "SupperAgent"] } // Match only SuperAdmin
                                    ]
                                }
                            }
                        },
                        { $project: { share: 1 } } // Only project the share field
                    ],
                    as: "adminInfo" // Alias for the result of the subquery
                }
            },
            {
                $group: {
                    _id: { company: "$company"},
                    Stake: { $sum: "$Stake" },
                    tickets: { $sum: "$tickets" },
                    PayoutAmount: { $sum: "$PayoutAmount" },
                    UnclaimedAmount: { $sum: "$UnclaimedAmount" },
                    RevokedAmount: { $sum: "$RevokedAmount" },
                    card: { $sum: "$card" },
                    withdrawal: { $sum: "$withdrawal" },
                    GGR:{ $sum: "$GGR"},
                    NetBalance: { $sum: "$NetBalance"},
                    share: { 
                        $first: {
                            $arrayElemAt: ["$adminInfo.share", 0]
                        }
                    }
                }
            },
            { $sort: sortFilter },
            { $skip: pageNumber },
            { $limit: pagination }
        ];
        const aggregationPipeline2 = [
            { $match: matchConditions.length > 0 ? { $and: matchConditions } : {} },
            {
                $lookup: {
                    from: "admins", // The "admins" collection
                    let: { companyField: "$company" }, // Pass local field from main collection
                    pipeline: [
                        {
                            $match: {
                                $expr: {
                                    $and: [
                                        { $eq: ["$company", "$$companyField"] }, // Match by company
                                        { $eq: ["$access", "SupperAgent"] } // Match only SuperAdmin
                                    ]
                                }
                            }
                        },
                        { $project: { share: 1 } } // Only project the share field
                    ],
                    as: "adminInfo" // Alias for the result of the subquery
                }
            },
            {
                $group: {
                    _id: { company: "$company" }, // Group by company
                    Stake: { $sum: "$Stake" },
                    tickets: { $sum: "$tickets" },
                    PayoutAmount: { $sum: "$PayoutAmount" },
                    UnclaimedAmount: { $sum: "$UnclaimedAmount" },
                    RevokedAmount: { $sum: "$RevokedAmount" },
                    card: { $sum: "$card" },
                    withdrawal: { $sum: "$withdrawal" },
                    GGR: { $sum: "$GGR"},
                    NetBalance: { $sum: "$NetBalance"},
                    share: { 
                        $first: {
                            $arrayElemAt: ["$adminInfo.share", 0]
                        }
                    }
                }
            },
            
            { $sort: { NetBalance: -1 } }
        ];
        
    
        // Execute queries
        const [allcashierQuery,cashierQuery, countQuery, sumQuery] = await Promise.all([
            CashierreportModel.aggregate(aggregationPipeline2),
            CashierreportModel.aggregate(aggregationPipeline),
            CashierreportModel.countDocuments(matchConditions.length > 0 ? { $and: matchConditions } : {}),
            CashierreportModel.aggregate([
                { $match: matchConditions.length > 0 ? { $and: matchConditions } : {} },
                {
                    $group: {
                        _id: null,
                        sumNETResult: { $sum: "$NetBalance"},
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

 const getAllOnlineCompanyReport = async (req, res) => {
    try {
        const pagination = parseInt(req.query.size) || 10;
        const pageNumber = parseInt(req.query.start) || 0;
        const globalFilter = req.query.globalFilter || "";
        const sorting = req.query.sorting || "";
        const dataFilter = JSON.parse(req.query.data || "{}");
    
        const agent = req.query.agent || "";
        const company = req.query.company || "";
        const access = req.query.access || "";
        
    
        // Prepare match conditions
        const matchConditions = [];
    
        if (company !== "" && access !== "SupperAdmin") {
            matchConditions.push({ company: company });
        }else if(dataFilter.company){
            matchConditions.push({ company: dataFilter.company });
        }
        if (["Agent", "Manager", "AgentManager"].includes(access) && agent !== "") {
            matchConditions.push({ agent: agent });
        }else if(dataFilter.agent){
            matchConditions.push({ agent: dataFilter.agent });
        }


        if (dataFilter.date && dataFilter.date.length > 0) {
            const dateMatch = dataFilter.date[0] === dataFilter.date[1]
                ? { Date: dataFilter.date[0] }
                : { Date: { $gt: dataFilter.date[0], $lte: dataFilter.date[1] } };
            matchConditions.push(dateMatch);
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
            { 
                $match: matchConditions.length > 0 ? { $and: matchConditions } : {} 
            },
            {
                $lookup: {
                    from: "admins", // The "admins" collection
                    let: { companyField: "$company" }, // Pass local field from main collection
                    pipeline: [
                        {
                            $match: {
                                $expr: {
                                    $and: [
                                        { $eq: ["$company", "$$companyField"] }, // Match by company
                                        { $eq: ["$access", "SupperAgent"] } // Match only SuperAdmin
                                    ]
                                }
                            }
                        },
                        { $project: { share: 1 } } // Only project the share field
                    ],
                    as: "adminInfo" // Alias for the result of the subquery
                }
            },
            {
                $group: {
                    _id: { company: "$company" },
                    tickets: { $sum: "$tickets" },
                    Stake: { $sum: "$Stake" },
                    UnclaimedAmount: { $sum: "$UnclaimedAmount" },
                    card: { $sum: "$card" },
                    withdrawal: { $sum: "$withdrawal" },
                    GGR: { $sum: {$subtract: ["$Stake" ,"$UnclaimedAmount"]}},
                    // Extract the share from adminInfo if available, otherwise null
                    share: { 
                        $first: {
                            $arrayElemAt: ["$adminInfo.share", 0]
                        }
                    }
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
                $lookup: {
                    from: "admins", // The "admins" collection
                    let: { companyField: "$company" }, // Pass local field from main collection
                    pipeline: [
                        {
                            $match: {
                                $expr: {
                                    $and: [
                                        { $eq: ["$company", "$$companyField"] }, // Match by company
                                        { $eq: ["$access", "SupperAgent"] } // Match only SuperAdmin
                                    ]
                                }
                            }
                        },
                        { $project: { share: 1 } } // Only project the share field
                    ],
                    as: "adminInfo" // Alias for the result of the subquery
                }
            },
            {
                $group: {
                    _id: { company: "$company" },
                    tickets: { $sum: "$tickets" },
                    Stake: { $sum: "$Stake" },                    
                    UnclaimedAmount: { $sum: "$UnclaimedAmount" },
                    card: { $sum: "$card" },
                    withdrawal: { $sum: "$withdrawal" },
                    GGR: { $sum: {$subtract: ["$Stake" ,"$UnclaimedAmount"]}},
                    share: { 
                        $first: {
                            $arrayElemAt: ["$adminInfo.share", 0]
                        }
                    }
                }
            },
            { $sort: { NetBalance: -1 } }
        ];
        
    
    
        // Execute queries
        const [allcashierQuery,cashierQuery, countQuery, sumQuery] = await Promise.all([
            PlayerportModel.aggregate(aggregationPipeline2),
            PlayerportModel.aggregate(aggregationPipeline),
            PlayerportModel.countDocuments(matchConditions.length > 0 ? { $and: matchConditions } : {}),
            PlayerportModel.aggregate([
                { $match: matchConditions.length > 0 ? { $and: matchConditions } : {} },
                {
                    $group: {
                        _id: null,
                        sumNETResult: { $sum: {$subtract: ["$Stake" ,"$UnclaimedAmount"]}},
                        sumGrossStake: { $sum: "$Stake" },
                        sumTickets: { $sum: "$tickets" },
                        sumCard: { $sum: "$card" },
                        sumWithdrawal: { $sum: "$withdrawal" },
                        sumClaimedWinning: { $sum: "$UnclaimedAmount" }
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
            Card: sumQuery.length > 0 ? sumQuery[0].sumCard : 0,
            Withdrawal: sumQuery.length > 0 ? sumQuery[0].sumWithdrawal : 0,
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

 const getAllAgentReport = async (req, res) => {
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
                $lookup: {
                    from: "admins", // Ensure this is the correct collection name
                    localField: "agent", // Field from PlayerportModel
                    foreignField: "username", // Field in the "admins" collection
                    as: "agentInfo" // Output array with matched agent data
                }
            },
            {
                $unwind: {
                    path: "$agentInfo",
                    preserveNullAndEmptyArrays: true // Continue even if there's no match
                }
            },
            {
                $group: {
                    _id: { company: "$company", agent: "$agent"},
                    Stake: { $sum: "$Stake" },
                    tickets: { $sum: "$tickets" },
                    PayoutAmount: { $sum: "$PayoutAmount" },
                    UnclaimedAmount: { $sum: "$UnclaimedAmount" },
                    RevokedAmount: { $sum: "$RevokedAmount" },
                    card: { $sum: "$card" },
                    withdrawal: { $sum: "$withdrawal" },
                    GGR:  { $sum: "$GGR"},
                    NetBalance:  { $sum: "$NetBalance"},
                    share: { $first: "$agentInfo.share" } // Get the share value from agentInfo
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
                $lookup: {
                    from: "admins", // Ensure this is the correct collection name
                    localField: "agent", // Field from PlayerportModel
                    foreignField: "username", // Field in the "admins" collection
                    as: "agentInfo" // Output array with matched agent data
                }
            },
            {
                $unwind: {
                    path: "$agentInfo",
                    preserveNullAndEmptyArrays: true // Continue even if there's no match
                }
            },
            {
                $group: {
                    _id: { company: "$company", agent: "$agent"},
                    Stake: { $sum: "$Stake" },
                    tickets: { $sum: "$tickets" },
                    PayoutAmount: { $sum: "$PayoutAmount" },
                    UnclaimedAmount: { $sum: "$UnclaimedAmount" },
                    RevokedAmount: { $sum: "$RevokedAmount" },
                    card: { $sum: "$card" },
                    withdrawal: { $sum: "$withdrawal" },
                    GGR:  { $sum: "$GGR"},
                    NetBalance:  { $sum: "$NetBalance"},
                    share: { $first: "$agentInfo.share" } // Get the share value from agentInfo
                }
            },
            { $sort: { NetBalance: -1 }},
        ];
    
        // Execute queries
        const [allcashierQuery,cashierQuery, countQuery, sumQuery] = await Promise.all([
            CashierreportModel.aggregate(aggregationPipeline2),
            CashierreportModel.aggregate(aggregationPipeline),
            CashierreportModel.countDocuments(matchConditions.length > 0 ? { $and: matchConditions } : {}),
            CashierreportModel.aggregate([
                { $match: matchConditions.length > 0 ? { $and: matchConditions } : {} },
                {
                    $group: {
                        _id: null,
                        sumCard: { $sum: "$card" },
                        sumWithdrawal: { $sum: "$withdrawal" },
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
            Card: sumQuery.length > 0 ? sumQuery[0].sumCard : 0,
            Withdrawal: sumQuery.length > 0 ? sumQuery[0].sumWithdrawal : 0,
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
 const getAllPlayersReport = async (req, res) => {
    try {
        const pagination = parseInt(req.query.size) || 10;
        const pageNumber = parseInt(req.query.start) || 0;
        const globalFilter = req.query.globalFilter || "";
        const sorting = req.query.sorting || "";
        const dataFilter = JSON.parse(req.query.data || "{}");
    
        const agent = req.query.agent || "";
        const company = req.query.company || "";
        const access = req.query.access || "";

        //console.log(`req.query = ${JSON.stringify(req.query)}`)
    
        // Build match conditions
        const matchConditions = [];
        const matchAcount = {};
    
        if (company !== "" && access !== "SupperAdmin") {
            matchConditions.push({ company: { $regex: company, $options: "i" } });
            matchAcount["company"] = company;
        }

        if (agent !== "" && ["Agent","Manager"].includes(access)) {
            matchConditions.push({ agent: agent });
            matchAcount["agent"] =agent;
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
                    _id: { company: "$company", agent: "$agent"},
                    Stake: { $sum: "$Stake" },
                    card: { $sum: "$card" },
                    withdrawal: { $sum: "$withdrawal" },
                    tickets: { $sum: "$tickets" },
                    PayoutAmount: { $sum: "$PayoutAmount" },
                    UnclaimedAmount: { $sum: "$UnclaimedAmount" },
                    RevokedAmount: { $sum: "$RevokedAmount" },
                    GGR: { $sum: "$GGR" },
                    NetBalance: { $sum: "$GGR" }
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
                    _id: { company: "$company", agent: "$agent"},
                    Stake: { $sum: "$Stake" },
                    tickets: { $sum: "$tickets" },
                    PayoutAmount: { $sum: "$PayoutAmount" },
                    UnclaimedAmount: { $sum: "$UnclaimedAmount" },
                    RevokedAmount: { $sum: "$RevokedAmount" },
                    card: { $sum: "$card" },
                    withdrawal: { $sum: "$withdrawal" },
                    GGR: { $sum: "$GGR" },
                    NetBalance: { $sum: "$GGR" }
                }
            },
            { $sort: { NetBalance: -1 }},
        ];
        const aggregationPipeline3 = [
            { $match: {} },
            { $unwind: "$money" },
            { $match: { [`money.${agent}`]: { $exists: true } } },          
            {
              $group: {
                _id: matchAcount?matchAcount:null,  // Group by company and the selected agent
                totalMoney: { $sum: `$money.${agent}` }  // Sum the money for the selected agent
              }
            },
            { $sort: { totalMoney: -1 } }
          ];

          const aggregationPipeline4 = [
            { $match: matchConditions.length > 0 ? { $and: matchConditions } : {} },
            {
                $group: {
                    _id: { company: "$company", agent: "$agent"},
                    card: { $sum: "$card" },
                    withdrawal: { $sum: "$withdrawal" },
                }
            },
          ];
    
        // Execute queries
        const [cardWithdraw,allmoney,allcashierQuery,cashierQuery, countQuery, sumQuery] = await Promise.all([
            CashierreportModel.aggregate(aggregationPipeline4),
            playerModel.aggregate(aggregationPipeline3),
            PlayerportModel.aggregate(aggregationPipeline2),
            PlayerportModel.aggregate(aggregationPipeline),
            PlayerportModel.countDocuments(matchConditions.length > 0 ? { $and: matchConditions } : {}),
            PlayerportModel.aggregate([
                { $match: matchConditions.length > 0 ? { $and: matchConditions } : {} },
                {
                    $group: {
                        _id: null,
                        sumNETResult: { $sum: "$GGR" },
                        sumGrossStake: { $sum: "$Stake" },
                        sumTickets: { $sum: "$tickets" },
                        sumClaimedWinning: { $sum: "$UnclaimedAmount" },
                        sumCard: { $sum: "$card" },
                        sumWithdrawal: { $sum: "$withdrawal" },
                    }
                }
            ])
        ]);
    
        // Prepare response object
        const result = {
            allAcountsSum:allmoney,
            allCashiers:allcashierQuery,
            cashier: cashierQuery,
            NETResult: sumQuery.length > 0 ? sumQuery[0].sumNETResult : 0,
            Tickets: sumQuery.length > 0 ? sumQuery[0].sumTickets : 0,
            GrossStake: sumQuery.length > 0 ? sumQuery[0].sumGrossStake : 0,
            ClaimedWinning: sumQuery.length > 0 ? sumQuery[0].sumClaimedWinning : 0,
            card: cardWithdraw.length > 0 ? cardWithdraw[0].card : 0,
            withdraw: cardWithdraw.length > 0 ? cardWithdraw[0].withdrawal : 0,
            account: sumQuery.length > 0 ? sumQuery[0].totAcountal : 0,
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


// Function to check Bingo patterns
function checkPatterns(cartelaMatrix, primaryPattern, secondaryPattern, secondaryEnabled, drawnNumbers, maxDraws = drawnNumbers.length) {
  const patterns = {
    default : [[1,7,13,19,25],[5,9,13,17,21],[1,5,21,25],
               [1,6,11,16,21],[2,7,12,17,22],[3,8,13,18,23],[4,9,14,19,24],[5,10,15,20,25],
               [1,2,3,4,5],[6,7,8,9,10],[11,12,13,14,15],[16,17,18,19,20],[21,22,23,24,25]], 
    anyTwo: [[1,6,11,16,21,2,7,12,17,22],[1,6,11,16,21,3,8,13,18,23],[1,6,11,16,21,4,9,14,19,24],[1,6,11,16,21,5,10,15,20,25],[2,7,12,17,22,3,8,13,18,23],[2,7,12,17,22,4,9,14,19,24],[2,7,12,17,22,5,10,15,20,25],[3,8,13,18,23,4,9,14,19,24],[3,8,13,18,23,4,9,14,19,24],[3,8,13,18,23,5,10,15,20,25],[4,9,14,19,24,5,10,15,20,25],
             [1,2,3,4,5,6,7,8,9,10],[1,2,3,4,5,11,12,13,14,15],[1,2,3,4,5,16,17,18,19,20],[1,2,3,4,5,21,22,23,24,25],[11,12,13,14,15,6,7,8,9,10],[6,7,8,9,10,16,17,18,19,20],[6,7,8,9,10,21,22,23,24,25],[11,12,13,14,15,16,17,18,19,20],[11,12,13,14,15,21,22,23,24,25],[16,17,18,19,20,21,22,23,24,25],
             [1,7,13,19,25,5,9,13,17,21]],
    anyVertical: [[1, 6, 11, 16, 21], [2, 7, 12, 17, 22], [3, 8, 13, 18, 23], [4, 9, 14, 19, 24], [5, 10, 15, 20, 25]],
    any2Vertical: [
      [1, 6, 11, 16, 21, 2, 7, 12, 17, 22], [1, 6, 11, 16, 21, 3, 8, 13, 18, 23],
      [1, 6, 11, 16, 21, 4, 9, 14, 19, 24], [1, 6, 11, 16, 21, 5, 10, 15, 20, 25],
      [2, 7, 12, 17, 22, 3, 8, 13, 18, 23], [2, 7, 12, 17, 22, 4, 9, 14, 19, 24],
      [2, 7, 12, 17, 22, 5, 10, 15, 20, 25], [3, 8, 13, 18, 23, 4, 9, 14, 19, 24],
      [3, 8, 13, 18, 23, 5, 10, 15, 20, 25], [4, 9, 14, 19, 24, 5, 10, 15, 20, 25]
    ],
    anyHorizontal: [[1, 2, 3, 4, 5], [6, 7, 8, 9, 10], [11, 12, 13, 14, 15], [16, 17, 18, 19, 20], [21, 22, 23, 24, 25]],
    any2Horizontal: [
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], [1, 2, 3, 4, 5, 11, 12, 13, 14, 15], [1, 2, 3, 4, 5, 16, 17, 18, 19, 20],
      [1, 2, 3, 4, 5, 21, 22, 23, 24, 25], [6, 7, 8, 9, 10, 11, 12, 13, 14, 15], [6, 7, 8, 9, 10, 16, 17, 18, 19, 20],
      [6, 7, 8, 9, 10, 21, 22, 23, 24, 25], [11, 12, 13, 14, 15, 16, 17, 18, 19, 20], [11, 12, 13, 14, 15, 21, 22, 23, 24, 25],
      [16, 17, 18, 19, 20, 21, 22, 23, 24, 25]
    ],
    anyDiagonal: [[1, 7, 13, 19, 25], [5, 9, 13, 17, 21]],
    anyCorner: [[1, 2, 6, 7], [4, 5, 9, 10], [16, 17, 21, 22], [19, 20, 24, 25]],
    any2Corner: [
      [1, 2, 6, 7, 4, 5, 9, 10], [1, 2, 6, 7, 16, 17, 21, 22], [1, 2, 6, 7, 19, 20, 24, 25],
      [4, 5, 9, 10, 16, 17, 21, 22], [4, 5, 9, 10, 19, 20, 24, 25], [16, 17, 21, 22, 19, 20, 24, 25]
    ],
    any3Corner: [
      [1, 2, 6, 7, 4, 5, 9, 10, 16, 17, 21, 22], [1, 2, 6, 7, 4, 5, 9, 10, 19, 20, 24, 25],
      [1, 2, 6, 7, 16, 17, 21, 22, 19, 20, 24, 25], [4, 5, 9, 10, 16, 17, 21, 22, 19, 20, 24, 25]
    ],
    allCorner: [[1, 2, 6, 7, 4, 5, 9, 10, 16, 17, 21, 22, 19, 20, 24, 25]],
    all4Corner: [[1,5,21,25]]
  };

  const cardPositionMap = (matrix) => {
    const flat = matrix.flat();
    const map = {};
    flat.forEach((num, i) => {
      map[i + 1] = num;
    });
    return map;
  };

  const getPatternMatches = (matrix, patternList, drawnNumbers) => {
    const posMap = cardPositionMap(matrix);
    const matches = [];
    patternList.forEach((pattern, index) => {
      const requiredNumbers = pattern.filter(pos => pos !== 13); // Exclude FREE space
      const matchedNumbers = requiredNumbers.filter(pos => drawnNumbers.includes(posMap[pos]));
      if (matchedNumbers.length === requiredNumbers.length) {
        matches.push({ pattern, index });
      }
    });
    return matches;
  };

  const getMarkedMatrix = (matrix, drawnNumbers) => {
    const posMap = cardPositionMap(matrix);
    return matrix.map((row, rowIndex) =>
      row.map((num, colIndex) => {
        const pos = rowIndex * 5 + colIndex + 1;
        return pos === 13 || drawnNumbers.includes(num);
      })
    );
  };

  const getWinningMarkedMatrix = (matchedPatterns) => {
    const marked = Array(5).fill().map(() => Array(5).fill(false));
    matchedPatterns.forEach(({ patternName, index }) => {
      const basePatternName = patternName.split('_')[0];
      const patternList = patterns[basePatternName] || [];
      const pattern = patternList[index];
      if (pattern) {
        pattern.forEach(pos => {
          const row = Math.floor((pos - 1) / 5);
          const col = (pos - 1) % 5;
          marked[row][col] = true;
        });
      }
    });
    return marked;
  };

  let matchedPatterns = [];
  let winDrawNumber = 0;

  // Slice drawnNumbers up to maxDraws
  const numbersToCheck = drawnNumbers.slice(0, maxDraws);

  for (let i = 0; i < numbersToCheck.length; i++) {
    const currentDraw = numbersToCheck.slice(0, i + 1);
    const tryMatchPattern = (name) => {
      const matches = getPatternMatches(cartelaMatrix, patterns[name] || [], currentDraw);
      if (matches.length > 0) {
        matches.forEach(({ pattern, index }) => {
          const patternName = `${name}_${index}`;
          if (!matchedPatterns.some(m => m.patternName === patternName)) {
            matchedPatterns.push({ patternName, index });
          }
        });
        return matches;
      }
      return [];
    };

    // Always check the primary pattern
    tryMatchPattern(primaryPattern);

    // Check the secondary pattern only if secondaryEnabled is true and secondaryPattern is defined
    if (secondaryEnabled === true && secondaryPattern) {
      tryMatchPattern(secondaryPattern);
    }

    // Set winDrawNumber when the first pattern matches
    if (matchedPatterns.length > 0 && winDrawNumber === 0) {
      winDrawNumber = i + 1;
    }
  }

  const markedMatrix = getMarkedMatrix(cartelaMatrix, numbersToCheck);
  const winnersMarked = getWinningMarkedMatrix(matchedPatterns);

  return {
    matchedPatterns: matchedPatterns.map(m => m.patternName.split('_')[0]),
    markedMatrix,
    winners: {
      matchedPatterns: matchedPatterns.map(m => m.patternName.split('_')[0]),
      marked: winnersMarked
    },
    winDrawNumber,
  };
}
// Function to find winning cartellas (used in getBingoWinTicket)
const findWinningCartelle = (ticketData, drawnNumbers) => {
  const patterns = {
    default : [[1,7,13,19,25],[5,9,13,17,21],[1,5,21,25],
               [1,6,11,16,21],[2,7,12,17,22],[3,8,13,18,23],[4,9,14,19,24],[5,10,15,20,25],
               [1,2,3,4,5],[6,7,8,9,10],[11,12,13,14,15],[16,17,18,19,20],[21,22,23,24,25]], 
    anyTwo: [[1,6,11,16,21,2,7,12,17,22],[1,6,11,16,21,3,8,13,18,23],[1,6,11,16,21,4,9,14,19,24],[1,6,11,16,21,5,10,15,20,25],[2,7,12,17,22,3,8,13,18,23],[2,7,12,17,22,4,9,14,19,24],[2,7,12,17,22,5,10,15,20,25],[3,8,13,18,23,4,9,14,19,24],[3,8,13,18,23,4,9,14,19,24],[3,8,13,18,23,5,10,15,20,25],[4,9,14,19,24,5,10,15,20,25],
             [1,2,3,4,5,6,7,8,9,10],[1,2,3,4,5,11,12,13,14,15],[1,2,3,4,5,16,17,18,19,20],[1,2,3,4,5,21,22,23,24,25],[11,12,13,14,15,6,7,8,9,10],[6,7,8,9,10,16,17,18,19,20],[6,7,8,9,10,21,22,23,24,25],[11,12,13,14,15,16,17,18,19,20],[11,12,13,14,15,21,22,23,24,25],[16,17,18,19,20,21,22,23,24,25],
             [1,7,13,19,25,5,9,13,17,21]],
    anyVertical : [[1,6,11,16,21],[2,7,12,17,22],[3,8,13,18,23],[4,9,14,19,24],[5,10,15,20,25]],
    any2Vertical: [[1,6,11,16,21,2,7,12,17,22],[1,6,11,16,21,3,8,13,18,23],[1,6,11,16,21,4,9,14,19,24],[1,6,11,16,21,5,10,15,20,25],[2,7,12,17,22,3,8,13,18,23],[2,7,12,17,22,4,9,14,19,24],[2,7,12,17,22,5,10,15,20,25],[3,8,13,18,23,4,9,14,19,24],[3,8,13,18,23,4,9,14,19,24],[3,8,13,18,23,5,10,15,20,25],[4,9,14,19,24,5,10,15,20,25]],
    anyHorizontal: [[1,2,3,4,5],[6,7,8,9,10],[11,12,13,14,15],[16,17,18,19,20],[21,22,23,24,25]],
    any2Horizontal: [[1,2,3,4,5,6,7,8,9,10],[1,2,3,4,5,11,12,13,14,15],[1,2,3,4,5,16,17,18,19,20],[1,2,3,4,5,21,22,23,24,25],[11,12,13,14,15,6,7,8,9,10],[6,7,8,9,10,16,17,18,19,20],[6,7,8,9,10,21,22,23,24,25],[11,12,13,14,15,16,17,18,19,20],[11,12,13,14,15,21,22,23,24,25],[16,17,18,19,20,21,22,23,24,25]],
    anyDiagonal: [[1,7,13,19,25],[5,9,13,17,21]],
    anyCorner: [[1,2,6,7],[4,5,9,10],[16,17,21,22],[19,20,24,25]],
    any2Corner: [[1,2,6,7,4,5,9,10],[1,2,6,7,16,17,21,22],[1,2,6,7,19,20,24,25],[4,5,9,10,16,17,21,22],[4,5,9,10,19,20,24,25],[16,17,21,22,19,20,24,25]],
    any3Corner: [[1,2,6,7,4,5,9,10,16,17,21,22],[1,2,6,7,4,5,9,10,19,20,24,25],[1,2,6,7,16,17,21,22,19,20,24,25],[4,5,9,10,16,17,21,22,19,20,24,25]],
    allCorner: [[1,2,6,7,4,5,9,10,16,17,21,22,19,20,24,25]],
    all4Corner: [[1,5,21,25]]
  };

  const cardPositionMap = (matrix) => {
    const flat = matrix.flat();
    const map = {};
    flat.forEach((num, i) => {
      map[i + 1] = num;
    });
    return map;
  };

  const getPatternMatches = (matrix, patternList, drawnNumbers) => {
    const posMap = cardPositionMap(matrix);
    return patternList.filter(pattern =>
      pattern.every(pos => pos === 13 || drawnNumbers.includes(posMap[pos]))
    );
  };

  const winningCartelle = [];

  for (const entry of ticketData) {
    if (entry.type !== "Placed" || !entry.Cartela || !Array.isArray(entry.Cartela)) continue;

    const cartelaMatrix = entry.Cartela;
    let matchedPatterns = [];

    for (const patternName in patterns) {
      const matches = getPatternMatches(cartelaMatrix, patterns[patternName], drawnNumbers);
      if (matches.length) {
        matchedPatterns.push(patternName);
      }
    }

    if (matchedPatterns.length > 0) {
      winningCartelle.push({
        cartella: cartelaMatrix,
        matchedPatterns,
      });
    }
  }

  return winningCartelle;
};

// Add a new cartella to the shop's Bingo settings
const addCartella = async (req, res) => {
  const { agent = "", shop = "", cartellaData = "", cartellaID = "" } = req.body;

  if (!agent || !shop || !cartellaData || !cartellaID) {
    return res.status(400).send({ error: "agent, shop, cartellaData, and cartellaID are required" });
  }

  try {
    const cartellaArray = cartellaData;

    // Validate cartellaData: must be a 5x5 2D array (Bingo grid)
    if (
      !Array.isArray(cartellaArray) ||
      cartellaArray.length !== 5 ||
      !cartellaArray.every(row => Array.isArray(row) && row.length === 5)
    ) {
      return res.status(400).send({ error: "Invalid Cartella format. It must be a 5x5 2D array." });
    }

    // Validate cartellaID: should be a string or number
    if (typeof cartellaID !== "string" && typeof cartellaID !== "number") {
      return res.status(400).send({ error: "cartellaID must be a string or number." });
    }

    // Validate cartella numbers: should be integers between 1 and 75
    const flatCartella = cartellaArray.flat();
    if (!flatCartella.every(num => Number.isInteger(num) && num >= 1 && num <= 75)) {
      return res.status(400).send({ error: "Cartella numbers must be integers between 1 and 75." });
    }

    const shopDoc = await ShopModel.findOne({ agent, shopName: shop });
    if (!shopDoc) {
      return res.status(404).send({ error: "Shop not found" });
    }

    // Initialize BingoSetting as a Map if it isn't already
    if (!(shopDoc.BingoSetting instanceof Map)) {
      shopDoc.BingoSetting = new Map(Object.entries(shopDoc.BingoSetting || {}));
    }

    // Initialize cartella as a Map if it isn't already
    let cartellaMap = shopDoc.BingoSetting.get("cartella") || new Map();
    if (!(cartellaMap instanceof Map)) {
      cartellaMap = new Map(Object.entries(cartellaMap));
    }

    // Add or update the cartella
    cartellaMap.set(String(cartellaID), cartellaArray);
    shopDoc.BingoSetting.set("cartella", cartellaMap);

    await shopDoc.save();

    // Convert Maps to plain objects for response
    const plainCartella = Object.fromEntries(cartellaMap);
    const plainSetting = Object.fromEntries(
      [...shopDoc.BingoSetting.entries()].map(([key, value]) => [
        key,
        value instanceof Map ? Object.fromEntries(value) : value,
      ])
    );

    return res.status(201).send({
      success: "Cartella updated successfully",
      setting: plainSetting,
      Cartella: plainCartella,
    });
  } catch (error) {
    console.error("Error updating Cartella:", error);
    return res.status(500).send({ error: "Internal server error" });
  }
};

const pattern = {
  "default" : [[1,7,13,19,25],[5,9,13,17,21],[1,5,21,25],
               [1,6,11,16,21],[2,7,12,17,22],[3,8,13,18,23],[4,9,14,19,24],[5,10,15,20,25],
               [1,2,3,4,5],[6,7,8,9,10],[11,12,13,14,15],[16,17,18,19,20],[21,22,23,24,25]], 
  "anyTwo": [[1,6,11,16,21,2,7,12,17,22],[1,6,11,16,21,3,8,13,18,23],[1,6,11,16,21,4,9,14,19,24],[1,6,11,16,21,5,10,15,20,25],[2,7,12,17,22,3,8,13,18,23],[2,7,12,17,22,4,9,14,19,24],[2,7,12,17,22,5,10,15,20,25],[3,8,13,18,23,4,9,14,19,24],[3,8,13,18,23,4,9,14,19,24],[3,8,13,18,23,5,10,15,20,25],[4,9,14,19,24,5,10,15,20,25],
             [1,2,3,4,5,6,7,8,9,10],[1,2,3,4,5,11,12,13,14,15],[1,2,3,4,5,16,17,18,19,20],[1,2,3,4,5,21,22,23,24,25],[11,12,13,14,15,6,7,8,9,10],[6,7,8,9,10,16,17,18,19,20],[6,7,8,9,10,21,22,23,24,25],[11,12,13,14,15,16,17,18,19,20],[11,12,13,14,15,21,22,23,24,25],[16,17,18,19,20,21,22,23,24,25],
             [1,7,13,19,25,5,9,13,17,21]
            ],
  "anyVertical": [[1,6,11,16,21],[2,7,12,17,22],[3,8,13,18,23],[4,9,14,19,24],[5,10,15,20,25]],
  "any2Vertical": [[1,6,11,16,21,2,7,12,17,22],[1,6,11,16,21,3,8,13,18,23],[1,6,11,16,21,4,9,14,19,24],[1,6,11,16,21,5,10,15,20,25],[2,7,12,17,22,3,8,13,18,23],[2,7,12,17,22,4,9,14,19,24],[2,7,12,17,22,5,10,15,20,25],[3,8,13,18,23,4,9,14,19,24],[3,8,13,18,23,4,9,14,19,24],[3,8,13,18,23,5,10,15,20,25],[4,9,14,19,24,5,10,15,20,25]],
  "anyHorizontal": [[1,2,3,4,5],[6,7,8,9,10],[11,12,13,14,15],[16,17,18,19,20],[21,22,23,24,25]],
  "any2Horizontal": [[1,2,3,4,5,6,7,8,9,10],[1,2,3,4,5,11,12,13,14,15],[1,2,3,4,5,16,17,18,19,20],[1,2,3,4,5,21,22,23,24,25],[11,12,13,14,15,6,7,8,9,10],[6,7,8,9,10,16,17,18,19,20],[6,7,8,9,10,21,22,23,24,25],[11,12,13,14,15,16,17,18,19,20],[11,12,13,14,15,21,22,23,24,25],[16,17,18,19,20,21,22,23,24,25]],
  "anyDiagonal": [[1,7,13,19,25],[5,9,13,17,21]],
  "anyCorner": [[1,2,6,7],[4,5,9,10],[16,17,21,22],[19,20,24,25]],
  "any2Corner": [[1,2,6,7,4,5,9,10],[1,2,6,7,16,17,21,22],[1,2,6,7,19,20,24,25],[4,5,9,10,16,17,21,22],[4,5,9,10,19,20,24,25],[16,17,21,22,19,20,24,25]],
  "any3Corner": [[1,2,6,7,4,5,9,10,16,17,21,22],[1,2,6,7,4,5,9,10,19,20,24,25],[1,2,6,7,16,17,21,22,19,20,24,25],[4,5,9,10,16,17,21,22,19,20,24,25]],
  "allCorner": [[1,2,6,7,4,5,9,10,16,17,21,22,19,20,24,25]],
  "all4Corner": [[1,5,21,25]]
};

const playBingo = async (req, res) => {
  // Validate request body
  const { agent = "", shop = "", stake = 0, players = 0 } = req.body;

  if (!agent || !shop || stake <= 0 || players < 0) {
    return res.status(400).send({ error: "agent, shop, stake (positive), and players (non-negative) are required" });
  }

  let session;
  try {
    // Start a MongoDB transaction
    session = await mongoose.startSession();
    session.startTransaction();

    // Fetch shop document
    const shopDoc = await ShopModel.findOne({ agent, shopName: shop }).session(session);
    if (!shopDoc || !(shopDoc.BingoSetting instanceof Map)) {
      throw new Error("Shop not found or invalid BingoSetting");
    }

    const bingoSetting = shopDoc.BingoSetting;
    console.log("Bingo settings:", {
      primaryPattern: bingoSetting.get("primaryPattern"),
      secondaryPattern: bingoSetting.get("secondaryPattern"),
      secondaryEnabled: bingoSetting.get("secondaryEnabled"),
      drawlength: bingoSetting.get("drawlength")
    });

    // Get dynamic draw limit from bingoSetting
    const maxDraws = bingoSetting.get("drawlength") || 30; // Fallback to 20 if drawlength is not set

    // Initialize result and date
    let result = bingoSetting.get("Result") || [];
    const today = getDate();
    let draw = 100;
    let date = today;
    let generatedResult = [];

    // Determine if a new draw needs to be generated
    const shouldGenerate = !Array.isArray(result) || result.length === 0 || !Array.isArray(result[3]) || result[3].length === 0;

    if (shouldGenerate) {
      if (Array.isArray(result) && result.length >= 5 && result[4] === today) {
        draw = result[0];
        date = result[4];
      } else {
        // Increment draw for a new game
        draw = 100;
      }

      // Fetch ticket data
      const ticket = await TicketModel.findOne({
        agent,
        shopName: shop,
        gameID: draw,
        Date: date,
        game: { $in: ["Bingo", "Bingo2"] },
      }).session(session).lean();

      if (!ticket || !Array.isArray(ticket.data)) {
        throw new Error("No ticket found or invalid ticket data");
      }

      console.log("Ticket data:", JSON.stringify(ticket.data, null, 2));

      // Step 1: Calculate frequency of each number (1–75) across all cartelas
      const frequency = Array(75).fill(0);
      for (const entry of ticket.data) {
        const cartela = entry.Cartela;
        if (!Array.isArray(cartela) || cartela.length !== 5) {
          console.log("Invalid cartela skipped:", cartela);
          continue;
        }
        for (const row of cartela) {
          for (const num of row) {
            if (num === "FREE" || typeof num !== "number") continue;
            if (num >= 1 && num <= 75) {
              frequency[num - 1]++;
            }
          }
        }
      }
      console.log("Number frequencies:", frequency);

      // Step 2: Create a weighted list for random selection
      const numbers = Array.from({ length: 75 }, (_, i) => i + 1);
      const weights = frequency.map(freq => freq + 1); // Add 1 to avoid zero weights

      // Step 3: Randomly select a cartela to win
      const validCartelas = ticket.data.filter(entry => Array.isArray(entry.Cartela) && entry.Cartela.length === 5);
      if (validCartelas.length === 0) {
        throw new Error("No valid cartelas found in ticket");
      }
      const selectedCartelaEntry = validCartelas[Math.floor(Math.random() * validCartelas.length)];
      const selectedCartela = selectedCartelaEntry.Cartela;
      const selectedCartelaId = selectedCartelaEntry.length ? selectedCartelaEntry.length.join(",") : "unknown";
      console.log(`Selected cartela ${selectedCartelaId} to win:`, selectedCartela);

      // Step 4: Select pattern type based on constant probabilities, prioritizing higher probability
      const patternTypes = [];
      const PRIMARY_PATTERN_PROBABILITY = 0.7; // 70% for primaryPattern
      const SECONDARY_PATTERN_PROBABILITY = 0.3; // 30% for secondaryPattern
      let primaryProb = PRIMARY_PATTERN_PROBABILITY;
      let secondaryProb = SECONDARY_PATTERN_PROBABILITY;

      const primaryPattern = bingoSetting.get("primaryPattern");
      const secondaryPattern = bingoSetting.get("secondaryPattern");
      const secondaryEnabled = bingoSetting.get("secondaryEnabled");

      // Add primary pattern if it exists in the pattern object
      if (primaryPattern && pattern[primaryPattern]) {
        patternTypes.push({
          type: primaryPattern,
          patterns: pattern[primaryPattern].map(p => [p, primaryPattern]),
          probability: primaryProb
        });
      }

      // Add secondary pattern if enabled and exists in the pattern object
      if (secondaryEnabled && secondaryPattern && pattern[secondaryPattern]) {
        patternTypes.push({
          type: secondaryPattern,
          patterns: pattern[secondaryPattern].map(p => [p, secondaryPattern]),
          probability: secondaryProb
        });
      }

      // Validate and normalize probabilities
      if (patternTypes.length === 0) {
        throw new Error("No valid pattern types available based on Bingo settings");
      }

      // Normalize probabilities to sum to 1
      const totalProb = patternTypes.reduce((sum, pt) => sum + pt.probability, 0);
      if (totalProb <= 0) {
        throw new Error("Total pattern probability must be greater than 0");
      }
      for (let i = 0; i < patternTypes.length; i++) {
        patternTypes[i].probability = patternTypes[i].probability / totalProb;
      }

      // Sort pattern types by probability (highest to lowest)
      patternTypes.sort((a, b) => b.probability - a.probability);
      console.log("Sorted pattern types by constant probabilities:", patternTypes.map(pt => ({
        type: pt.type,
        probability: pt.probability
      })));

      // Select pattern type based on probability
      const randType = Math.random();
      let cumulativeProb = 0;
      let selectedPatternType = null;
      let selectedPatterns = [];

      for (const patternType of patternTypes) {
        cumulativeProb += patternType.probability;
        if (randType <= cumulativeProb) {
          selectedPatternType = patternType.type;
          selectedPatterns = patternType.patterns;
          break;
        }
      }

      // Fallback: If no pattern type is selected, use the first one
      if (!selectedPatternType || selectedPatterns.length === 0) {
        selectedPatternType = patternTypes[0].type;
        selectedPatterns = patternTypes[0].patterns;
      }

      console.log(`Selected pattern type: ${selectedPatternType} (probability: ${patternTypes.find(pt => pt.type === selectedPatternType).probability})`);

      // Step 5: Randomly select a specific pattern within the chosen type
      const selectedPatternEntry = selectedPatterns[Math.floor(Math.random() * selectedPatterns.length)];
      const selectedPattern = selectedPatternEntry[0];
      const selectedPatternName = selectedPatternEntry[1];
      console.log(`Selected specific pattern: ${selectedPatternName} (positions: ${selectedPattern})`);

      // Step 6: Get the numbers needed for the selected pattern
      const flatCartela = selectedCartela.flat();
      const forcedNumbers = selectedPattern
        .map(pos => flatCartela[pos - 1])
        .filter(num => num !== "FREE" && typeof num === "number");
      const winDraw = forcedNumbers.length;
      console.log(`Forced numbers to win by draw ${winDraw}:`, forcedNumbers);

      if (forcedNumbers.length === 0 || forcedNumbers.length > maxDraws) {
        throw new Error(`Invalid number of forced numbers for the selected pattern. Got ${forcedNumbers.length}, max allowed: ${maxDraws}`);
      }

      // Step 7: Distribute forced numbers randomly within draws 1–maxDraws
      const drawnNumbers = Array(maxDraws).fill(null); // Placeholder for first maxDraws draws
      const forcedPositions = [];
      while (forcedPositions.length < forcedNumbers.length) {
        const pos = Math.floor(Math.random() * maxDraws);
        if (!forcedPositions.includes(pos)) {
          forcedPositions.push(pos);
        }
      }
      forcedPositions.sort((a, b) => a - b); // Sort for clarity in logging
      for (let i = 0; i < forcedNumbers.length; i++) {
        drawnNumbers[forcedPositions[i]] = forcedNumbers[i];
      }

      // Verify forced numbers are placed correctly
      const placedForcedNumbers = drawnNumbers.filter(num => forcedNumbers.includes(num));
      if (placedForcedNumbers.length !== forcedNumbers.length) {
        throw new Error(`Forced numbers not placed correctly. Expected ${forcedNumbers}, but found ${placedForcedNumbers}`);
      }
      console.log("Forced numbers after placement:", placedForcedNumbers);

      // Step 8: Prepare remaining numbers and weights
      let remainingNumbers = numbers.filter(num => !forcedNumbers.includes(num));
      let remainingWeights = weights.filter((_, idx) => !forcedNumbers.includes(numbers[idx]));

      // Step 9: Fill the remaining spots in draws 1–maxDraws to minimize other winners
      const frequencyInOtherCartelas = Array(75).fill(0);
      for (const entry of ticket.data) {
        if (entry === selectedCartelaEntry) continue; // Skip the selected cartela
        const cartela = entry.Cartela;
        if (!Array.isArray(cartela) || cartela.length !== 5) continue;
        for (const row of cartela) {
          for (const num of row) {
            if (num === "FREE" || typeof num !== "number") continue;
            if (num >= 1 && num <= 75) {
              frequencyInOtherCartelas[num - 1]++;
            }
          }
        }
      }

      // Count remaining spots to fill in draws 1–maxDraws
      const remainingSpots = drawnNumbers.filter(num => num === null).length;
      const highFreqSpots = Math.floor(remainingSpots / 2); // Fill half with high-frequency numbers
      const lowFreqSpots = remainingSpots - highFreqSpots;  // Fill the rest with low-frequency numbers

      // Phase 1: Fill high-frequency spots (using frequency from Step 1)
      let highFreqOptions = remainingNumbers
        .map((num, idx) => ({
          num,
          weight: frequency[num - 1] + 1 // Higher frequency → higher weight
        }));

      for (let i = 0, filled = 0; i < maxDraws && filled < highFreqSpots; i++) {
        if (drawnNumbers[i] !== null) continue; // Skip forced numbers
        if (highFreqOptions.length === 0) break;

        // Weighted random selection (favor high-frequency numbers)
        const totalWeight = highFreqOptions.reduce((sum, option) => sum + option.weight, 0);
        const rand = Math.random() * totalWeight;
        let cumulativeWeight = 0;

        for (let j = 0; j < highFreqOptions.length; j++) {
          cumulativeWeight += highFreqOptions[j].weight;
          if (rand <= cumulativeWeight) {
            drawnNumbers[i] = highFreqOptions[j].num;
            highFreqOptions.splice(j, 1); // Remove the selected number
            filled++;
            break;
          }
        }
      }

      // Update remaining numbers after high-frequency phase
      remainingNumbers = numbers.filter(num => !drawnNumbers.includes(num));
      remainingWeights = weights.filter((_, idx) => !drawnNumbers.includes(numbers[idx]));

      // Phase 2: Fill low-frequency spots (using inverted frequency to minimize other winners)
      let lowFreqOptions = remainingNumbers
        .map((num, idx) => ({
          num,
          weight: 1 / (frequencyInOtherCartelas[num - 1] + 1) // Lower frequency → higher weight
        }));

      for (let i = 0; i < maxDraws; i++) {
        if (drawnNumbers[i] !== null) continue; // Skip forced and high-frequency numbers
        if (lowFreqOptions.length === 0) break;

        // Weighted random selection (favor low-frequency numbers)
        const totalWeight = lowFreqOptions.reduce((sum, option) => sum + option.weight, 0);
        const rand = Math.random() * totalWeight;
        let cumulativeWeight = 0;

        for (let j = 0; j < lowFreqOptions.length; j++) {
          cumulativeWeight += lowFreqOptions[j].weight;
          if (rand <= cumulativeWeight) {
            drawnNumbers[i] = lowFreqOptions[j].num;
            lowFreqOptions.splice(j, 1); // Remove the selected number
            break;
          }
        }
      }

      // Verify forced numbers are still present after filling
      const finalForcedNumbers = drawnNumbers.filter(num => forcedNumbers.includes(num));
      if (finalForcedNumbers.length !== forcedNumbers.length) {
        throw new Error(`Forced numbers missing after filling draws 1–${maxDraws}. Expected ${forcedNumbers}, but found ${finalForcedNumbers}`);
      }

      // Update remaining numbers and weights after filling draws 1–maxDraws
      remainingNumbers = numbers.filter(num => !drawnNumbers.includes(num));
      remainingWeights = weights.filter((_, idx) => !drawnNumbers.includes(numbers[idx]));

      console.log(`First ${maxDraws} draws:`, drawnNumbers);

      // Step 10: Fill remaining draws up to 75 with weighted random selection
      while (remainingNumbers.length > 0) {
        const totalWeight = remainingWeights.reduce((sum, weight) => sum + weight, 0);
        const rand = Math.random() * totalWeight;
        let cumulativeWeight = 0;

        for (let i = 0; i < remainingNumbers.length; i++) {
          cumulativeWeight += remainingWeights[i];
          if (rand <= cumulativeWeight) {
            const selectedNumber = remainingNumbers[i];
            drawnNumbers.push(selectedNumber);
            remainingNumbers.splice(i, 1);
            remainingWeights.splice(i, 1);
            break;
          }
        }
      }

      generatedResult = drawnNumbers;
      result = [draw, stake, players, generatedResult, date];
    } else {
      draw = result[0];
      date = result[4];
      generatedResult = result[3];
      result = [draw, stake, players, generatedResult, date];
    }

    console.log("Final result:", result);

    // Save the updated result
    shopDoc.BingoSetting.set("Result", result);
    await shopDoc.save({ session });

    // Commit the transaction
    await session.commitTransaction();

    return res.status(200).send({
      message: "Result updated successfully",
      result,
      draw: result[0],
    });
  } catch (error) {
    console.error("Error updating Result:", error.message, error.stack);
    try {
      if (session && session.transaction.isActive) {
        await session.abortTransaction();
      }
    } catch (abortError) {
      console.error("Error aborting transaction:", abortError.message);
    }
    return res.status(500).send({ error: "Internal server error" });
  } finally {
    if (session) {
      try {
        await session.endSession();
      } catch (sessionError) {
        console.error("Error ending session:", sessionError.message);
      }
    }
  }
};

// Save Bingo settings for a shop
const saveBingoSetting = async (req, res) => {
  const { agent = "", shop = "", setting = "" } = req.body;

  if (!agent || !shop || !setting) {
    return res.status(400).send({ error: "agent, shop, and setting parameters are required" });
  }

  try {
    const shopDoc = await ShopModel.findOne({ agent, shopName: shop });
    if (!shopDoc) {
      return res.status(404).send({ error: "Shop not found" });
    }

    let parsedSetting;
    try {
      parsedSetting = typeof setting === "string" ? JSON.parse(setting) : setting;
    } catch (parseErr) {
      return res.status(400).send({ error: "Invalid setting format" });
    }

    if (!parsedSetting || typeof parsedSetting !== "object") {
      return res.status(400).send({ error: "Setting must be a valid object" });
    }

    let settingMap = shopDoc.BingoSetting instanceof Map
      ? shopDoc.BingoSetting
      : new Map(Object.entries(shopDoc.BingoSetting || {}));

    for (const [key, value] of Object.entries(parsedSetting)) {
      if (key === "cartella" && value && typeof value === "object" && !(value instanceof Map)) {
        settingMap.set("cartella", new Map(Object.entries(value)));
      } else {
        settingMap.set(key, value);
      }
    }

    shopDoc.BingoSetting = settingMap;
    await shopDoc.save();

    const plainSetting = Object.fromEntries(
      [...settingMap.entries()].map(([key, val]) => [
        key,
        val instanceof Map ? Object.fromEntries(val) : val,
      ])
    );

    return res.status(201).send({
      message: "Setting updated successfully",
      setting: plainSetting,
      Cartella: plainSetting.cartella || {},
    });
  } catch (error) {
    console.error("Error updating Setting:", error);
    return res.status(500).send({ error: "Internal server error" });
  }
};

// Retrieve Bingo settings for a shop
const getBingoSetting = async (req, res) => {
  const { agent = "", shop = "" } = req.query;

  if (!agent || !shop) {
    return res.status(400).send({ error: "agent and shop parameters are required" });
  }

  try {
    const shopDoc = await ShopModel.findOne({ agent, shopName: shop });
    if (!shopDoc) {
      return res.status(404).send({ error: "Shop not found" });
    }

    let bingoSettingMap = shopDoc.BingoSetting instanceof Map
      ? shopDoc.BingoSetting
      : new Map(Object.entries(shopDoc.BingoSetting || {}));

    let cartellaMap = bingoSettingMap.get("cartella");
    let plainCartella = cartellaMap instanceof Map
      ? Object.fromEntries(cartellaMap)
      : cartellaMap && typeof cartellaMap === "object"
        ? cartellaMap
        : {};

    const plainSetting = Object.fromEntries(
      [...bingoSettingMap.entries()].map(([key, value]) => [
        key,
        value instanceof Map ? Object.fromEntries(value) : value,
      ])
    );

    return res.status(200).send({
      message: "Setting retrieved successfully",
      setting: plainSetting,
      Cartella: plainCartella,
    });
  } catch (error) {
    console.error("Error retrieving setting:", error);
    return res.status(500).send({ error: "Internal server error" });
  }
};

// Retrieve cartellas for a shop
const getBingoCartella = async (req, res) => {
  const { agent = "", shop = "" } = req.query;

  if (!agent || !shop) {
    return res.status(400).send({ error: "agent and shop parameters are required" });
  }

  try {
    const shopDoc = await ShopModel.findOne({ agent, shopName: shop });
    if (!shopDoc) {
      return res.status(404).send({ error: "Shop not found" });
    }

    let bingoSettingMap = shopDoc.BingoSetting instanceof Map
      ? shopDoc.BingoSetting
      : new Map(Object.entries(shopDoc.BingoSetting || {}));

    let cartellaMap = bingoSettingMap.get("cartella");
    let plainCartella = cartellaMap instanceof Map
      ? Object.fromEntries(cartellaMap)
      : cartellaMap && typeof cartellaMap === "object"
        ? cartellaMap
        : {};

    return res.status(200).send({
      message: "Cartella retrieved successfully",
      Cartella: plainCartella,
    });
  } catch (error) {
    console.error("Error retrieving Cartella:", error);
    return res.status(500).send({ error: "Internal server error" });
  }
};

// Retrieve winning tickets for a Bingo game
const getBingoWinTicket = async (req, res) => {
  try {
    const { ticketId, agent, shop, drawNumber } = req.query;

    if (!ticketId || !drawNumber || !agent || !shop) {
      return res.status(400).send({ error: "ticketId, agent, shop, and drawNumber are required" });
    }

    const parsedDrawNumber = parseInt(drawNumber);
    if (isNaN(parsedDrawNumber) || parsedDrawNumber <= 0) {
      return res.status(400).send({ error: "drawNumber must be a positive integer" });
    }

    const user = await TicketModel.findOne({ _id: ticketId });
    if (!user) {
      return res.status(404).send({ error: "Ticket not found" });
    }

    const shopDoc = await ShopModel.findOne({ agent, shopName: shop });
    if (!shopDoc) {
      return res.status(404).send({ error: "Shop not found" });
    }

    const result = shopDoc.BingoSetting?.Result;
    if (!Array.isArray(result) || !Array.isArray(result[3])) {
      return res.status(400).send({ error: "No valid draw result found in shop settings" });
    }

    const firstN = result[3].slice(0, parsedDrawNumber);
    const winCartelle = findWinningCartelle(user.data, firstN);

    let win = [];
    if (user.Win && user.Win.length > 0) {
      win = user.Win.map(val => ({
        KenoDraw: val.KenoDraw,
        stake: val.stake,
        odd: val.odd,
        Numbers: val.Numbers.toString(),
        Events: user.game,
        WinJackpotNumber: val.WinJackpotNumber,
        Win: val.Win.toString(),
        BetWin: val.BetWin,
        Unclaimed: val.BetWin,
      }));
    } else {
      win = user.data.map(val => ({
        KenoDraw: user.gameID,
        stake: val.stake,
        odd: val.odd,
        Numbers: val.length.toString(),
        Events: user.game,
        BetWin: winCartelle.length > 0 ? 50 : 0,
        Unclaimed: winCartelle.length > 0 ? 50 : 0,
      }));
    }

    return res.status(200).send({
      winningCartelle: winCartelle,
      tickets: win,
    });
  } catch (error) {
    console.error("Error in getBingoWinTicket:", error);
    return res.status(500).send({ error: "Internal server error" });
  }
};

// Stop a Bingo game and reset the result
const stopBingo = async (req, res) => {
  const { agent = "", shop = "" } = req.body;

  if (!agent || !shop) {
    return res.status(400).send({ error: "agent and shop parameters are required" });
  }

  try {
    const shopDoc = await ShopModel.findOne({ agent, shopName: shop }).lean();
    if (!shopDoc) {
      return res.status(404).send({ error: "Shop not found" });
    }

    const bingoSetting = shopDoc.BingoSetting || {};
    const currentResult = bingoSetting.Result || [];

    let currentDraw = 100;
    if (Array.isArray(currentResult) && currentResult.length >= 5) {
      const previousDraw = currentResult[0] ?? 100;
      currentDraw = Array.isArray(currentResult[3]) && currentResult[3].length > 0 ? previousDraw + 1 : previousDraw;
    }

    const updatedResult = [
      currentDraw,
      0,
      0,
      [],
      currentResult[4] || getDate(),
    ];

    await ShopModel.updateOne(
      { agent, shopName: shop },
      { $set: { "BingoSetting.Result": updatedResult } }
    );

    return res.status(200).send({
      message: "Bingo stopped and Result reset",
      result: updatedResult,
      draw: currentDraw,
    });
  } catch (error) {
    console.error("Error resetting Result:", error);
    return res.status(500).send({ error: "Internal server error" });
  }
};

// Check a Bingo ticket for wins
const checkBingo = async (req, res) => {
  // Initialize session early to ensure cleanup
  let session = null;
  try {
    // Start MongoDB session
    session = await mongoose.startSession();
    session.startTransaction();

    // Extract and validate request body
    const { agent = "", shop = "", cashier = "", ID = "", gameID = "", date = "", drawNumber = 0 } = req.body;
    if (!agent || !shop || !ID || !gameID || !date || !drawNumber || !cashier) {
      throw new Error("agent, shop, cashier, ID, gameID, date, and drawNumber are required");
    }

    // Fetch shop document
    const shopDoc = await ShopModel.findOne({ agent, shopName: shop }).session(session);
    if (!shopDoc || !(shopDoc.BingoSetting instanceof Map)) {
      throw new Error("Shop not found or invalid BingoSetting");
    }

    // Validate result list
    const resultList = shopDoc.BingoSetting.get("Result");
    if (!Array.isArray(resultList) || !Array.isArray(resultList[3])) {
      throw new Error("Result not found or invalid in BingoSetting");
    }

    // Fetch ticket
    const ticket = await TicketModel.findOne({
      agent,
      shopName: shop,
      gameID: gameID,
      Date: date,
      game: { $in: ["Bingo", "Bingo2"] },
    }).session(session).lean();
    if (!ticket || !Array.isArray(ticket.data)) {
      throw new Error("Cartella not found or invalid data");
    }

    // Find matching cartella
    const cartellaIDStr = ID.toString();
    const matchedCartellaEntry = ticket.data.find(entry =>
      Array.isArray(entry.length) && entry.length.includes(cartellaIDStr)
    );
    if (!matchedCartellaEntry) {
      throw new Error("Cartella not found in ticket");
    }

    // Check cartella status
    if (matchedCartellaEntry.type === "Completed") {
      throw new Error("Cartella already redeemed");
    }
    if (matchedCartellaEntry.type === "Canceled") {
      throw new Error("This Cartella has been canceled");
    }

    // Validate cartella
    const foundCartela = matchedCartellaEntry.Cartela;
    if (!Array.isArray(foundCartela)) {
      throw new Error("Cartela not found for the given ID");
    }

    // Validate drawn numbers
    const drawnNumbers = resultList[3];
    if (!Array.isArray(drawnNumbers) || drawnNumbers.length < drawNumber) {
      throw new Error(`Invalid or insufficient drawn numbers in BingoSetting.Result. Required: ${drawNumber}, Available: ${drawnNumbers.length}`);
    }

    // Retrieve and validate Bingo settings
    let primaryPattern = shopDoc.BingoSetting.get("primaryPattern");
    let secondaryPattern = shopDoc.BingoSetting.get("secondaryPattern");
    const secondaryEnabled = shopDoc.BingoSetting.get("secondaryEnabled");

    const validPatterns = [
       "default","anyTwo","anyVertical", "any2Vertical", "anyHorizontal", "any2Horizontal",
      "anyDiagonal", "anyCorner", "any2Corner", "any3Corner", "allCorner", "all4Corner"
    ];

    if (!primaryPattern || !validPatterns.includes(primaryPattern)) {
      console.warn(`Invalid primaryPattern "${primaryPattern}" for shop ${shop}. Defaulting to "anyHorizontal".`);
      primaryPattern = "anyHorizontal";
    }

    if (secondaryEnabled && (!secondaryPattern || !validPatterns.includes(secondaryPattern))) {
      console.warn(`Invalid secondaryPattern "${secondaryPattern}" for shop ${shop}. Disabling secondary pattern.`);
      secondaryPattern = null;
    }

    // Check patterns
    const { matchedPatterns, markedMatrix, winners, winDrawNumber } = checkPatterns(
      foundCartela,
      primaryPattern,
      secondaryPattern,
      secondaryEnabled,
      drawnNumbers,
      drawNumber
    );

    const totalCollected = resultList[1];
    const shopEdge = shopDoc.BingoSetting.get("shopEdge") || 0;
    const totalWin = totalCollected - (totalCollected * (shopEdge / 100));

    if (matchedPatterns.length > 0 && ticket.type === "Placed") {
      // Update ticket
      const updatedTicket = await TicketModel.findOneAndUpdate(
        { _id: ticket._id, agent, shopName: shop },
        {
          type: "Completed",
          redeemedBy: cashier,
          canceledBy: "",
          Payout: totalWin,
          Unclaimed: 0,
          TotalWin: totalWin,
        },
        { new: true, session }
      );
      if (!updatedTicket) {
        throw new Error("Unable to update the ticket");
      }

      // Update cashier reports
      const cashierUpdatePromises = [];
      if (ticket.placedBy === cashier) {
        cashierUpdatePromises.push(
          CashierreportModel.findOneAndUpdate(
            { Cashier: cashier, Date: getDate() },
            {
              $inc: {
                PayoutAmount: totalWin,
                PayoutCount: totalWin > 0 ? 1 : 0,
                NetBalance: -totalWin,
                currentLimit: -totalWin,
              },
            },
            { new: true, session }
          )
        );
      } else {
        cashierUpdatePromises.push(
          CashierreportModel.findOneAndUpdate(
            { Cashier: cashier, Date: getDate() },
            {
              $inc: {
                PayoutAmount: totalWin,
                PayoutCount: totalWin > 0 ? 1 : 0,
                GGR: -totalWin,
                NetBalance: -totalWin,
                currentLimit: -totalWin,
              },
            },
            { new: true, session }
          )
        );
      }

      const cashierUpdates = await Promise.all(cashierUpdatePromises);
      if (cashierUpdates.some(update => !update)) {
        throw new Error("Unable to update cashier report(s)");
      }

      // Update shop status and metrics
      if (shopDoc?.limit <= shopDoc?.credit) {
        const isoString = shopDoc?.ExtendDate.replace(" ", "T");
        const start = new Date(isoString);
        const end = new Date();

        if (isNaN(start.getTime()) || isNaN(end.getTime())) {
          throw new Error("Invalid date format for ExtendDate or current date.");
        }

        const IsTodayTuesday = isTodayTuesday();
        if (shopDoc?.reportType === "Weekly") {
          if (!isExtendedDateInThisWeek(shopDoc.ExtendDate) && IsTodayTuesday) {
            await shopModel.updateOne(
              { agent: agent, shopName: shopDoc.shopName },
              { $set: { status: "Inactive" } },
              { session }
            );
          }
        }

        const startOfDay = new Date(start).setHours(0, 0, 0, 0);
        const endOfDay = new Date(end).setHours(0, 0, 0, 0);

        const dateFilter =
          startOfDay === endOfDay
            ? { createdAt: { $gte: new Date(startOfDay), $lt: new Date(startOfDay + 24 * 60 * 60 * 1000) } }
            : { createdAt: { $gte: new Date(startOfDay), $lt: new Date(endOfDay) } };

        const [result] = await Promise.all([
          CashierreportModel.aggregate([
            { $match: { company: shopDoc.company, agent, shop: shopDoc.shopName, ...dateFilter } },
            {
              $group: {
                _id: null,
                sumPayout: { $sum: "$PayoutAmount" },
                sumStake: { $sum: "$Stake" },
              },
            },
          ]),
        ]);

        let net = 0;
        let stake = 0;
        let limit = 0;
        const share = shopDoc?.share ? parseFloat(shopDoc?.share.replace("%", "")) / 100 : 0

        if (result.length > 0) {
          const { sumPayout, sumStake } = result[0];
          net += parseFloat(sumStake) - parseFloat(sumPayout);
          stake = sumStake;
          limit += parseFloat((parseFloat(sumStake) - parseFloat(sumPayout)) * share);
        }

        const idealNet = stake * 0.1;
        let bonus = net > idealNet ? net - idealNet : 0;

        let days = calculateDaysBetween(extractDate(shopDoc.ExtendDate), extractDate(new Date()));
        days = days || 1; // Avoid division by zero
        const averageNet = parseInt(net / days, 10);

        await shopModel.updateOne(
          { agent: agent, shopName: shopDoc.shopName },
          {
            $set: {
              Net: net,
              limit: limit,
            },
          },
          { session }
        );
      } else {
        await shopModel.updateOne(
          { agent: agent, shopName: shopDoc.shopName },
          { $set: { status: "Inactive" } },
          { session }
        );
      }
    } else {
      // Cancel ticket
      const canceledTicket = await TicketModel.findOne(
        { _id: ticket._id, agent, shopName: shop },
        null,
        { session }
      );
      if (!canceledTicket || !Array.isArray(canceledTicket.data)) {
        throw new Error("Ticket not found or invalid format");
      }

      let cartellaUpdated = false;
      for (let i = 0; i < canceledTicket.data.length; i++) {
        const entry = canceledTicket.data[i];
        if (Array.isArray(entry.length) && entry.length.includes(ID.toString())) {
          canceledTicket.data[i].type = "Canceled";
          cartellaUpdated = true;
          break;
        }
      }

      if (!cartellaUpdated) {
        throw new Error("Matching cartella ID not found in ticket");
      }

      canceledTicket.markModified("data");
      await canceledTicket.save({ session });
    }

    // Commit transaction
    await session.commitTransaction();

    // Return success response
    return res.status(200).send({
      message: "Cartela fetched successfully.",
      cartela: foundCartela,
      marked: markedMatrix,
      winners: {
        matchedPatterns: winners.matchedPatterns,
        marked: winners.marked
      },
      gameID,
      date,
      drawnNumbers: drawnNumbers.slice(0, drawNumber),
      winDrawNumber,
    });
  } catch (error) {
    console.error("Error in checkBingo:", error.message, error.stack);
    if (session) {
      try {
        if (session.transaction.isActive) {
          await session.abortTransaction();
        }
      } catch (abortError) {
        console.error("Error aborting transaction:", abortError.message);
      }
    }
    return res.status(error.message.includes("not found") ? 404 : 500).send({
      error: error.message || "Internal server error",
    });
  } finally {
    if (session) {
      try {
        await session.endSession();
      } catch (sessionError) {
        console.error("Error ending session:", sessionError.message);
      }
    }
  }
};
const extractFromPdf = async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: 'No file uploaded' });
      }
  
      const buffer = fs.readFileSync(req.file.path);
      const { text } = await pdfParse(buffer);

      console.log(text)
      fs.unlinkSync(req.file.path); // Clean up uploaded file
  
      const cartellas = parseCartellas(text);
      
  
      if (!cartellas || Object.keys(cartellas).length === 0) {
        return res.status(422).json({ error: 'No valid cartellas extracted' });
      }
  
      res.status(200).json(cartellas);
    } catch (error) {
      console.error('PDF Parse Error:', error);
      res.status(500).json({ error: 'Failed to process PDF' });
    }
  };
  
  function parseCartellas(text) {
    const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  
    // Detect format: Check for "Bingo-Lottery" (column-wise) or LaTeX table (grid-wise)
    const isColumnWise = lines.some(line => line === "Bingo-Lottery");
    const isLatexTable = lines.some(line => line.match(/^\|\s*B\s*\|\s*I\s*\|\s*\$\w*\{?N\}?\s*\|\s*G\s*\|\s*[0O]\s*\|$/));
    if (isColumnWise) {
      return parseColumnWise(lines);
    } else {
      return parseGridWise(lines, isLatexTable);
    }
  }
  
  // Parse column-wise format (e.g., "Bingo-Lottery\nB\n14\n6\n1\n11\n4")
  function parseColumnWise(lines) {
    const cartellas = {};
    let cardId = null;
    const temp = { B: [], I: [], N: [], G: [], O: [] };
    let currentColumn = null;
    let columnValueIndex = 0;
  
    const resetTemp = () => Object.keys(temp).forEach(k => (temp[k] = []));
    const isColumnHeader = val => ['B', 'I', 'N', 'G', 'O'].includes(val);
  
    const normalize = (val, col, idx) => {
      if ((val === 'FREE' || val === 'SPACE') && col === 'N' && idx === 2) return 'FREE';
      const num = parseInt(val);
      return !isNaN(num) ? num : null;
    };
  
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
  
      if (line.startsWith("Card ID:") || line.startsWith("Cartella ID:")) {
        if (cardId && isValidTemp(temp)) {
          cartellas[cardId] = buildGrid(temp);
          resetTemp();
        }
        cardId = parseInt(line.split(':')[1].trim(), 10);
        continue;
      }
  
      if (isColumnHeader(line)) {
        currentColumn = line;
        columnValueIndex = 0;
        continue;
      }
  
      if (currentColumn) {
        const value = normalize(line, currentColumn, columnValueIndex);
        if (value !== null || (currentColumn === 'N' && columnValueIndex === 2)) {
          temp[currentColumn].push(value);
          columnValueIndex++;
        }
      }
    }
  
    if (cardId && isValidTemp(temp)) {
      cartellas[cardId] = buildGrid(temp);
    }
  
    return cartellas;
  }
  
  // Parse grid-wise format (e.g., "Cartella ID: 71\nBINGO\n2 19 31 53 70\n..." or LaTeX table)
  function parseGridWise(lines, isLatexTable) {
    const cartellas = {};
    let cardId = null;
    let currentLines = [];
  
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
  
      if (line.startsWith("Cartella ID:") || line.startsWith("Card ID:")) {
        if (cardId && currentLines.length >= 5) {
          const grid = parseGrid(currentLines, isLatexTable);
          if (grid) cartellas[cardId] = grid;
        }
        cardId = parseInt(line.split(':')[1].trim(), 10);
        currentLines = [];
        continue;
      }

      if (cardId) {
        if (isLatexTable) {
          // For LaTeX table, collect rows after the header
          if (line.match(/^\|\s*[0-15]\s*\|/)) {
            currentLines.push(line)
          }
     
        } else {
          if (line === "BINGO") {
            currentLines.push(line);
          } else if (currentLines.length > 0 && currentLines[0] === "BINGO") {
            currentLines.push(line);
          }
        }
      
      }
    }
  
    if (cardId && currentLines.length >= 5) {
      const grid = parseGrid(currentLines, isLatexTable);
      
      if (grid) cartellas[cardId] = grid;
    }
  
    return cartellas;
  }
  
  // Helper functions for column-wise parsing
  function isValidTemp(temp) {
    return (
      Object.values(temp).every(col => col.length === 5) &&
      temp.N[2] === 'FREE' &&
      temp.N.filter((val, i) => val === 'FREE' && i !== 2).length === 0 &&
      Object.entries(temp).every(([k, arr]) =>
        k !== 'N' || arr.every((v, i) => i === 2 || typeof v === 'number'))
    );
  }
  
  function buildGrid(temp) {
    return Array.from({ length: 5 }, (_, r) => [
      temp.B[r],
      temp.I[r],
      temp.N[r],
      temp.G[r],
      temp.O[r],
    ]);
  }
  
  // Helper function for grid-wise parsing
  function parseGrid(lines, isLatexTable) {
    const grid = [];
  
    if (isLatexTable) {
      // Parse LaTeX table rows (e.g., "| 2 | 19 | 34 | 57 | 64 |")
      let rowCount = 0;
      for (let i = 0; i < lines.length && rowCount < 5; i++) {
        const line = lines[i].replace(/^\|/, '').replace(/\|$/, ''); // Remove leading/trailing pipes
        const cells = line.split('|').map(cell => cell.trim()).filter(Boolean);
        // Ensure we have at least some values to work with
        if (cells.length > 0) {
          const rowValues = [];
          let valueIndex = 0;
  
          for (let j = 0; j < cells.length && valueIndex < 5; j++) {
            const val = cells[j];
            if (val.match(/^\d{1,2}$/) || val === 'FREE') {
              rowValues[valueIndex] = val;
              valueIndex++;
            }
          }
  
          // Pad with nulls or attempt to recover if less than 5 values
          while (rowValues.length < 5 && rowCount < 4) { // Avoid padding the last row
            rowValues.push(null);
          }
  
          if (rowValues.length === 5) {
            const row = rowValues.map((val, idx) => {
              if (val === 'FREE' && rowCount === 2 && idx === 2) return 'FREE'; // Center check
              const num = parseInt(val);
              return !isNaN(num) && num >= 1 && num <= 75 ? num : null;
            });
  
            if (row.some(v => v !== null)) { // Accept row if at least one value is valid
              grid.push(row);
              rowCount++;
            }
          }
        }
      }
  
      // Ensure we have exactly 5 rows, filling missing rows with nulls if needed
      while (grid.length < 5) {
        grid.push([null, null, null, null, null]);
      }
    } else {
      // Original format: "BINGO\n2 19 34 57 64\n..."
      if (lines.length !== 6 || lines[0] !== "BINGO") return null;
  
      for (let i = 1; i < 6; i++) {
        let rowValues = [];
        const line = lines[i];
  
        // First try to split by spaces (normal case)
        const spaceSplit = line.split(/\s+/).filter(Boolean);
        if (spaceSplit.length === 5) {
          rowValues = spaceSplit;
        } else {
          // Handle concatenated numbers (e.g., "219345764")
          const concatenated = line.replace(/\s+/g, '');
          const matches = concatenated.match(/(FREE|\d{1,2})/g);
          if (matches && matches.length === 5) {
            rowValues = matches;
          } else {
            return null; // Invalid row
          }
        }
  
        const row = rowValues.map(val => {
          if (val === 'FREE' && i === 3 && grid.length === 2) return 'FREE'; // Center check
          const num = parseInt(val);
          return !isNaN(num) ? num : null;
        });
  
        if (row.length !== 5) return null;
        grid.push(row);
      }
    }
  
    // Final validation
    if (
      grid.length !== 5 ||
      grid[2][2] !== 'FREE' ||
      grid.some(row => row.filter(val => val !== null && val !== 'FREE' && (val < 1 || val > 75)).length > 0)
    ) {
      return null;
    }
  
    return grid;
  }

module.exports = {
    addShop,
    getAllShops,
    verifyShop,
    updateShopProfile,
    updateShopState,
    updateShopOnlineState,
    deleteShop,
    getShopList,
    getAllShopReport,
    getAllAgentReport,
    getAllCompanyReport,
    getAllPlayersReport,
    getAllOnlineShopReport,
    getAllOnlineCompanyReport,
    addCartella,
    playBingo,
    saveBingoSetting,
    getBingoSetting,
    getBingoCartella,
    stopBingo,
    getBingoWinTicket,
    checkBingo,
    updateShopBingoSetting,
    extractFromPdf,
    getAllShopLimit
 }