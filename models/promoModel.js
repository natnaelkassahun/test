const mongoose = require("mongoose");

const promoSchema = new mongoose.Schema(
  {
    agent: String,
    message: String,
    image: String,
    buttonText: String,
    buttonUrl: String,
    status: {
      type: String,
      default: "pending",
    },
    stats: {
      total: { type: Number, default: 0 },
      sent: { type: Number, default: 0 },
      failed: { type: Number, default: 0 },
    },
    lastSent: { type: Date, default: null }
  },
  { timestamps: true }
);

module.exports = mongoose.model("Promo", promoSchema);