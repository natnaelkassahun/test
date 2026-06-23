/* Schema for the Item document */

const mongoose = require("mongoose")

const telebirrTransactionSchema = new mongoose.Schema({
    transaction_type: { type: String, default: 'telebirr', enum: ['telebirr'] },
    invoice_no: { type: String },
    payment_date: { type: String },
    status: { type: String },
    payment_mode: { type: String },
    payment_reason: { type: String },
    payment_channel: { type: String },
    customer_note: { type: String },
    settled_amount: { type: String },
    service_fee: { type: String },
    total_paid_amount: { type: String },
    role: { type: String, enum: ['payer', 'credited_party'] },
    verified: { type: Boolean, default: false },
    credited_user_name: { type: String },
    credited_user_phone: { type: String }
});

const cbeTransactionSchema = new mongoose.Schema({
    transaction_type: { type: String, default: 'cbe', enum: ['cbe'] },
    invoice_no: { type: String },
    payment_date: { type: String },
    status: { type: String },
    payment_mode: { type: String },
    payment_reason: { type: String },
    payment_channel: { type: String },
    customer_note: { type: String },
    transferred_amount: { type: String },
    service_charge: { type: String },
    total_debited_amount: { type: String },
    role: { type: String, enum: ['payer', 'receiver'] },
    verified: { type: Boolean, default: false },
    credited_user_name: { type: String },
    credited_user_phone: { type: String }
});

const itemSchema = mongoose.Schema(
    {
        company: { type: String },
        agent: { type: String },
        share: { type: String },
        credit: { type: Number },
        odd: { type: String },
        RTPLimit: { type: String },
        KenoNet: { type: Number, default: 0 },
        KenoStake: { type: Number , default: 0}, 
        YesterdayBonus: { type: Number , default: 0}, 
        Drop: { type: Boolean , default: false}, 
        Net: { type: Number },
        limit: { type: Number },
        firstName: { type: String },
        lastName: { type: String },
        phone: { type: String },
        location: { type: String },
        ExtendDate: { type: String },
        frequencyTable:{ type:  Array },
        moneyLeft:{ type:  Number },
        extendHistory:{ type:  Array },
        Cartella:{ type:  Array },
        OnlineShop:{ type:  String },
        GameSetting: {
                    type: Map,
                    of: mongoose.Schema.Types.Mixed,
                    default: {}
        },
        username: {
            type: String,
            required: [true,"Please provide unique Username"],
            unique:[true,"User Exist"]
        },
        password: {
            type: String,
            required: [true,"Please provide unique Password"],
            unique: false
        },
        access: {type : String},
        status: { type: String },
        online: { type: String },
        ReportType:  { type: String },
        AgentType:  { type: String },

        telebirrTransaction: [telebirrTransactionSchema],
        cbeTransaction: [cbeTransactionSchema],
        // Last credited party info (for quick access without scanning array)
        telebirrPhone : {type : String},
        CBEaccount : {type : String},
        CBElinkAccount: { type: String },

        telegramId: { type: String },
        brand: { type: String },
        color: { type: String },

    },
    {
        timestamps: true
    }
   
)
module.exports = mongoose.model.Admins || mongoose.model("Admin", itemSchema)