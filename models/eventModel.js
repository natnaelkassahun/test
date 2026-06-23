/* Schema for the Item document */

const mongoose = require("mongoose")

const itemSchema = mongoose.Schema(
    {
        agent: { type: String },
        gameType: { type: String },
        draw: { type: String },
        winNumber: { type: String },
        date: { type: String },
        status: { type: String },    
    },
    {
        timestamps: true
    }
   
)
module.exports = mongoose.model.Events || mongoose.model("Event", itemSchema)