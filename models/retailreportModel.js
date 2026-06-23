/* Schema for the Item document */

const mongoose = require("mongoose")
					
const itemSchema = mongoose.Schema(
    {
        company: { type: String },
        agent: { type: String },
        shopName: { type: String },
        grossStake: { type: Number },
        tickets: { type: Number },
        Date: { type: String },
        WinningAmount: { type: Number },
        WinningCount: { type: Number },
        ClaimedWinning: { type: Number },
        ClaimedCount: { type: Number },
        UnclaimedAmount: { type: Number },
        UnclaimedCount: { type: Number },
        RevokedAmount: { type: Number },
        RevokedCount:{ type: Number },
        GGR: { type: Number },
        NetBalance: { type: Number },
    },
    {
        timestamps: true,
    }
   
)

module.exports = mongoose.model.Retailreports || mongoose.model("Retailreport", itemSchema)