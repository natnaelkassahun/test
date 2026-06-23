/* Schema for the Item document */

const mongoose = require("mongoose")
								 	
const itemSchema = mongoose.Schema(
    {
        shop: { type: String },
        cashier: { type: String },
        tickets: { type: String },
        stake: { type: String },
        payoutAmount: { type: String },
        unclaimedAmount: { type: String },     
        revokedAmount: { type: String },
        GGR: { type: String },
        netBalance: { type: String },
        limit: { type: String },
        
    },
    {
        timestamps: true
    }
   
)
module.exports = mongoose.model.Cashierlimits || mongoose.model("Cashierlimit", itemSchema)