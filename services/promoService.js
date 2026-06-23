"use strict";

const PlayerModel = require("../models/playerModel");
const PromoModel = require("../models/promoModel");

function delay(ms) {
  return new Promise((res) => setTimeout(res, ms));
}

async function sendPromo(bot, promoId) {
  const promo = await PromoModel.findById(promoId);
  if (!promo) throw new Error("Promo not found");

  const query = {
    agent: promo.agent,
    telegramId: { $ne: null },
  };

  const players = await PlayerModel.find(query).select("telegramId");

  promo.stats.total = players.length;
  promo.stats.sent = 0;
  promo.stats.failed = 0;

  await promo.save();

  for (const p of players) {
    try {
      const keyboard = {
        inline_keyboard: [
          [
            {
              text: promo.buttonText || "🎮 Play Now",
              web_app: { url: promo.buttonUrl },
            },
          ],
        ],
      };

      if (promo.image) {
        await bot.telegram.sendPhoto(p.telegramId, promo.image, {
          caption: promo.message,
          parse_mode: "HTML",
          reply_markup: keyboard,
        });
      } else {
        await bot.telegram.sendMessage(p.telegramId, promo.message, {
          parse_mode: "HTML",
          reply_markup: keyboard,
        });
      }

      promo.stats.sent++;
    } catch (err) {
      promo.stats.failed++;
      console.error(
        `Failed to send to ${p.telegramId}:`,
        err?.response?.description || err.message
      );
    }

    await delay(40); // safe Telegram rate
  }

  promo.status = "completed";
  await promo.save();

  return promo.stats;
}

module.exports = { sendPromo };