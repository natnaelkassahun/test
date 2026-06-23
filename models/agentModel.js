/* Schema for the Item document */

const mongoose = require("mongoose")

const itemSchema = mongoose.Schema(
    {
        firstName: { type: String },
        lastName: { type: String },
        userName: { type: String },
        phone: { type: String },
        password: { type: String },
        status: { type: String },
        action: { type: String },       
    },
    {
        timestamps: true
    }
   
)
module.exports = mongoose.model.Agents || mongoose.model("Agent", itemSchema)