const TicketModel = require('../models/TicketModel');
const CashierReportModel = require('../models/cashierreportModel');
const RetailReportModel = require('../models/retailreportModel');
const FrankReportModel = require('../models/frankreportModel');
const CashierModel = require('../models/cashierModel');
const {getDate,getTime,updateAndSortFrequencyTable} = require('../util/util');
const {updateAgentLimit} = require('../Timer/reportUtil');
const eventModel = require('../models/eventModel');
const ShopModel = require('../models/shopModel');

const mongoose = require('mongoose');
const addTicket = async (req, res) => {
  const runWithRetry = async (operation, maxRetries = 3) => {
    let attempts = 0;
    while (attempts < maxRetries) {
      const session = await mongoose.startSession();
      try {
        session.startTransaction();
        const result = await operation(session);
        await session.commitTransaction();
        session.endSession();
        return result;
      } catch (err) {
        await session.abortTransaction();
        session.endSession();
        if (err.code === 112) {
          console.warn("Write conflict. Retrying...");
          attempts++;
        } else {
          throw err;
        }
      }
    }
    throw new Error("Transaction failed after retries.");
  };

  try {
    const result = await runWithRetry(async (session) => {
      const {
        casher = null, company, agent, shopName,
        stake, order = null, data, game, type, bet
      } = req.body;

      if (!company || !agent || !game || !stake || !data) {
        return res.status(400).json({ error: "Missing parameters." });
      }

      const serverTime = getDate();
      const searchCriteria = { company, agent, Cashier: casher, Date: serverTime };
      let cashierReport = await CashierReportModel.findOne(searchCriteria).session(session);
      const totalDataStake = data.reduce((total, item) => total + item.stake, 0);

      if (cashierReport) {
        if (totalDataStake !== stake) {
          return res.status(201).json({ error: "Invalid ticket stake." });
        }
        if (cashierReport.currentLimit + stake >= cashierReport.limit) {
          return res.status(201).json({ limit: "off-limit" });
        }

        await CashierReportModel.updateOne(searchCriteria, {
          $inc: {
            tickets: 1, Stake: stake, GGR: stake,
            NetBalance: stake, currentLimit: stake
          },
          $set: { state: "Normal" }
        }, { session });

      } else {
        const cashierData = await CashierModel.findOne({ userName: casher }).session(session);
        if (totalDataStake !== stake) {
          return res.status(201).json({ error: "Invalid ticket stake." });
        }
        const reportData = {
          company, agent, shop: shopName, Cashier: casher, tickets: 1,
          Stake: stake, Date: serverTime, card: 0, withdrawal: 0,
          PayoutAmount: 0, PayoutCount: 0, UnclaimedAmount: 0,
          UnclaimedCount: 0, RevokedAmount: 0, RevokedCount: 0,
          priorDayTicket: 0, GGR: stake, NetBalance: stake, state: "Normal",
          limit: cashierData.limit, currentLimit: stake
        };
        cashierReport = await new CashierReportModel(reportData).save({ session });
      }

      const shopDoc = await ShopModel.findOne({ agent, shopName }).lean();
      if (!shopDoc) return res.status(404).json({ error: "Shop not found" });

      const currentResult = shopDoc.BingoSetting?.Result;
      let gameID = 0;
      if (["Bingo", "Bingo2"].includes(game)) {
        gameID = !Array.isArray(currentResult) || currentResult.length === 0
          ? 100
          : (currentResult[4] === getDate() ? currentResult[0] : 100)
            
      } else {
        gameID = game === "Keno" ? KenoDraw
               : game === "Keno2" ? KenoDraw2
               : game === "Keno3" ? KenoDraw3
               : game === "Spin" ? SpinDraw
               : game === "Spin2" ? SpinDraw2
               : 0;
      }

      if (parseInt(gameID) === 0) {
        return res.status(201).json({ error: "Invalid ticket." });
      }

      const ticketData = {
        company, agent, gameID, game, type, shopName,
        placedBy: casher, Date: serverTime, placedOn: `${serverTime} ${getTime()}`,
        canceledBy: "", redeemedBy: "", stake, bet,
        Payout: 0, Unclaimed: 0, Revoked: 0, TotalWin: 0,
        order, Win: [], data
      };

      const newTicket = await new TicketModel(ticketData).save({ session });

      return {
        _id: newTicket._id,
        gameID: newTicket.gameID,
        data: null,
        limit: "normal"
      };
    });

    return res.status(201).json(result);

  } catch (error) {
    console.error("Error adding ticket:", error);
    return res.status(500).json({ error: "Internal Server Error" });
  }
};




const getWinTicket = async (req, res) => {
  try {
    const ticketId = req.query.ticketId;
  
    // Early return if ticketId is not provided
    if (!ticketId) {
      return res.status(400).send({ error: "Ticket ID is required" });
    }
  
    // Find ticket by _id
    const user = await TicketModel.findOne({ _id: ticketId });
  
    // If ticket not found, return 404 error
    if (!user) {
      return res.status(404).send({ error: "Ticket Not Found" });
    }
  
    let win = [];
  
    // Check if user has any wins
    if (user.Win && user.Win.length > 0) {
      user.Win.forEach((val) => {
        win.push({
          KenoDraw: val.KenoDraw,
          stake: val.stake,
          odd: val.odd,
          Numbers: val.Numbers.toString(),
          Events: user.game,
          WinJackpotNumber: val.WinJackpotNumber,
          Win: val.Win.toString(),
          BetWin: val.BetWin,
          Unclaimed: val.BetWin,
        });
      });
    } else {
      // If no wins, map over data
      user.data.forEach((val) => {
        win.push({
          KenoDraw: user.gameID,
          stake: val.stake,
          odd: val.odd,
          Numbers: val.length.toString(),
          Events: user.game,
          // Include additional fields if needed
        });
      });
    }
  
    // Send the response with the win details
    return res.status(200).send(win);
  } catch (error) {
    // Handle any errors
    console.error("Error:", error);
    return res.status(500).send({ error: "Internal Server Error" });
  }
  
}


const redeemedTicket = async (req, res) => {
  const session = await mongoose.startSession();
  session.startTransaction();

  try {
    const { company, agent, shop, ticketId, type, redeemedBy } = req.body;

    // Validate required fields
    if (!ticketId || !agent || !type || !redeemedBy) {
      return res.status(400).send({ error: "Missing required fields." });
    }

    // Find the ticket in the database
    const ticket = await TicketModel.findOne({ _id: ticketId, agent }).session(session);

    if (!ticket) {
      await session.abortTransaction();
      return res.status(404).send({ error: "Ticket not found." });
    }

    // Handle ticket conditions
    if (ticket.type === "Redeemed") {
      await session.abortTransaction();
      return res.status(400).send({ error: "Ticket already redeemed." });
    }
    if (ticket.type === "Canceled") {
      await session.abortTransaction();
      return res.status(400).send({ error: "This ticket has been canceled." });
    }
    if (ticket.Win.length === 0) {
      await session.abortTransaction();
      return res.status(400).send({ error: "No winnings available for this ticket yet. Please wait." });
    }

    // Update the ticket to mark it as redeemed
    const updatedTicket = await TicketModel.findOneAndUpdate(
      { _id: ticketId, agent },
      {
        type,
        redeemedBy,
        canceledBy: "",
        Payout: ticket.TotalWin,
        Unclaimed: 0,
      },
      { new: true, session } // Ensure the update happens in the current session
    );

    if (!updatedTicket) {
      await session.abortTransaction();
      return res.status(404).send({ error: "Unable to update the ticket." });
    }

    // Determine if the ticket was redeemed by the same cashier who placed it
    const cashierUpdatePromises = [];

    if (updatedTicket.placedBy === redeemedBy) {
         // Update for the same cashier who placed the ticket
         if(updatedTicket.Date === getDate()){
                 cashierUpdatePromises.push(
                     CashierReportModel.findOneAndUpdate(
                        { Cashier: redeemedBy, Date: getDate() },
                        {
                           $inc: {
                               PayoutAmount: updatedTicket.TotalWin,
                               PayoutCount: updatedTicket.TotalWin > 0 ? 1 : 0,
                               NetBalance: -updatedTicket.TotalWin,
                               currentLimit: -updatedTicket.TotalWin,
                               UnclaimedAmount: -updatedTicket.TotalWin,
                               UnclaimedCount: -(updatedTicket.TotalWin > 0 ? 1 : 0),
                            },
                         },
                         { new: true, session }
                       )
                   );
           }else{
                  cashierUpdatePromises.push(
                       CashierReportModel.findOneAndUpdate(
                          { Cashier: updatedTicket.placedBy, Date: getDate() },
                          {
                              $inc: {
                                  PayoutAmount: updatedTicket.TotalWin,
                                  PayoutCount: updatedTicket.TotalWin > 0 ? 1 : 0,
                                  NetBalance: -updatedTicket.TotalWin,
                                  currentLimit: -updatedTicket.TotalWin,
                                  GGR: -updatedTicket.TotalWin,
                               },
                           },
                           { new: true, session }
                        )
                   );
            }
    } else {
           // Update for different cashiers
           if(updatedTicket.Date === getDate()){
                 cashierUpdatePromises.push(
                     CashierReportModel.findOneAndUpdate(
                          { Cashier: redeemedBy, Date: getDate() },
                          {
                             $inc: {
                                 PayoutAmount: updatedTicket.TotalWin,
                                 PayoutCount: updatedTicket.TotalWin > 0 ? 1 : 0,
                                 GGR: -updatedTicket.TotalWin,
                                 NetBalance: -updatedTicket.TotalWin,
                                 currentLimit: -updatedTicket.TotalWin,
                             },
                           },
                           { new: true, session }
                       )
                   );
    
                  cashierUpdatePromises.push(
                       CashierReportModel.findOneAndUpdate(
                            { Cashier: updatedTicket.placedBy, Date: getDate() },
                            {
                               $inc: {
                                    GGR: updatedTicket.TotalWin,
                                    UnclaimedAmount: -updatedTicket.TotalWin,
                                    UnclaimedCount: -(updatedTicket.TotalWin > 0 ? 1 : 0),
                                },
                             },
                             { new: true, session }
                         )
                   );
           }else{
                  cashierUpdatePromises.push(
                      CashierReportModel.findOneAndUpdate(
                          { Cashier: redeemedBy, Date: getDate() },
                          {
                            $inc: {
                                PayoutAmount: updatedTicket.TotalWin,
                                PayoutCount: updatedTicket.TotalWin > 0 ? 1 : 0,
                                GGR:  -updatedTicket.TotalWin,
                                NetBalance: -updatedTicket.TotalWin,
                                currentLimit: -updatedTicket.TotalWin,
                            },
                          },
                          { new: true, session }
                      )
                   );
            }
    }
    

    const cashierUpdates = await Promise.all(cashierUpdatePromises);

    // Check for failed updates
    if (cashierUpdates.some((update) => !update)) {
      await session.abortTransaction();
      return res.status(404).send({ error: "Unable to update cashier report(s)." });
    }

    // Commit the transaction
    await session.commitTransaction();

    // Return the updated ticket as a response
    return res.status(201).send({ message: "Ticket redeemed successfully.", ticket: updatedTicket });
  } catch (error) {
    // Rollback the transaction in case of error
    await session.abortTransaction();
    console.error("Error redeeming ticket:", error);
    return res.status(500).send({ error: "Internal Server Error" });
  } finally {
    // Ensure the session is ended
    session.endSession();
  }
};


const AgentRedeemedTicket = async (req, res) => {
  const session = await mongoose.startSession();
  session.startTransaction();

  try {
    const { company, agent, shop, ticketId, type, redeemedBy } = req.query;
    
    //console.log(JSON.stringify(req.body))
    // Validate required fields
    if (!ticketId || !agent  || !type || !redeemedBy) {
      return res.status(400).send({ error: "Missing required fields." });
    }

    // Find the ticket in the database
    const ticket = await TicketModel.findOne({ _id: ticketId, agent}).session(session);

    if (!ticket) {
      await session.abortTransaction();
      return res.status(404).send({ error: "Ticket not found." });
    }

    // Handle various ticket conditions
    if (ticket.type === "Redeemed") {
      await session.abortTransaction();
      return res.status(400).send({ error: "Ticket already redeemed." });
    } else if (ticket.type === "Canceled") {
      await session.abortTransaction();
      return res.status(400).send({ error: "This ticket has been canceled." });
    } else if (ticket.Win.length === 0) {
      await session.abortTransaction();
      return res.status(400).send({ error: "No winnings available for this ticket yet. Please wait." });
    }

    // Update the ticket to mark it as redeemed
    const updatedTicket = await TicketModel.findOneAndUpdate(
      { _id: ticketId, agent},
      {
        type: type,
        redeemedBy: redeemedBy,
        canceledBy: "",
        Payout: ticket.TotalWin,
        Unclaimed: 0
      },
      { new: true, session } // Ensure the update happens in the current session
    );

    if (!updatedTicket) {
      await session.abortTransaction();
      return res.status(404).send({ error: "Unable to update the ticket." });
    }

    // Update the CashierReportModel to reflect the payout
    const cashierUpdate = await CashierReportModel.findOneAndUpdate(
      { Cashier: updatedTicket.placedBy, Date: getDate() },
      [
        {
          $set: {
            PayoutAmount: { $add: ["$PayoutAmount", updatedTicket.TotalWin] },
            PayoutCount: { $add: ["$PayoutCount", updatedTicket.TotalWin > 0 ? 1 : 0] },
            NetBalance: { $subtract: ["$NetBalance", updatedTicket.TotalWin] },
            currentLimit: { $subtract: ["$currentLimit", updatedTicket.TotalWin] },
            UnclaimedAmount: {
              $cond: {
                if: { $eq: [ticket.Date, getDate()] },
                then: { $subtract: ["$UnclaimedAmount", updatedTicket.TotalWin] },
                else: "$UnclaimedAmount"
              }
            },
            UnclaimedCount: {
              $cond: {
                if: { $eq: [ticket.Date, getDate()] },
                then: { $subtract: ["$UnclaimedCount", updatedTicket.TotalWin > 0 ? 1 : 0] },
                else: "$UnclaimedCount"
              }
            }
          }
        }
      ],
      { new: true, session }
    );

    if (!cashierUpdate) {
      await session.abortTransaction();
      return res.status(404).send({ error: "Unable to update the cashier report." });
    }

    // Commit the transaction
    await session.commitTransaction();

    // Return the updated ticket as a response
    return res.status(201).send(updatedTicket);

  } catch (error) {
    // Rollback the transaction in case of error
    await session.abortTransaction();
    console.error('Error redeeming ticket:', error);
    return res.status(500).send({ error: "Internal Server Error" });

  } finally {
    // Ensure the session is ended
    session.endSession();
  }
};


const canceledTicket = async (req, res) => {
  const session = await mongoose.startSession();
  try {
    session.startTransaction();

    const { company, agent, shop, ticketId, type, canceledBy } = req.body;

    // Validate input fields
    if (!ticketId || !agent || !shop || !type || !canceledBy) {
      await session.abortTransaction();
      return res.status(400).send({ error: "Missing required fields." });
    }

    // Fetch the ticket details
    const ticket = await TicketModel.findOne({ _id: ticketId, agent, shopName: shop }).session(session);

    if (!ticket) {
      await session.abortTransaction();
      return res.status(404).send({ error: "Ticket not found." });
    }

    // Ensure that only the cashier who placed the ticket can cancel it
    if (ticket.placedBy !== canceledBy) {
      await session.abortTransaction();
      return res.status(403).send({ error: "You can only cancel tickets placed by you." });
    }

    // Check ticket conditions
    if (ticket.type === "Canceled") {
      await session.abortTransaction();
      return res.status(400).send({ error: "Ticket already canceled." });
    }

    if (ticket.Win.length !== 0) {
      await session.abortTransaction();
      return res.status(400).send({ error: "Cannot cancel this ticket due to winnings." });
    }

    // Update the ticket to mark it as canceled
    const updatedTicket = await TicketModel.findOneAndUpdate(
      { _id: ticketId, agent, shopName: shop },
      {
        type,
        redeemedBy: "",
        canceledBy,
        Revoked: ticket.stake,
        Payout: 0,
        Unclaimed: 0,
        stake: 0,
      },
      { new: true, session } // Use session
    );

    if (!updatedTicket) {
      await session.abortTransaction();
      return res.status(404).send({ error: "Failed to update ticket." });
    }

    // Update the CashierReportModel
    const cashierUpdate = await CashierReportModel.findOneAndUpdate(
      { Cashier: updatedTicket.placedBy, Date: getDate() },
      {
        $inc: {
          Stake: -ticket.stake,
          tickets: -1,
          RevokedAmount: ticket.stake,
          RevokedCount: 1,
          GGR: -ticket.stake,
          NetBalance: -ticket.stake,
          currentLimit: -ticket.stake,
        },
      },
      { new: true, session }
    );

    if (!cashierUpdate) {
      await session.abortTransaction();
      return res.status(500).send({ error: "Failed to update cashier report." });
    }


    // Commit the transaction
    await session.commitTransaction();

    // Send the result
    return res.status(201).send({ message: "Ticket canceled successfully.", data: updatedTicket });

  } catch (error) {
    // Rollback transaction on error
    await session.abortTransaction();
    console.error("Error canceling ticket:", error);
    return res.status(500).send({ error: "Internal server error." });

  } finally {
    // Ensure the session ends, no matter the outcome
    session.endSession();
  }
};


const  getLast5Ticket = async (req, res) => {
  try {
    const pagination = parseInt(req.query.size);
    const pageNumber = parseInt(req.query.start);
    const cashier = req.query.cashier || "";
    const shop = req.query.shop || "";
    const agent = req.query.agent || "";
    const company = req.query.company || "";
  
    const query = {
      Date: getDate() // Assuming getDate() retrieves current date
    };
  
    if (company !== "") query.company = company;
    if (agent !== "") query.agent = agent;
    if (shop !== "") query.shopName = shop;
    if (cashier !== "") query.placedBy = cashier;
  
    const tickets = await TicketModel.find(query)
      .sort({ placedOn: -1 })
      .skip(pageNumber)
      .limit(pagination);
  
    const count = await TicketModel.countDocuments(query);
  
    if (tickets.length > 0) {
      return res.status(200).send({ tickets: tickets, count: parseInt(count) });
    } else {
      return res.status(200).send({ tickets: [], count: 0 });
    }
  } catch (error) {
    console.error('Error:', error);
    return res.status(500).send({ error: "Fetching Error" });
  }
  
}
const getAllTickets = async (req, res) => {
  try {
    const pagination = parseInt(req.query.size) || 10;
    const pageNumber = parseInt(req.query.start) || 0;
    const globalFilter = req.query.globalFilter || "";
    const dataFliter = JSON.parse(req.query.data || "{}") || {};
    const { agent = "", company = "", access = "" } = req.query;

    console.log("Query Params:", req.query);
    console.log("Parsed Data Filter:", dataFliter);

    let matchQuery = [];

    // Prioritize req.query company
    if (company && access !== "SupperAdmin") {
      matchQuery.push({ company });
    }

    // Handle agent filter based on access
    if (["Agent", "Manager", "AgentManager"].includes(access)) {
      // Force apply req.query.agent for these roles
      if (agent) {
        matchQuery.push({ agent });
      }
    } else if (dataFliter.agent && ["SupperAdmin", "SupperManager", "SupperAgent", "Finance", "IT"].includes(access)) {
      // Apply dataFliter.agent only if provided and access allows
       if (dataFliter.agent) {
           matchQuery.push({ agent: dataFliter.agent });
       }
    } 

    // Date filter for single day or range in YYYY-MM-DD format
    let dateFilter = {};
    if (dataFliter.date && Array.isArray(dataFliter.date) && dataFliter.date.length > 0) {
      const [start, end] = dataFliter.date;
      if (start === end) {
        // Single day filter
        dateFilter = { Date: start }; // Match exact string "2025-07-07"
      } else {
        // Range filter
        dateFilter = { Date: { $gte: start, $lte: end } };
      }
    } else {
      // Default to today's date in YYYY-MM-DD format
      const today = new Date().toISOString().split("T")[0]; // e.g., "2025-07-07"
      dateFilter = { Date: today };
    }
    matchQuery.push(dateFilter);

    // Base shop and placedBy filters
    matchQuery.push({
      $and: [
        { shopName: { $ne: "" } },
        { shopName: { $ne: null } },
        { shopName: { $exists: true } },
        { placedBy: { $ne: "" } },
        { placedBy: { $ne: null } },
        { placedBy: { $exists: true } },
      ],
    });

    // Additional filters
    if (access === "SupperAdmin" && dataFliter.company) {
      matchQuery.push({ company: dataFliter.company });
    }
    if (dataFliter.shop) {
      matchQuery.push({ shopName: dataFliter.shop });
    }
    if (dataFliter.cashier) {
      matchQuery.push({ placedBy: dataFliter.cashier });
    }
    if (dataFliter.status) {
      if (dataFliter.status === "Unclaimed") {
        matchQuery.push({ Unclaimed: { $gt: 0 } });
      } else if (dataFliter.status === "Lost") {
        matchQuery.push({ TotalWin: 0 });
      } else {
        matchQuery.push({ type: dataFliter.status });
      }
    }
    if (dataFliter.gametype) {
      matchQuery.push({ game: dataFliter.gametype });
    }

    // Fix sorting logic
    let sortQuery = { placedOn: -1 }; // Default to descending by placedOn
    if (dataFliter.sort) {
      switch (dataFliter.sort) {
        case "Date":
          sortQuery = { placedOn: dataFliter.order === "ASC" ? 1 : -1 };
          break;
        case "Stake":
          sortQuery = { stake: dataFliter.order === "ASC" ? 1 : -1 };
          break;
        case "WinningAmount":
          sortQuery = { TotalWin: dataFliter.order === "ASC" ? 1 : -1 };
          break;
        default:
          sortQuery = { placedOn: -1 };
          break;
      }
    }

    // Aggregate pipeline
    const aggregationPipeline = [
      { $match: matchQuery.length > 1 ? { $and: matchQuery } : matchQuery[0] || {} },
      {
        $group: {
          _id: null,
          minField: { $min: "$stake" },
          maxField: { $max: "$stake" },
          totalSum: { $sum: "$stake" },
        },
      },
    ];

    // Perform aggregation and find
    const [slip, aggregateData] = await Promise.all([
      TicketModel.find(matchQuery.length > 1 ? { $and: matchQuery } : matchQuery[0] || {})
        .skip(pageNumber)
        .limit(pagination)
        .sort(sortQuery),
      TicketModel.aggregate(aggregationPipeline),
    ]);

    const count = await TicketModel.countDocuments(matchQuery.length > 1 ? { $and: matchQuery } : matchQuery[0] || {});

    return res.status(200).send({
      slip,
      minResult: aggregateData.length > 0 ? aggregateData[0].minField : 0,
      maxResult: aggregateData.length > 0 ? aggregateData[0].maxField : 0,
      totalSum: aggregateData.length > 0 ? aggregateData[0].totalSum : 0,
      count: parseInt(count),
    });
  } catch (error) {
    console.error(error);
    return res.status(500).send({ error: "Internal Server Error" });
  }
};


const getAllSlip = async (req, res) => {
  try {
    const pagination = parseInt(req.query.size) || 10; // Default pagination size
    const pageNumber = parseInt(req.query.start) || 0; // Default start page
    const globalFilter = req.query.globalFilter || "";
    const dataFilter = JSON.parse(req.query.data || '{}');
    const { agent = "", company = "", access = "" } = req.query;
    const { id } = dataFilter;

    // Build the query based on the provided filters
    const query = {};

    // Filter by company if not a SuperAdmin
    if (company && access !== "SupperAdmin") {
      query.company = company;
    }

    // Filter by agent for specific access levels
    if (agent && ["Agent", "Manager", "AgentManager"].includes(access)) {
      query.agent = agent;
    }

    
   query._id = id;  // If not a valid ObjectId, treat it as a string

   console.log(JSON.stringify(query))
    
    // Execute the queries concurrently
    const [slip, count] = await Promise.all([
      TicketModel.find({_id:id})
        .skip(pageNumber)
        .limit(pagination),


      TicketModel.countDocuments(query),
    ]);

    // Prepare response
    return res.status(200).send({
      slip,
      count
    });

  } catch (error) {
    console.error('Error:', error);
    return res.status(500).send({ error: "Fetching Error" });
  }
};

const getDraw = async (req, res) => {
    try {
 
      const { agent = "", access = "", draw = "", gameType = "" } = req.query;

      // Helper function to construct filter array
      const constructFilterArray = (agent) => {
          const filterArray = [{ "agent": agent }];
          let hasDate = false;
          let hasGameType = false;
          let hasDraw = false;

          
              if (gameType !== "") {
                  filterArray.push({ "gameType": gameType });
                  hasGameType = true;
              }
              if (draw !== "") {
                  filterArray.push({ "draw": draw });
                  hasDraw = true;
              }
              filterArray.push({ "date": getDate() });
                 

          if (!hasDraw) filterArray.push({ "draw": "0000" });
          if (!hasGameType) filterArray.push({ "gameType": "KENO" });

          return filterArray;
      };

      //console.log(constructFilterArray(agent))

      const mainFilterArray = constructFilterArray(agent);
      const noTicketFilterArray = constructFilterArray("NoTicket");

      
          const events = await eventModel.find({ $and: mainFilterArray });
          const resultArray = events.length > 0 ? mainFilterArray : noTicketFilterArray;

          const finalEvents = await eventModel.find({ $and: resultArray });
          res.status(201).send({ events: finalEvents, count: 1 });
      
  } catch (error) {
      res.status(404).send({ error: "Fetching Error" });
  }
};


module.exports = {
  addTicket,
  redeemedTicket,
  canceledTicket,
  getAllTickets,
  getWinTicket,
  getLast5Ticket,
  getAllSlip,
  getDraw,
  AgentRedeemedTicket
 }