/* Schema for the Item document */

const mongoose = require("mongoose")
const {customAlphabet} = require("nanoid")
const nanoid = customAlphabet('1234567890',14)

const itemSchema = mongoose.Schema(
    {
        _id: {
             type: String,
             required: true,
             default: () => nanoid(), // Keep nanoid for custom _id generation
        },
        company: { type: String },
        agent: { type: String },
        shopName: { type: String },
        player: { type: String },
        gameID: { type: String },
        game: { type: String },
        type: { type: String },
        placedBy: { type: String },
        Date: { type: String },
        placedOn: { type: String},
        canceledBy: { type: String },
        redeemedBy: { type: String },
        stake: { type: Number },
        bet: { type: Number },
        Payout: { type: Number },
        Unclaimed: { type: Number },
        Revoked: { type: Number },
        TotalWin: { type: Number },
        order:{ type: Number },
        matchId: { type: String, index: true },      // or checkersMatchId

        Win: { type:  Array },
        data: { type: Array },
        WinCells: { type: [Number], default: [] },        // 0-based indices (0..24)
        WinNumbers: { type: [Number], default: [] },      // actual numbers at WinCells
        DrawnNumbers: { type: [Number], default: [] },    // drawn sequence snapshot for the round
        WinPatternKey: { type: String, default: null },   // e.g. "anyVertical"
        version: { type: Number, default: 0 }
    },
    {
        timestamps: true,
        _id: false
    }
   
)
module.exports = mongoose.model.Tickets || mongoose.model("Ticket", itemSchema)