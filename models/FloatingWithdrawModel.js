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
        shop: { type: String },
        playerId: { type: String },
        date: { type: String },
        time: { type: String},        
        amount: { type: String },
        code: { type: String },
        
    },
    {
        timestamps: true,
        _id: false
    }
   
)
module.exports = mongoose.model.FloatingWithdrawals || mongoose.model("FloatingWithdrawal", itemSchema)