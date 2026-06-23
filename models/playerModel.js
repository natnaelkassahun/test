/* Schema for the Item document */

const mongoose = require("mongoose")

const itemSchema = mongoose.Schema(
    {
        company: { type: String },         
        agent: { type: String },  
        agentlist: { type: Array },   
        shop: { type: String },  
        phone: { type: String },
        log: { type:  Array },
        money: { type: Array },
        transaction:{ type:  Array },
        tempToken:{ type: String },
        coin: { type: Number },
        locked:{type: String},
        __prevBal: { type: Number },
        
        telegramId: { type: String, index: true, unique: true, sparse: true },
        telegramUsername: { type: String, default: "" },
        telegramFirstName: { type: String, default: "" },
        telegramLastName: { type: String, default: "" },
        telegramPhoto: { type: String, default: "" },
        signupProvider: { type: String, default: "" },
        bonusGiven: { type: Boolean, default: false },
        CBElinkAccount: { type: String, default: "" },
        CBEaccount : {type : String},
        active: { type: Boolean, default: true },
        losing: { type: Boolean, default: false },
        vip: { type: Boolean, default: false },


        password: {
            type: String,
            required: [true,"Please provide unique Password"],
            unique: false
        },
        access: {type : String},
        status: { type: String },
    },
    {
        timestamps: true
    }
   
)
module.exports = mongoose.model.Player || mongoose.model("Player", itemSchema)