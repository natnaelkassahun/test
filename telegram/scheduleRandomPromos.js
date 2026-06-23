"use strict";

const cron = require("node-cron");
const PromoModel = require("../models/promoModel");
const AdminModel = require("../models/adminModel");
const { sendPromo } = require("../services/promoService");

/**
 * Schedule daily random promos for each agent
 * @param {Telegraf} bot 
 */
async function scheduleRandomPromos(bot) {
  // Run every hour to check and schedule promos for today
  cron.schedule("0 * * * *", async () => {
    console.log("Checking for daily random promos...");

    const agents = await AdminModel.find({ access: "Agent" });
    for (const agent of agents) {
      try {
        // Check if a promo has already been sent today
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        const sentToday = await PromoModel.findOne({
          agent: agent.username,
          lastSent: { $gte: today }
        });

        if (sentToday) continue; // already sent today

        // Get all promos for this agent
        const promos = await PromoModel.find({ agent: agent.username });
        if (!promos.length) continue; // ❌ No promo, skip sending

        // Pick a random promo
        const randomPromo = promos[Math.floor(Math.random() * promos.length)];

        // Schedule a random time today between 9:00 - 21:00
        const hour = 9 + Math.floor(Math.random() * 12);
        const minute = Math.floor(Math.random() * 60);

        const sendTime = new Date();
        sendTime.setHours(hour, minute, 0, 0);

        const cronTime = `${sendTime.getMinutes()} ${sendTime.getHours()} * * *`;

        cron.schedule(cronTime, async () => {
          console.log(`Sending random promo to agent ${agent.username}`);

          const stats = await sendPromo(bot, randomPromo._id);
          console.log(`Promo sent stats:`, stats);

          // Mark promo as sent today
          randomPromo.lastSent = new Date();
          await randomPromo.save();
        });

      } catch (err) {
        console.error("Error scheduling random promo:", err);
      }
    }
  });
}

module.exports = { scheduleRandomPromos };