/* Schema for the Item document */

const mongoose = require("mongoose")
				
const itemSchema = mongoose.Schema(
    {
        company: { type: String },
        agent: { type: String },
        shop: { type: String },
        Cashier: { type: String },
        tickets: { type: Number },
        Stake: { type: Number },
        Date: { type: String },
        PayoutAmount: { type: Number },
        PayoutCount: { type: Number},
        UnclaimedAmount: { type: Number },
        UnclaimedCount: { type: Number },
        RevokedAmount: { type: Number  },
        RevokedCount: { type: Number  },
        priorDayTicket: { type: Number  },
        card: { type: Number  },
        cardCount: { type: Number  },
        withdrawal: { type: Number  },
        GGR: { type: Number  },
        NetBalance: { type: Number  },
        limit: { type: Number },
        currentLimit: { type: Number },
        state:{ type: String },
        moneyLeft:{ type:  Number },
        extendHistory:{ type:  Array },
    },
    {
        timestamps: true,
    }
   
)

module.exports = mongoose.model.Cashierreports || mongoose.model("Cashierreport", itemSchema)