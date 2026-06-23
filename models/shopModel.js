/* Schema for the Item document */

const mongoose = require("mongoose")

const itemSchema = mongoose.Schema(
    {
        company: { type: String },
        agent: { type: String },
        shopName: { type: String },
        shopLocation: { type: String },
        status: { type: String },
        online: { type: String },
        action: { type: String },    
        oddType: { type: String }, 
        Net: { type: Number }, 
        credit: { type: Number }, 
        share: { type: String }, 
        limit: { type: Number }, 
        reportType: { type: String }, 
        activeGames: { type: Array },
        shopModeType: { type: String },    
        ExtendDate: { type: String },  
        moneyLeft: { type: Number, default: 0 },
        extendHistory:{ type:  Array },
        BingoSetting: {
            type: Map,
            of: mongoose.Schema.Types.Mixed,
            default: {}
        },
    },
    {
        timestamps: true
    }
   
)
module.exports = mongoose.model.Shops || mongoose.model("Shop", itemSchema)