"use strict";

const PromoModel = require("../models/promoModel");
const { sendPromo } = require("../services/promoService");

async function createPromo(req, res) {
  try {
    const { agent, title, message, image, buttonText, sendTo, scheduledAt } = req.body; // ✅ Added more fields

    const promo = await PromoModel.create({
      agent,
      title,
      message,
      image,
      buttonText: buttonText || "🎮 Play Now",
      buttonUrl: process.env.MINIAPP_URL,
      sendTo: sendTo || "all",
      scheduledAt,
    });

    res.json({ success: true, promoId: promo._id });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "create promo failed" });
  }
}

async function sendPromoNow(req, res) {
  try {
    const bot = req.app.locals.bot;
    const { promoId } = req.body;

    if (!bot) throw new Error("telegram bot missing");

    const stats = await sendPromo(bot, promoId);
    res.json({ success: true, stats });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "send failed" });
  }
}

async function listPromos(req, res) {
  const promos = await PromoModel.find()
    .sort({ createdAt: -1 })
    .limit(50);
  res.json(promos);
}

module.exports = { createPromo, sendPromoNow, listPromos };