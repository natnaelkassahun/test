const AdminModel = require('../models/adminModel');
const TicketModel = require('../models/TicketModel');
const CardModel = require('../models/FloatingCardsModel');
const CashierModel = require('../models/cashierModel');
const WithdrawModel = require('../models/FloatingWithdrawModel');
const PlayerModel = require('../models/playerModel');
const CashierReportModel = require('../models/cashierreportModel');
const PlayerportModel = require('../models/playerportModel');
const bcrypt = require("bcrypt");
const jwt  =  require("jsonwebtoken");

// UPDATED: use process.env.JWT_SECRET directly
const JWT_EXPIRES_IN = "1h";

// NEW: warn once at load-time (helps ops)
if (!process.env.JWT_SECRET) {
  console.warn("[auth] JWT_SECRET is not set. Login/registration will fail and WS auth will be invalid.");
}

const { getDate , getTime,updateAndSortFrequencyTable} = require('../util/util');
const mongoose = require('mongoose');
const eventModel = require('../models/eventModel');

function RandomUniqueNum(range, outputCount) {
  const result = [];

  for (let i = 0; i < outputCount; i++) {
    const random = Math.floor(Math.random() * range) + 1;
    result.push(random);
  }

  return result.join('');
}



const floatingWithdraw = async (req, res) => {
  const { company, agent, shop, amount, playerId } = req.body;

  try {
    // 1. Validate Player Existence & Balance early
    const player_data = await PlayerModel.findById({_id : playerId});
    if (!player_data) {
      return res.status(404).json({ error: "Player not found" });
    }

    // Check if player has enough funds before proceeding
    const currentBalance = player_data.money?.[0]?.[player_data.agent] || 0;
    if (currentBalance < amount) {
      return res.status(400).json({ error: "Insufficient balance" });
    }

    // 2. Find Agent for Telegram notification
    const agent_data = await AdminModel.findOne({ username: player_data.agent });
    if (!agent_data) {
      return res.status(404).json({ error: "Agent not found" });
    }

    // 3. Handle unique code generation
    // Optimized: Only search by code to ensure global/scoped uniqueness
    let code;
    let isUnique = false;
    while (!isUnique) {
      code = RandomUniqueNum(9, 4);
      const existing = await WithdrawModel.findOne({ code });
      if (!existing) isUnique = true;
    }

    // 4. Delete pending requests & Save new one
    // Suggestion: Instead of deleting, consider marking old ones as "cancelled" for audit trails
    await WithdrawModel.deleteMany({ company, agent, shop, playerId });

    const withdraw = new WithdrawModel({
      company,
      agent,
      shop,
      playerId,
      date: getDate(),
      time: getTime(),
      amount,
      code,
    });

    const result = await withdraw.save();

    // 5. Notify via Telegram
    const text = `🚨 Withdrawal Request
    
📞 Phone: ${player_data.phone || 'N/A'}
💳 CBE: ${player_data?.CBEaccount || 'N/A'}
💰 Balance: ${currentBalance} BR
📉 Withdraw Amount: ${amount} BR
🔑 Code: ${code}`;

    // Note: It's safer to not await the notification to speed up the HTTP response
    sendMessageToUser(agent_data?.telegramId, text);

    res.status(201).json({
      message: 'Withdrawal created successfully',
      data: result,
    });

  } catch (error) {
    console.error('Error during withdrawal process:', error);
    res.status(500).json({
      message: 'An error occurred during the withdrawal process',
      error: error.message,
    });
  }
};


const updatePlayerWithCardMatch = async (req, res, next) => {
  const { agent, vouture, playerId } = req.body;
  const maxRetries = 3; // Maximum number of retries
  let retryCount = 0;
  console.log(agent, vouture, playerId)
  const runTransactionWithRetry = async () => {
    const session = await mongoose.startSession();
    session.startTransaction();

    try {

      // Find the card by agent and vouture, ensuring it's not already used
      const existingCard = await CardModel.findOne({ agent, voiture:vouture }).session(session);

      if (!existingCard) {
        await session.abortTransaction();
        return res.status(404).json({
          message: 'No matching card found.'
        });
      }

      const moneyAmount = Number(existingCard.money);
      if (isNaN(moneyAmount)) {
        await session.abortTransaction();
        return res.status(400).json({ error: "Invalid money value in card" });
      }

      // Check if player exists
      const playerData = await PlayerModel.findOne({ _id: playerId }).session(session);

      if (!playerData) {
        await session.abortTransaction();
        return res.status(404).json({
          message: 'Player not found for the given ID.'
        });
      }

      const cashierData = await CashierModel.findOne({company:existingCard.company,agent:existingCard.agent, userName: existingCard.cashier }).session(session);
        if (!cashierData) {
           await session.abortTransaction();  // Abort the transaction if the cashier is not found
           return res.status(404).json({ error: 'Cashier not found.' });
        }

      const agentKey = `money.0.${agent}`;
      const currentBalance = Number(playerData?.money?.[0]?.[agent] || 0);
      const newBalance = currentBalance + Number(moneyAmount || 0);
      const updatedPlayer = await PlayerModel.findOneAndUpdate(
        { _id: playerId },
        {
          $set: { [agentKey]: newBalance },
          $push: {
            transaction: {
              $each: [{
                company: existingCard.company,
                agent: existingCard.agent,
                shop: existingCard.shop,
                cashier: existingCard.cashier,
                money: moneyAmount,
                prevBalance: currentBalance,
                balance: newBalance,
                date: getDate(),
                time: getTime(),
                state: "deposit",
              }],
              $slice: -30,
            },
          },
        },
        { new: true, session }
      );

      const setOnInsertFields = {
        company: playerData.company,
        tickets: 0,
        Stake: 0,
        Date: getDate(),
        PayoutAmount: 0,
        PayoutCount: 0,
        UnclaimedAmount: 0,
        UnclaimedCount: 0,
        RevokedAmount: 0,
        RevokedCount: 0,
        priorDayTicket: 0,
        state: "Normal",
        withdrawal: 0,
        limit: cashierData.limit
      };

      await PlayerportModel.findOneAndUpdate(
        {company:playerData.company, agent:playerData.agent,player:updatedPlayer.phone, Date: getDate()  },
        {
          $inc: {
            card: moneyAmount,
          },
          $setOnInsert: setOnInsertFields
        },
        { new: true, upsert: true, session, setDefaultsOnInsert: true }
      );

      if (!updatedPlayer) {
        await session.abortTransaction();
        return res.status(404).json({
          message: 'Player not found for the given ID.'
        });
      }

      // Delete the card after updating the player
      await CardModel.deleteOne({ _id: existingCard._id }, { session });

      // Commit the transaction
      await session.commitTransaction();

      return res.status(200).json({
        message: 'Player updated successfully, and card deleted.',
        data: updatedPlayer
      });

    } catch (error) {
      // Retry the transaction if a TransientTransactionError occurs
      if (error.hasOwnProperty('errorLabels') && error.errorLabels.includes('TransientTransactionError') && retryCount < maxRetries) {
        console.error(`TransientTransactionError occurred, retrying transaction (${retryCount + 1}/${maxRetries})...`);
        retryCount++;
        await session.abortTransaction(); // Abort the current transaction before retrying
        await new Promise(resolve => setTimeout(resolve, Math.pow(2, retryCount) * 1000)); // Exponential backoff
        return runTransactionWithRetry(); // Retry the transaction
      } else {
        console.error('Error updating player or deleting card:', error);

        await session.abortTransaction();
        return res.status(500).json({
          message: 'An error occurred during the player update or card delete operation',
          error: error.message
        });
      }
    } finally {
      session.endSession();
    }
  };

  // Run the transaction with retry logic
  return runTransactionWithRetry();
};



const floatingCard = async (req, res, next) => {
  const session = await mongoose.startSession();  // Start a new MongoDB session
  session.startTransaction();  // Start a transaction

  // Destructuring the request body
  const {
    company,
    agent,
    shop,
    cashier,
    voiture,
    money
  } = req.body;

  if (!company || !agent || !shop || !cashier || !voiture || !money) {
    await session.abortTransaction();  // Abort the transaction if required fields are missing
    return res.status(400).json({
      message: 'Missing required fields.'
    });
  }

  try {
    // Check if the combination of shop and voiture already exists
    const existingCard = await CardModel.findOne({ company, agent, shop, voiture }).session(session);
    if (existingCard) {
      await session.abortTransaction();  // Abort the transaction if voiture already exists
      return res.status(400).json({
        message: 'The voiture number already exists.',
        data: existingCard
      });
    }

    // Create a new instance of CardModel
    const ticket = new CardModel({
      company,
      agent,
      shop,
      cashier,
      date: getDate(),
      time: getTime(),
      money,
      voiture
    });

    // Save the ticket to the database
    const result = await ticket.save({ session });

    // Common query fields for cashier report
    const query = {
      company,
      agent,
      Date: getDate()
    };

    // Increment fields for both models
    const incFields = {
      card: money,
      cardCount: 1,
      GGR: money,
      NetBalance: money,
      currentLimit: money
    };

    // Find the cashier report to check the limit
    let cashierReport = await CashierReportModel.findOne({ ...query, shop, Cashier: cashier }).session(session);

    if (cashierReport) {
      // Validate the current limit
      const limitExceeded = (cashierReport.currentLimit || 0) + money >= cashierReport.limit;
      if (limitExceeded) {
        await session.abortTransaction();  // Abort the transaction if the cashier exceeds the limit
        return res.status(401).json({
          error: 'The cashier has exceeded the limit.'
        });
      }

      // Update the cashier report
      cashierReport = await CashierReportModel.findOneAndUpdate(
        { ...query, shop, Cashier: cashier },
        { $inc: incFields },
        { new: true, session }
      );
      
    } else {
      // Create a new cashier report if it does not exist
      const cashierData = await CashierModel.findOne({ userName: cashier }).session(session);
      if (!cashierData) {
        await session.abortTransaction();  // Abort the transaction if the cashier is not found
        return res.status(404).json({ error: 'Cashier not found.' });
      }

      const setOnInsertFields = {
        withdrawal: 0,
        tickets: 0,
        Stake: 0,
        Date: getDate(),
        PayoutAmount: 0,
        PayoutCount: 0,
        UnclaimedAmount: 0,
        UnclaimedCount: 0,
        RevokedAmount: 0,
        RevokedCount: 0,
        priorDayTicket: 0,
        state: "Normal",
        limit: cashierData.limit
      };

      cashierReport = await CashierReportModel.findOneAndUpdate(
        { ...query, shop, Cashier: cashier },
        {
          $inc: incFields,
          $setOnInsert: setOnInsertFields
        },
        {
          new: true,
          upsert: true,
          setDefaultsOnInsert: true,
          session
        }
      );
    }

    // If everything is successful, commit the transaction
    await session.commitTransaction();

    // Send a success response back to the client
    return res.status(201).json({
      message: 'Card created successfully',
      data: result
    });

  } catch (error) {
    // Abort the transaction in case of an error
    await session.abortTransaction();

    console.error('Error processing floating card:', error);
    if (!res.headersSent) {
      return res.status(500).json({
        message: 'An error occurred while creating the card',
        error: error.message
      });
    }

  } finally {
    // Always end the session, even if an error occurs
    session.endSession();
  }
};




  const playerRegistration = async (req, res, next) => {
    try {
      const { phone, password, agent } = req.body;
  
      // Check if agent and player already exist in parallel
      const [agentData, existingPlayer] = await Promise.all([
        AdminModel.findOne({ username: agent, access: 'Agent' }),
        PlayerModel.findOne({ phone })
      ]);
  
      // Handle missing agent
      if (!agentData) {
        return res.status(400).json({ error: "Incorrect Agent username..!" });
      }

      if (!["Agent","Manager"].includes(agentData.access)) {
        //console.log("Agent not found" )
        return res.status(404).send({ error: "Incorrect Agent username..." });          
      }
  
      // Handle existing player
      if (existingPlayer) {
        return res.status(400).json({ error: "Please use a unique phone number" });
      }

      const money = [{}]
      money[0][agent] = 0
  
      // Hash the password
      const hashedPassword = await bcrypt.hash(password, '$2a$10$CwTycUXWue0Thq9StjUM0u');
  
      // Create a new player
      const player = new PlayerModel({
        company: agentData.company,
        agent,
        agentlist:[agent],
        shop: agentData.shop,
        phone: phone || "",
        password: hashedPassword,
        log: [],
        money: money,
        transaction: [],
        tempToken: "",
        coin: 0,
        status: 'Active',
      });
  
      // Save the player and create JWT token
      const user = await player.save();

      if (!process.env.JWT_SECRET) {
        console.error("[auth] playerRegistration failed: JWT_SECRET missing");
        return res.status(500).json({ error: "Server auth not configured" });
      }

      const token = jwt.sign(
        {
          sub: String(user._id),
          userId: user._id,
          company: user.company,

          // existing
          agent: user.agent,
          agentlist: user.agentlist,
          phone: user.phone,

          // NEW: compat for Aviator WS normalizeAuthPayload()
          username: user.agent,
          player: user.phone,

          typ: "player",
        },
        process.env.JWT_SECRET,
        { expiresIn: JWT_EXPIRES_IN }
      );
  
      // Send the success response
      return res.status(200).json({
        msg: "Login successful",
        userId: user._id,
        company: user.company,
        agent: user.agent,
        log: user.log,
        money: user.money,
        transaction: user.transaction,
        tempToken: user.tempToken,
        coin: user.coin,
        status: user.status,
        phone: user.phone,
        token,
      });
    } catch (error) {
      console.error("[auth] playerRegistration error:", error?.message || error);
      return res.status(500).json({ error: "Registration error" });
    }
  };
  


const playerLogin = async (req, res) => {
  const { phone, password } = req.body;

  try {
      // Find the player by phone and agent
      const user = await PlayerModel.findOne({ phone });
      if (!user) {
          return res.status(404).send({ error: "User not found" });
      }

      // Compare the provided password with the stored hashed password
      const passwordCheck = await bcrypt.compare(password, user.password);
      if (!passwordCheck) {
          return res.status(405).send({ error: "Incorrect password" });
      }

      if (!process.env.JWT_SECRET) {
        console.error("[auth] playerLogin failed: JWT_SECRET missing");
        return res.status(500).send({ error: "Server auth not configured" });
      }

      // Create a JWT token
      const token = jwt.sign(
          {
              sub: String(user._id),
              userId: user._id,
              company: user.company,

              // existing
              agent: user.agent,
              agentlist: user.agentlist,
              phone: user.phone,

              // NEW: compat for Aviator WS normalizeAuthPayload()
              username: user.agent,
              player: user.phone,

              typ: "player",
          },
          process.env.JWT_SECRET,
          { expiresIn: JWT_EXPIRES_IN }
      );

      // Send the success response with the token and user details
      return res.status(200).send({
          msg: "Login successful",
          userId: user._id,
          company: user.company,
          agent: user.agent,
          agentlist: user.agentlist,
          shop: user.shop,
          log: user.log,
          money: user.money,
          transaction: user.transaction,
          tempToken: user.tempToken,
          coin: user.coin,
          status: user.status,
          phone: user.phone,
          token,
      });

  } catch (error) {
      console.error("[auth] playerLogin error:", error?.message || error);
      return res.status(500).send({ error: "Internal server error" });
  }
};


 
 const  getLast10Cards = async (req, res) => {
      try {
        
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
        if (shop !== "") query.shop = shop;
        if (cashier !== "") query.cashier = cashier;

        const tickets = await CardModel.find(query).skip(pageNumber).limit(10).sort({ "createdAt":  -1 });
      
        const count = await CardModel.countDocuments(query);
      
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

    const getWithdrawals = async (req, res) => {
      try {
        const { code } = req.query;

        // Return early if code is not provided
        if (!code) {
          return res.status(400).json({ error: "Code is required" });
        }
    
        // Find the withdrawal by code
        const withdraw = await WithdrawModel.findOne({ code });
    
        // If withdrawal is not found, return a 404 error
        if (!withdraw) {
          return res.status(404).json({ error: "Withdrawal not found" });
        }
    
        // Find the player associated with the withdrawal
        const player = await PlayerModel.findById(withdraw.playerId);
    
        // Return the withdrawal and player data
        return res.status(200).json({ withdraw, player });
      } catch (error) {
        // Log and return internal server error
        console.error("Error:", error);
        return res.status(500).json({ error: "Internal Server Error" });
      }
    };
    
     
    const AcceptWithdrawal = async (req, res, next) => {
      const {
        company,
        agent,      // This should be the key (e.g., 'agent1', 'agent2')
        shop,
        cashier,
        playerId,   // Assuming you have a playerId field to identify the player
        code
      } = req.body;
    
      // Validate input
      if (!company || !agent || !shop || !cashier || !playerId || !code) {
        return res.status(400).json({ message: 'Missing required fields.' });
      }
    
      // Start a MongoDB session for transaction handling
      const session = await mongoose.startSession();
      session.startTransaction();
    
      try {
        // Check if the combination of shop and vouture exists in the WithdrawModel
        const existingCard = await WithdrawModel.findOne({ company, agent, code }).session(session);
    
        if (!existingCard) {
          await session.abortTransaction();  // Abort transaction if card doesn't exist
          return res.status(404).json({
            message: 'No matching card found for the given code.'
          });
        }
    
        // Check if the player has enough money for this agent
        const player = await PlayerModel.findById(playerId).session(session);
        if (!player) {
          await session.abortTransaction();  // Abort transaction if player not found
          return res.status(404).json({
            message: 'Player not found for the given ID.'
          });
        }
    
        const agentBalance = player.money?.[0]?.[agent]; // Access the agent's money in the player's document
    
        // If agentBalance is undefined or less than the withdrawal amount, return an error
        if (!agentBalance || agentBalance < existingCard.amount) {
          await session.abortTransaction();  // Abort transaction if insufficient funds
          return res.status(400).json({
            message: 'Not enough money in the account for this agent.'
          });
        }
    
        // Update the player's money for the specific agent and transaction history
        const agentKey = `money.0.${agent}`;
        const delta = -Number(existingCard.amount || 0);
        const currentBalance = Number(player?.money?.[0]?.[agent] || 0);
        const newBalance = currentBalance + delta;
        const updatedPlayer = await PlayerModel.findOneAndUpdate(
          { _id: playerId },
          {
            $set: { [agentKey]: newBalance },
            $push: {
              transaction: {
                $each: [{
                  company: existingCard.company,
                  agent: existingCard.agent,
                  shop: shop,
                  cashier: cashier,
                  money: Number(existingCard.amount || 0),
                  prevBalance: currentBalance,
                  balance: newBalance,
                  date: getDate(),
                  time: getTime(),
                  state: "Withdraw",
                }],
                $slice: -30,
              },
            },
          },
          { new: true, session }
        );
    
        if (!updatedPlayer) {
          await session.abortTransaction();  // Abort transaction if player not found
          return res.status(404).json({
            message: 'Player not found for the given ID.'
          });
        }
    
        // Define common query fields for report models
        const query = { 
          company, 
          agent, 
          Date: getDate()
        };
    
        // Increment fields for reports
        const incFields = {
          withdrawal: existingCard.amount,
          NetBalance: -existingCard.amount,
          GGR: -existingCard.amount,
          currentLimit: -existingCard.amount
        };
    
        const cashierData = await CashierModel.findOne({ userName: cashier }).session(session);
        if (!cashierData) {
          await session.abortTransaction();  // Abort the transaction if the cashier is not found
          return res.status(404).json({ error: 'Cashier not found.' });
        }
    
        // Fields to set on insert if the document does not exist
        const setOnInsertFields = {
          tickets: 0,
          Stake: 0,
          Date: getDate(),
          PayoutAmount: 0,
          PayoutCount: 0,
          UnclaimedAmount: 0,
          UnclaimedCount: 0,
          RevokedAmount: 0,
          RevokedCount: 0,
          priorDayTicket: 0,
          state: "Normal",
          card: 0,
          limit: cashierData.limit
        };
    
        // Update CashierReportModel
        await CashierReportModel.findOneAndUpdate(
          { ...query, shop, Cashier: cashier, Date: getDate() },
          {
            $inc: incFields,
            $setOnInsert: setOnInsertFields
          },
          { new: true, upsert: true, session, setDefaultsOnInsert: true }
        );

        await PlayerportModel.findOneAndUpdate(
          { ...query,player:updatedPlayer.phone },
          {
            $inc: incFields,
            $setOnInsert: setOnInsertFields
          },
          { new: true, upsert: true, session, setDefaultsOnInsert: true }
        );
    
        // Delete the card document after updating the player and reports
        await WithdrawModel.deleteOne({ _id: existingCard._id }, { session });
    
        // Commit the transaction if all operations succeeded
        await session.commitTransaction();
    
        return res.status(200).json({
          message: 'Player updated successfully, and card deleted',
          data: updatedPlayer
        });
    
      } catch (error) {
        // Handle any errors during the operation
        console.error('Error updating player or deleting card:', error);
    
        // Abort the transaction in case of any error
        await session.abortTransaction();
    
        return res.status(500).json({
          message: 'An error occurred during the player update or card delete operation',
          error: error.message
        });
    
      } finally {
        // End the session after the transaction is complete or aborted
        session.endSession();
      }
    };
    
    

    const getReedemedPlayerTicket = async (req, res, next) => {
        const {agent, game, player } = req.query;
      
        // Check if all required parameters are present
        if (!agent ) {
          return res.status(400).json({ error: "All Agent  are required." });
        }

        if (!player) {
          return res.status(400).json({ error: "All player  are required." });
        }
      
        try {
          // Prepare the filter with required parameters
          const currentDate = getDate();
          const filter = {
            agent,
            player,
            //gameID: (KenoDraw - 1).toString(), // Assuming KenoDraw is defined elsewhere
            Date: currentDate, // Assuming getDate() returns the current date
            game: game?game:"Keno"
          };
      
          // Find all tickets matching the filter
          const tickets = await TicketModel.find(filter);
      
          if (tickets.length === 0) {
            return res.status(200).send([]); // If no tickets found, return an empty array
          }
    
      
          // Return the filtered tickets
          return res.status(200).send(tickets);
        } catch (error) {
          // Handle any errors
          return next(error);
        }
      };

      const getAnimatedPlayerTicket = async (req, res, next) => {
        const { company, agent, player,draw ,game} = req.query;
      
        // Check if all required parameters are present
        if (!company || !agent || !player|| !draw ) {
          return res.status(400).json({ error: "All parameters (company, agent, player) are required." });
        }
      
        try {
          // Prepare the filter with required parameters
          const currentDate = getDate();
          const filter = {
            company,
            agent,
            player,
            gameID: draw.toString(), // Assuming KenoDraw is defined elsewhere
            Date: currentDate, // Assuming getDate() returns the current date
            game:  game?game:"Keno",
            canceledBy: "",
            redeemedBy:"",
            //Win: { $size: 0 }
          };
      
          // Find all tickets matching the filter
          const tickets = await TicketModel.find(filter);
          //console.log(`tickets = ${JSON.stringify(tickets)}`)
      
          if (tickets.length === 0) {
            return res.status(200).send([]); // If no tickets found, return an empty array
          }
    
      
          // Return the filtered tickets
          return res.status(200).send(tickets);
        } catch (error) {
          // Handle any errors
          return next(error);
        }
      };



const processTicket = async (req, res) => {
  let session;
  try {
    const {
      shopName,
      casher = null,
      game,
      type,
      data,
      stake,
      bet,
      company,
      agent,
      player = null,
      order = null,
    } = req.body;

    // === 1️⃣ Validate Inputs ===
    if (!company || !agent || !player || !game || !stake || !bet || !data) {
      return res.status(400).json({
        error: "All parameters (company, agent, player, game, stake, and bet) are required.",
      });
    }

    const totalDataStake = data.reduce((total, item) => total + item.stake, 0);
    if (totalDataStake !== stake) {
      return res.status(400).json({ error: "Invalid ticket stake mismatch" });
    }

    const serverTime = getDate();

    // ✅ Detect if running on replica set
    const isReplicaSet =
      mongoose.connection.readyState === 1 &&
      mongoose.connection?.client?.topology?.s?.replicaSet !== undefined;

    // === 2️⃣ Determine gameID properly ===
    let gameID;
    if (game === "Keno") gameID = KenoDraw;
    else if (game === "Keno3") gameID = KenoDraw3;
    else gameID = SpinDraw;

    // ==============================================
    // ✅ REPLICA SET MODE — use transaction
    // ==============================================
    if (isReplicaSet) {
      session = await mongoose.startSession();
      session.startTransaction();

      const updatePlayer = await PlayerModel.findOneAndUpdate(
        { company, agent, phone: player, [`money.0.${agent}`]: { $gte: stake } },
        { $inc: { [`money.0.${agent}`]: -stake } },
        { session, projection: { money: 1 }, new: true }
      );

      if (!updatePlayer) {
        await session.abortTransaction();
        session.endSession();
        return res.status(405).json({ error: "Not enough money for this agent" });
      }

      const ticketData = {
        company,
        agent,
        gameID,
        player,
        game,
        type,
        shopName,
        placedBy: casher,
        Date: serverTime,
        placedOn: `${serverTime} ${getTime()}`,
        canceledBy: "",
        redeemedBy: "",
        stake,
        bet,
        Payout: 0,
        Unclaimed: 0,
        Revoked: 0,
        TotalWin: 0,
        order,
        Win: [],
        data,
      };

      const [savedTicket] = await Promise.all([
        new TicketModel(ticketData).save({ session }),
        PlayerportModel.findOneAndUpdate(
          { company, agent, player, Date: serverTime },
          {
            $inc: { tickets: 1, Stake: stake, GGR: stake, NetBalance: stake },
            $setOnInsert: {
              PayoutAmount: 0,
              card: 0,
              withdrawal: 0,
              PayoutCount: 0,
              UnclaimedAmount: 0,
              UnclaimedCount: 0,
              RevokedAmount: 0,
              RevokedCount: 0,
              priorDayTicket: 0,
              state: "Normal",
            },
          },
          { new: true, upsert: true, session }
        ),
      ]);

      await session.commitTransaction();
      session.endSession();

      await PlayerModel.updateOne(
        { company, agent, phone: player },
        {
          $push: {
            transaction: {
              $each: [{
                company,
                agent,
                shop: shopName || "",
                cashier: casher,
                money: stake,
                prevBalance: (Number(updatePlayer?.money?.[0]?.[agent] || 0) + Number(stake || 0)),
                balance: Number(updatePlayer?.money?.[0]?.[agent] || 0),
                date: getDate(),
                time: getTime(),
                state: "ticket",
                game,
                ticketId: savedTicket._id,
              }],
              $slice: -30,
            },
          },
        }
      );

      return res.status(201).json({
        _id: savedTicket._id,
        gameID: savedTicket.gameID,
        playerData: updatePlayer,
        transactional: true,
      });
    }

    // ==============================================
    // ⚙️ STANDALONE MODE — no transaction
    // ==============================================
    console.warn("⚠️ MongoDB not running as replica set — skipping transaction mode.");

    const updatePlayer = await PlayerModel.findOneAndUpdate(
      { company, agent, phone: player, [`money.0.${agent}`]: { $gte: stake } },
      { $inc: { [`money.0.${agent}`]: -stake } },
      { projection: { money: 1 }, new: true }
    );

    if (!updatePlayer) {
      return res.status(405).json({ error: "Not enough money for this agent" });
    }

    const ticketData = {
      company,
      agent,
      gameID,
      player,
      game,
      type,
      shopName,
      placedBy: casher,
      Date: serverTime,
      placedOn: `${serverTime} ${getTime()}`,
      canceledBy: "",
      redeemedBy: "",
      stake,
      bet,
      Payout: 0,
      Unclaimed: 0,
      Revoked: 0,
      TotalWin: 0,
      order,
      Win: [],
      data,
    };

    const [savedTicket] = await Promise.all([
      new TicketModel(ticketData).save(),
      PlayerportModel.findOneAndUpdate(
        { company, agent, player, Date: serverTime },
        {
          $inc: { tickets: 1, Stake: stake, GGR: stake, NetBalance: stake },
          $setOnInsert: {
            PayoutAmount: 0,
            card: 0,
            withdrawal: 0,
            PayoutCount: 0,
            UnclaimedAmount: 0,
            UnclaimedCount: 0,
            RevokedAmount: 0,
            RevokedCount: 0,
            priorDayTicket: 0,
            state: "Normal",
          },
        },
        { new: true, upsert: true }
      ),
    ]);

    await PlayerModel.updateOne(
      { company, agent, phone: player },
      {
        $push: {
          transaction: {
            $each: [{
              company,
              agent,
              shop: shopName || "",
              cashier: casher,
              money: stake,
              prevBalance: (Number(updatePlayer?.money?.[0]?.[agent] || 0) + Number(stake || 0)),
              balance: Number(updatePlayer?.money?.[0]?.[agent] || 0),
              date: getDate(),
              time: getTime(),
              state: "ticket",
              game,
              ticketId: savedTicket._id,
            }],
            $slice: -30,
          },
        },
      }
    );

    res.status(201).json({
      _id: savedTicket._id,
      gameID: savedTicket.gameID,
      playerData: updatePlayer,
      transactional: false,
    });
  } catch (error) {
    if (session) {
      try {
        await session.abortTransaction();
        session.endSession();
      } catch (_) {}
    }
    console.error("❌ Error processing ticket:", error);
    res.status(500).json({ error: "Unable to process ticket", details: error.message });
  }
};

      
      
const getOnlineJackpotNum = async (req, res) => {
        try {
            const company = req.query.company;
            const Agent = req.query.Agent;
            const gameType = req.query.gameType;
            const player = req.query.player
    
            const agentQuery = {
                username: Agent,
                $or: [{ access: "Agent" }, { access: "Manager" }]
            };
    
            const result = await AdminModel.findOne(agentQuery);
            const playerData = await PlayerModel.findOne({agent:Agent, phone:player});
    
            if (result) {
               if (gameType === "keno" && IsJackpotReady) {
                    if (KenoActiveAgents.hasOwnProperty(Agent)) {
                        return res.status(201).send({ JackpotNum: KenoActiveAgents[Agent], draw: KenoDraw,playerData, oddType:result.odd});
                    } else {
                        return res.status(201).send({ JackpotNum: KenoActiveAgents["NoTicket"], draw: KenoDraw, playerData, oddType:result.odd});
                    }
                }if (gameType === "keno3" && IsJackpotReady3) {
                    if (KenoActiveAgents3.hasOwnProperty(Agent)) {
                        return res.status(201).send({ JackpotNum: KenoActiveAgents3[Agent], draw: KenoDraw3,playerData, oddType:result.odd});
                    } else {
                        return res.status(201).send({ JackpotNum: KenoActiveAgents3["NoTicket"], draw: KenoDraw3, playerData, oddType:result.odd});
                    }
                }else if(gameType === "spin" && IsSpinReady){ // gameType === "SPIN"
                    const frequency = await eventModel.aggregate([
                        {
                            $match: {
                                $and: [
                                    { $or: [{ agent: Agent }, { agent: "NoTicket" }] },
                                    { gameType: "SPIN" }
                                ]
                            }
                        },
                        { $sort: { updatedAt: -1 } },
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
    
                    if (SpinActiveAgents.hasOwnProperty(Agent)) {
                        return res.status(201).send({ JackpotNum: SpinActiveAgents[Agent], Frequency: frequency ,playerData, oddType:result.odd, draw: SpinDraw});
                    } else {
                        return res.status(201).send({ JackpotNum: SpinActiveAgents["NoTicket"], Frequency: frequency,playerData, oddType:result.odd, draw: SpinDraw});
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
    const selectAgent = async (req, res) => {
      const { agent, phone } = req.body;

      try {
        // --- 1) token required + verify ---
        const normalizeTokenString = (raw) => {
          if (raw == null) return null;
          let t = String(raw).trim();
          if (!t) return null;
          if (t.startsWith('"') && t.endsWith('"') && t.length > 2) t = t.slice(1, -1).trim();
          const m = t.match(/^Bearer\s+(.+)$/i);
          if (m && m[1]) t = m[1].trim();
          return t || null;
        };

        const headerAuth = req.headers?.authorization || req.headers?.Authorization;
        const incomingToken =
          normalizeTokenString(req.body?.token) ||
          normalizeTokenString(headerAuth);

        if (!incomingToken) {
          return res.status(401).json({ error: "Unauthorized: token required" });
        }
        if (!process.env.JWT_SECRET) {
          console.error("[auth] selectAgent failed: JWT_SECRET missing");
          return res.status(500).json({ error: "Server auth not configured" });
        }

        let payload;
        try {
          payload = jwt.verify(incomingToken, process.env.JWT_SECRET, { algorithms: ["HS256"] });
        } catch (e) {
          return res.status(401).json({ error: "Unauthorized: invalid/expired token" });
        }

        // ensure token belongs to same player/phone
        const tokenPhone = String(payload?.phone ?? payload?.player ?? "");
        if (!tokenPhone || String(phone || "") !== tokenPhone) {
          return res.status(403).json({ error: "Forbidden: identity mismatch" });
        }

        // --- 2) validate inputs ---
        if (!agent) return res.status(400).json({ error: "Agent  required." });
        if (!phone) return res.status(400).json({ error: "All phone number  required." });

        // --- 3) validate agent ---
        const user = await AdminModel.findOne({ username: agent });
        if (!user) return res.status(404).send({ error: "Agent not found" });
        if (!["Agent", "Manager"].includes(user.access)) {
          return res.status(404).send({ error: "Incorrect access level..." });
        }

        // --- 4) load player (by phone) ---
        const playerData = await PlayerModel.findOne({ phone: phone });
        if (!playerData) return res.status(404).send({ error: "Wrong data provided... try again" });

        // --- 5) ensure agentlist + money structure ---
        let agentList = playerData.agentlist || [];
        let money = playerData.money || [];

        if (!Array.isArray(money) || money.length === 0 || !money[0] || typeof money[0] !== "object") {
          money = [{}];
        }
        // normalize money values to numbers
        Object.keys(money[0]).forEach((key) => {
          const raw = money[0][key];
          const num = Number(raw);
          money[0][key] = Number.isFinite(num) ? num : 0;
        });
        if (!agentList.includes(agent)) agentList.push(agent);
        if (!Object.prototype.hasOwnProperty.call(money[0], agent) || money[0][agent] == null) {
          money[0][agent] = 0;
        }

        // --- 6) update player + RETURN WITHOUT password ---
        const agentProfile = await PlayerModel.findOneAndUpdate(
          { phone: phone },
          {
            $set: {
              company: user.company,
              agent: agent,
              agentlist: agentList,
              money: money,
              brand: user.brand,
              color: user.color,
            },
          },
          { new: true, projection: { password: 0, __v: 0 } }
        );

        // --- 7) mint new token with newly selected agent ---
        const newToken = jwt.sign(
          {
            sub: String(agentProfile._id),
            userId: agentProfile._id,
            company: agentProfile.company,

            agent: agentProfile.agent,
            agentlist: agentProfile.agentlist,
            phone: agentProfile.phone,

            brand: agentProfile.brand,
            color: agentProfile.color,

            // WS compat (normalizeAuthPayload)
            username: agentProfile.agent,
            player: agentProfile.phone,

            typ: "player",
          },
          process.env.JWT_SECRET,
          { expiresIn: JWT_EXPIRES_IN }
        );

        return res.status(200).send({
          message: "Agent updated successfully",
          agentProfile,
          token: newToken,
        });
      } catch (error) {
        console.error("Error:", error);
        return res.status(500).send({ error: "Fetching Error" });
      }
    };
    
    const updateUserAccount = async (req, res) => {
      const session = await mongoose.startSession();
      session.startTransaction();
    
      try {
        const { phone, amount, agent, shop, cashier, company } = req.query;
        const missingParams = ['phone', 'amount', 'agent', 'shop', 'cashier', 'company'].filter(p => !req.query[p]);
        if (missingParams.length) {
          return res.status(400).json({ error: `Missing required parameters: ${missingParams.join(', ')}` });
        }
    
        const money = parseInt(amount);
        if (isNaN(money)) {
          return res.status(400).json({ error: "Invalid amount" });
        }
        const transactionState = money >= 0 ? "deposit" : "withdraw";
        const transactionAmount = Math.abs(money);
        // Common query fields for cashier report
        const query = {
           company,
           agent,
           Date: getDate()
        };


        let cashierReport = await CashierReportModel.findOne({ ...query, shop, Cashier: cashier }).session(session);

        if (cashierReport) {
            // Validate the current limit
            const limitExceeded = (cashierReport.currentLimit || 0) + money >= cashierReport.limit;
            if (limitExceeded) {
                 await session.abortTransaction();  // Abort the transaction if the cashier exceeds the limit
                 return res.status(401).json({
                        error: 'The cashier has exceeded the limit.'
                  });
             }
         }
        
    
        // Update player account
        const agentKey = `money.0.${agent}`;
        const playerDoc = await PlayerModel.findOne({ phone, agentlist: { $in: [agent] } }).session(session);
        if (!playerDoc) {
          await session.abortTransaction();
          return res.status(404).json({ message: 'Player not found for the given ID.' });
        }

        const currentBalance = Number(playerDoc?.money?.[0]?.[agent] || 0);
        const newBalance = currentBalance + Number(money || 0);

        const updatedPlayer = await PlayerModel.findOneAndUpdate(
          { phone, agentlist: { $in: [agent] } },
          {
            $set: { [agentKey]: newBalance },
            $push: {
              transaction: {
                $each: [{
                  company,
                  agent,
                  shop,
                  cashier,
                  money: transactionAmount,
                  prevBalance: currentBalance,
                  balance: newBalance,
                  date: getDate(),
                  time: getTime(),
                  state: transactionState,
                }],
                $slice: -30,
              },
            },
          },
          { new: true, session }
        );
    
        if (!updatedPlayer) {
          await session.abortTransaction();
          return res.status(404).json({ message: 'Player not found for the given ID.' });
        }
    
        const cashierData = await CashierModel.findOne({company, agent, userName: cashier }).session(session);
        if (!cashierData) {
          await session.abortTransaction();
          return res.status(404).json({ error: 'Cashier not found.' });
        }
    
        // Fields to set on insert if the document does not exist
        const setOnInsertFields = {
          company: company,
          tickets: 0,
          Stake: 0,
          Date: getDate(),
          PayoutAmount: 0,
          PayoutCount: 0,
          UnclaimedAmount: 0,
          UnclaimedCount: 0,
          RevokedAmount: 0,
          RevokedCount: 0,
          priorDayTicket: 0,
          state: "Normal",
          withdrawal: 0,
          limit: cashierData.limit
        };
    
        // Update CashierReportModel
        await CashierReportModel.findOneAndUpdate(
          {company, agent, shop, Cashier: cashier, Date: getDate() },
          {
            $inc: {
              card: money,
              NetBalance: money,
              GGR: money,
              currentLimit: money
            },
            $setOnInsert: setOnInsertFields
          },
          { new: true, upsert: true, session, setDefaultsOnInsert: true }
        );

        await PlayerportModel.findOneAndUpdate(
          {company, agent,player:phone, Date: getDate()  },
          {
            $inc: {
              card: money,
            },
            $setOnInsert: setOnInsertFields
          },
          { new: true, upsert: true, session, setDefaultsOnInsert: true }
        );
    
        await session.commitTransaction();
        return res.status(201).json({ message: "User account updated successfully"});
        
    
      } catch (error) {
        await session.abortTransaction();
        console.error("Transaction aborted due to error:", error);
        return res.status(500).json({ error: "Internal Server Error" });
      } finally {
        session.endSession();
      }
    };
    
    
    const AcceptPlayerWithdrawal = async (req, res, next) => {
      const {
        company,
        agent,  
        cashier,    // This should be the key (e.g., 'agent1', 'agent2')
        code
      } = req.query;
    
      // Validate input
      if (!company || !agent || !code || !cashier) {
        return res.status(400).json({ message: 'Missing required fields.' });
      }
    
      // Start a MongoDB session for transaction handling
      const session = await mongoose.startSession();
      session.startTransaction();
    
      try {
        // Check if the combination of shop and vouture exists in the WithdrawModel
        const existingCard = await WithdrawModel.findOne({ agent, code }).session(session);
    
        if (!existingCard) {
          await session.abortTransaction();  // Abort transaction if card doesn't exist
          return res.status(404).json({
            message: 'No matching card found for the given code.'
          });
        }

         // Check if the player has enough money for this agent
         const player = await PlayerModel.findById(existingCard.playerId).session(session);
         if (!player) {
           await session.abortTransaction();  // Abort transaction if player not found
           return res.status(404).json({
             message: 'Player not found for the given ID.'
           });
         }

         const agentBalance = player.money?.[0]?.[agent]; // Access the agent's money in the player's document

         // If agentBalance is undefined or less than the withdrawal amount, return an error
        if (!agentBalance || agentBalance < existingCard.amount) {
          await session.abortTransaction();  // Abort transaction if insufficient funds
          return res.status(400).json({
            message: 'Not enough money in the account for this agent.'
          });
        }
    
        // Construct the dynamic field name for the agent (e.g., money.0.agent1, money.0.agent2)
        const agentKey = `money.0.${agent}`;  // Assume the money is in an array and you're updating the first object in that array.
    
        // Update the player's money for the specific agent and transaction history
        const delta = -Number(existingCard.amount || 0);
        const playerDoc = await PlayerModel.findById(existingCard.playerId).session(session);
        const currentBalance = Number(playerDoc?.money?.[0]?.[agent] || 0);
        const newBalance = currentBalance + delta;
        const updatedPlayer = await PlayerModel.findOneAndUpdate(
          { _id: existingCard.playerId },
          {
            $set: { [agentKey]: newBalance },
            $push: {
              transaction: {
                $each: [{
                  company: existingCard.company,
                  agent: existingCard.agent,
                  cashier: cashier,
                  money: Number(existingCard.amount || 0),
                  prevBalance: currentBalance,
                  balance: newBalance,
                  date: getDate(),
                  time: getTime(),
                  state: "Withdraw",
                }],
                $slice: -30,
              },
            },
          },
          { new: true, session }
        );
    
        if (!updatedPlayer) {
          await session.abortTransaction();  // Abort transaction if player not found
          return res.status(404).json({
            message: 'Player not found for the given ID.'
          });
        }
    
        // Define common query fields for report models
        const query = {  
          company,
          agent, 
          Date: getDate()
        };
    
        // Increment fields for reports
        const incFields = {
          withdrawal: existingCard.amount,
          NetBalance: -existingCard.amount,
          GGR: -existingCard.amount,
          currentLimit: -existingCard.amount
        };

        const cashierData = await CashierModel.findOne({company,agent:agent, userName: cashier }).session(session);
        if (!cashierData) {
           await session.abortTransaction();  // Abort the transaction if the cashier is not found
           return res.status(404).json({ error: 'Cashier not found.' });
        }
    
        // Fields to set on insert if the document does not exist
        const setOnInsertFields = {
          company: company,
          tickets: 0,
          Stake: 0,
          Date: getDate(),
          PayoutAmount: 0,
          PayoutCount: 0,
          UnclaimedAmount: 0,
          UnclaimedCount: 0,
          RevokedAmount: 0,
          RevokedCount: 0,
          priorDayTicket: 0,
          state: "Normal",
          card:0,
          limit:cashierData.limit
        };
    
        // Update CashierReportModel
        await CashierReportModel.findOneAndUpdate(
          { ...query,shop:cashierData?.shop, Cashier: cashier }, 
          {
            $inc: incFields,
            $setOnInsert: setOnInsertFields
          },
          { 
            new: true,       // Return the updated document
            upsert: true,    // Create a new document if one doesn't exist
            session,
            setDefaultsOnInsert: true // Apply default values if a new document is created
          }
        );

        await PlayerportModel.findOneAndUpdate(
          { ...query,player:player?.phone }, 
          {
            $inc: incFields,
            $setOnInsert: setOnInsertFields
          },
          { 
            new: true,       // Return the updated document
            upsert: true,    // Create a new document if one doesn't exist
            session,
            setDefaultsOnInsert: true // Apply default values if a new document is created
          }
        );
    
    
        // Delete the card document after updating the player and reports
        await WithdrawModel.deleteOne({ _id: existingCard._id }, { session });
    
        // Commit the transaction if all operations succeeded
        await session.commitTransaction();
    
        return res.status(200).json({
          message: 'Player updated successfully, and card deleted',
        });
    
      } catch (error) {
        // Handle any errors during the operation
        console.error('Error updating player or deleting card:', error);
    
        // Abort the transaction in case of any error
        await session.abortTransaction();
    
        return res.status(500).json({
          message: 'An error occurred during the player update or card delete operation',
          error: error.message
        });
    
      } finally {
        // End the session after the transaction is complete or aborted
        session.endSession();
      }
    };


    const checkWithdrawal = async (req, res, next) => {
      const { company, agent, code } = req.query;
    
      // Validate input
      if (!company || !agent || !code) {
        return res.status(400).json({ message: 'Missing required fields.' });
      }
    
      try {
        // Check if the combination of company, agent, and code exists in the WithdrawModel
        const existingCard = await WithdrawModel.findOne({ agent, code });
    
        if (!existingCard) {
          return res.status(404).json({
            message: 'No matching card found for the given code.'
          });
        }
    
        // Find player data by playerId from existingCard
        const playerData = await PlayerModel.findById(existingCard.playerId);
    
        if (!playerData) {  // Now correctly checking playerData
          return res.status(404).json({
            message: 'Player data not found for the given playerId.'
          });
        }
    
        // Return the matching card data and player data
        return res.status(200).json({
          message: 'Request successful',
          cardData: existingCard,
          playerData: playerData
        });
      } catch (error) {
        console.error('Error fetching withdrawal data:', error);
    
        return res.status(500).json({
          message: 'An error occurred during the operation',
          error: error.message
        });
      }
    };
    
 const getAllPlayer = async (req, res) => {
  try {
    const size = parseInt(req.query.size) || 10; // Number of items per page
    const start = parseInt(req.query.start) || 0; // Starting index (offset)
    const dataFilter = JSON.parse(req.query.data || "{}");

    const agent = req.query.agent || "";
    const company = req.query.company || "";
    const access = req.query.access || "";

    // Define filters based on access level
    const filters = [];

    if (company && access !== "SupperAdmin") {
      filters.push({ company });
    }

    // Only apply agent filter for specific roles
    if (agent && ["Agent", "Manager", "AgentManager"].includes(access)) {
      filters.push({ agent: agent});
    }
    var state = false;
    if(dataFilter)
      state = true
      dataFilter.phone  != "" && filters.push({ phone:dataFilter.phone });

   // console.log(filters,dataFilter.phone)
    // Execute the find query with paginati{on and sorting
    const players = await PlayerModel.find({$and:filters})
    .sort({ "updatedAt":-1})
    .skip(start)
    .limit(size)

    var count = await PlayerModel.countDocuments({$and:filters})


    // Send response with players and count
    return res.status(200).json({ players, count:count,state: state});

  } catch (error) {
    console.error('Error fetching players:', error);
    return res.status(500).json({ error: "Fetching Error" });
  }
};

const getSinglePlayer = async (req, res) => {
  try {
    const size = parseInt(req.query.size) || 10; // Number of items per page
    const start = parseInt(req.query.start) || 0; // Starting index (offset)
    const dataFilter = JSON.parse(req.query.data || "{}");

    const agent = req.query.agent || "";
    const company = req.query.company || "";
    const access = req.query.access || "";

    // Define filters based on access level
    const filters = [];

    if (company && access !== "SupperAdmin") {
      filters.push({ company });
    }

    // Only apply agent filter for specific roles
    if (agent) {
      filters.push({ agent: agent});
    }
    filters.push({ phone:dataFilter.phone });

   // console.log(filters,dataFilter.phone)
    // Execute the find query with paginati{on and sorting
    const players = await PlayerModel.find({$and:filters})
    .sort({ "updatedAt":-1})
    .skip(start)
    .limit(size)

    var count = await PlayerModel.countDocuments({$and:filters})


    // Send response with players and count
    return res.status(200).json({ players, count:count});

  } catch (error) {
    console.error('Error fetching players:', error);
    return res.status(500).json({ error: "Fetching Error" });
  }
};

const updatePlayerPassword = async (req, res) => {    
  try {
      const id = req.query.id || "";
      const password = req.query.password || "";
  
      // Validate if `id` and `password` are provided
      if (!id || !password) {
          return res.status(400).send({ error: 'Invalid request parameters' });
      }
  
      // Hash the password asynchronously
      const hashedPassword = await bcrypt.hash(password, process.env.ENC_KEY);
  
      // Update the AdminModel with the hashed password
      const updatedUser = await PlayerModel.updateOne({ _id: id }, { password: hashedPassword });
  
      // Check the update result
      if (updatedUser) {
            // If `n` is 1 and `nModified` is 0, it means the existing password is already the same as the new one
            return res.status(200).send({massage:"User password was already updated"});
      } else {
             return res.status(404).send({ error: "User not found or no changes applied" });
      }
  
  } catch (error) {
      console.error("Error updating user password:", error);
      return res.status(500).send({ error: "Internal Server Error" });
  }
}

const getPlayer = async (req, res) => {
  try {
    const { agent, player } = req.query;

    if (!agent || !player) {
      return res.status(400).json({ error: "Missing agent or player parameter" });
    }

    const user = await PlayerModel.findOne({ agent, phone: player });

    if (!user) {
      return res.status(404).json({ error: "Player not found" });
    }

    return res.status(200).json({
      money: user.money?.[0]?.[agent] ?? 0
    });
  } catch (error) {
    console.error('Error fetching player:', error);
    return res.status(500).json({ error: "Fetching Error" });
  }
};      

// shared token reader (header/query/body)
const _normalizeTokenString = (raw) => {
  if (raw == null) return null;
  let t = String(raw).trim();
  if (!t) return null;
  if (t.startsWith('"') && t.endsWith('"') && t.length > 2) t = t.slice(1, -1).trim();
  const m = t.match(/^Bearer\s+(.+)$/i);
  if (m && m[1]) t = m[1].trim();
  return t || null;
};

const _readTokenFromReq = (req) => {
  const headerAuth = req.headers?.authorization || req.headers?.Authorization;
  return (
    _normalizeTokenString(req.query?.token) ||
    _normalizeTokenString(req.body?.token) ||
    _normalizeTokenString(headerAuth)
  );
};

// NEW: endpoint to check token validity/expiry
const checkTokenExpiry = async (req, res) => {
  try {
    const token = _readTokenFromReq(req);
    if (!token) return res.status(400).json({ valid: false, error: "token required" });

    if (!process.env.JWT_SECRET) {
      console.error("[auth] checkTokenExpiry failed: JWT_SECRET missing");
      return res.status(500).json({ valid: false, error: "server auth not configured" });
    }

    try {
      const payload = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
      return res.status(200).json({
        valid: true,
        expired: false,
        now: Math.floor(Date.now() / 1000),
        iat: payload?.iat ?? null,
        exp: payload?.exp ?? null,
      });
    } catch (e) {
      // distinguish expired vs other invalid tokens
      const isExpired = e?.name === "TokenExpiredError";
      const decoded = jwt.decode(token) || null; // no signature verification (for exp visibility only)
      return res.status(200).json({
        valid: false,
        expired: Boolean(isExpired),
        now: Math.floor(Date.now() / 1000),
        iat: decoded?.iat ?? null,
        exp: decoded?.exp ?? null,
      });
    }
  } catch (error) {
    console.error("[auth] checkTokenExpiry error:", error?.message || error);
    return res.status(500).json({ valid: false, error: "internal error" });
  }
};

const getWalletActivity = async (req, res) => {
  try {
    const { phone, agent, company } = req.query;
    const limit = Math.max(1, Math.min(Number(req.query.limit || 10), 50));

    if (!phone || !agent) {
      return res.status(400).json({ error: "phone and agent are required" });
    }

    const playerQuery = { phone, agent };
    if (company) playerQuery.company = company;

    const player = await PlayerModel.findOne(playerQuery).lean();
    if (!player) return res.status(404).json({ error: "Player not found" });

    const activities = [];
    const existingKeys = new Set();

    const normalizeState = (rawState, money) => {
      let state = (rawState || "").toString().trim().toLowerCase();
      if (!state || state === "normal") {
        state = money < 0 ? "withdraw" : "deposit";
      }
      if (state === "withdrawal" || state === "withdrawn") return "withdraw";
      if (state === "add" || state === "credit") return "deposit";
      if (state === "remove" || state === "debit") return "withdraw";
      return state;
    };

    const resolveDirection = (state, money) => {
      if (state === "deposit" || state === "win") return "in";
      if (state === "withdraw" || state === "ticket") return "out";
      if (money > 0) return "in";
      if (money < 0) return "out";
      return "";
    };

    // Dedupe strategy:
    // - If a ticketId exists, dedupe purely by (type + ticketId).
    //   This prevents duplicates when the same event is recorded both in
    //   Player.transaction and in Ticket history with different timestamps.
    // - If no ticketId, include ts+amount(+game) to keep deposits/withdraws distinct.
    const makeKey = ({ type, ticketId, ts, amount, game }) => {
      const t = String(type || "");
      const id = ticketId ? String(ticketId) : "";
      if (id) return `${t}|ticket:${id}`;
      return `${t}|ts:${ts || 0}|amt:${amount || 0}|game:${game || ""}`;
    };

    const txLogs = Array.isArray(player.transaction) ? player.transaction : [];
    for (const tx of txLogs) {
      const date = tx?.date || "";
      const time = tx?.time || "";
      const ts = Date.parse(`${date}T${time}`) || Date.now();
      const money = Number(tx?.money || 0);
      const normalizedState = normalizeState(tx?.state, money);
      const amount = Math.abs(money);
      const ticketId = tx?.ticketId || null;
      const key = makeKey({ type: normalizedState, ticketId, ts, amount, game: tx?.game || null });
      existingKeys.add(key);

      activities.push({
        type: normalizedState,
        state: normalizedState,
        direction: resolveDirection(normalizedState, money),
        amount,
        prevBalance: tx?.prevBalance ?? null,
        balance: tx?.balance ?? null,
        game: tx?.game || null,
        ticketId,
        date,
        time,
        ts,
        agent: tx?.agent || agent,
        company: tx?.company || company,
        shop: tx?.shop || null,
        cashier: tx?.cashier || null,
      });
    }

    const ticketQuery = { player: phone, agent };
    if (company) ticketQuery.company = company;
    const tickets = await TicketModel.find(ticketQuery)
      .sort({ createdAt: -1, placedOn: -1 })
      .limit(50)
      .lean();

    for (const t of tickets) {
      let date = "";
      let time = "";
      let ts = 0;
      if (typeof t?.placedOn === "string" && t.placedOn.includes(" ")) {
        const parts = t.placedOn.split(" ");
        date = parts[0] || "";
        time = parts[1] || "";
        ts = Date.parse(`${date}T${time}`) || Date.now();
      } else if (t?.createdAt) {
        const d = new Date(t.createdAt);
        const iso = d.toISOString();
        const isoParts = iso.split("T");
        date = isoParts[0];
        time = isoParts[1]?.split(".")[0] || "";
        ts = d.getTime();
      } else {
        ts = Date.now();
      }

      const ticketId = t?._id?.toString() || null;
      const stake = Number(t?.stake || t?.bet || 0);
      if (stake > 0) {
        const key = makeKey({ type: "ticket", ticketId, ts, amount: stake, game: t?.game || null });
        if (!existingKeys.has(key)) {
          activities.push({
            type: "ticket",
            state: "ticket",
            direction: "out",
            amount: stake,
            game: t?.game || null,
            ticketId,
            date,
            time,
            ts,
            agent,
            company: t?.company || company,
            shop: t?.shopName || t?.shop || null,
            cashier: null,
          });
        }
      }

      const tType = String(t?.type || "").toLowerCase();
      const winAmount = Number(t?.Payout || t?.TotalWin || 0);
      const isWinType = tType === "won" || tType === "win";
      if (winAmount > 0 && (isWinType || (t?.redeemedBy && t?.redeemedBy !== ""))) {
        const key = makeKey({ type: "win", ticketId, ts, amount: winAmount, game: t?.game || null });
        if (!existingKeys.has(key)) {
          activities.push({
            type: "win",
            state: "win",
            direction: "in",
            amount: winAmount,
            game: t?.game || null,
            ticketId,
            date,
            time,
            ts,
            agent,
            company: t?.company || company,
            shop: t?.shopName || t?.shop || null,
            cashier: null,
          });
        }
      }
    }

    activities.sort((a, b) => (b.ts || 0) - (a.ts || 0));

    return res.status(200).json({ activities: activities.slice(0, limit) });
  } catch (error) {
    console.error("getWalletActivity error:", error);
    return res.status(500).json({ error: "Failed to load wallet activity" });
  }
};

async function sendMessageToUser(telegramId, text) {
  // 1. FIX: Check if the ID is MISSING, not if it exists
  if (!telegramId) {
    console.error("Attempted to send message but telegramId is undefined.");
    return; // Or throw an error depending on your preference
  }

  try {
    const response = await fetch(
      `https://api.telegram.org/bot${process.env.TG_BOT_TOKEN}/sendMessage`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: telegramId,
          text: text,
          parse_mode: "HTML", 
        }),
      }
    );

    const data = await response.json();

    if (!data.ok) {
      // Common Telegram errors: User blocked bot, or invalid ID
      console.error(`[Telegram API Error] ${data.error_code}: ${data.description}`);
    } else {
      console.log(`Notification sent to ID: ${telegramId}`);
    }

  } catch (error) {
    // Catch network errors (DNS issues, timeout, etc.)
    console.error("Network error calling Telegram API:", error.message);
  }
}

module.exports = {
    playerRegistration,
    playerLogin,
    floatingCard,
    getLast10Cards,
    updatePlayerWithCardMatch,
    floatingWithdraw,
    getWithdrawals,
    AcceptWithdrawal,
    getReedemedPlayerTicket,
    getAnimatedPlayerTicket,
    processTicket,
    getOnlineJackpotNum,
    selectAgent,
    updateUserAccount,
    AcceptPlayerWithdrawal,
    checkWithdrawal,
    getAllPlayer,
    updatePlayerPassword,
    getSinglePlayer,
    getPlayer,
    checkTokenExpiry,
    getWalletActivity
};