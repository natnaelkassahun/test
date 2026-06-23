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
        cashier: { type: String },
        date: { type: String },
        time: { type: String},        
        voiture: { type: String },
        money: { type: String },
        status: { type: String },
        
    },
    {
        timestamps: true,
        _id: false
    }
   
)
module.exports = mongoose.model.FloatingCards || mongoose.model("FloatingCard", itemSchema)