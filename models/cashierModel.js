/* Schema for the Item document */

const mongoose = require("mongoose")

const itemSchema = mongoose.Schema(
    {
        company: { type: String },
        agent: { type: String },
        shop: { type: String },
        firstName: { type: String },
        lastName: { type: String },
        phone: { type: String },
        numberOfCashier:{ type: Number },
        online:{ type: String },
        IP: { type: String }, 
        userName: {
            type: String,
            required: [true,"Please provide unique Username"],
            unique:[true,"User Exist"]
        },
        password: {
            type: String,
            required: [true,"Please provide unique Password"],
            unique: false
        },
        limit: { type: Number },
        
        status: { type: String },
        action: { type: String },       
    },
    {
        timestamps: true
    }
   
)
module.exports = mongoose.model.Cashiers || mongoose.model("Cashier", itemSchema)