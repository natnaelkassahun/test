"use strict";

const axios = require("axios");
const { Telegraf, Markup } = require("telegraf");
const LocalSession = require("telegraf-session-local");

const AdminModel = require("../models/adminModel");
const PromoModel = require("../models/promoModel");
const { sendPromo } = require("../services/promoService");

function apiBase() {
  return String(process.env.API_BASE_URL || "").replace(/\/+$/, "");
}

function playInline() {
  return Markup.inlineKeyboard([
    Markup.button.webApp("🎮 Play Now", process.env.MINIAPP_URL)
  ]);
}

function registerKeyboard() {
  return Markup.keyboard([
    [Markup.button.contactRequest("✅ Register (Share Phone)")]
  ]).resize().oneTime();
}

function startKeyboard() {
  return Markup.keyboard([["Start"]]).resize().oneTime();
}

function statusUrl() {
  return `${apiBase()}/auth/telegram/status`;
}

function registerUrl() {
  return `${apiBase()}/auth/telegram/register`;
}

async function getAgent(ctx) {
  return AdminModel.findOne({
    telegramId: String(ctx.from.id),
    access: "Agent"
  });
}

// -----------------------------
// VALIDATE AGENT
// -----------------------------
async function validateAgent(username) {

  if (!username) return null;

  const agent = await AdminModel.findOne({
    username: new RegExp(`^${username}$`, "i"),
    access: "Agent"
  });

  return agent || null;
}

async function startTelegramBot(app) {

  const bot = new Telegraf(process.env.TG_BOT_TOKEN);

  if (app) app.locals.bot = bot;

  bot.use(new LocalSession({ database: "bot_sessions.json" }).middleware());

  // ------------------------------------------------
  // START
  // ------------------------------------------------
  bot.start(async (ctx) => {

    const telegramId = String(ctx.from.id);
    const payloadAgent = ctx.startPayload || null;

    const agentAdmin = await getAgent(ctx);

    if (agentAdmin) {
      await bot.telegram.setMyCommands([
        { command: "start", description: "Start bot" },
        { command: "deposit", description: "Deposit player money" },
        { command: "withdraw", description: "Approve withdrawal" },
        { command: "promo", description: "Promo management" }
      ], { scope: { type: "chat", chat_id: ctx.from.id } });
    }

    try {

      const { data } = await axios.get(statusUrl(), {
        params: { telegramId }
      });

      // EXISTING PLAYER
      if (data?.registered) {

        await ctx.reply("✅ Welcome back!", Markup.removeKeyboard());

        return ctx.reply("Tap Play:", playInline());

      }

      // PAYLOAD AGENT
      if (payloadAgent) {

        const agent = await validateAgent(payloadAgent);

        if (agent) {

          ctx.session.startAgent = agent.username;
          ctx.session.step = "ask_phone";

          return ctx.reply(
            `Agent: ${agent.username}\n\nPlease share your phone number:`,
            registerKeyboard()
          );

        }

      }

      // ASK USER FOR AGENT
      ctx.session.step = "ask_agent";

      ctx.reply("Please enter your agent username:");

    } catch (err) {

      console.error("STATUS ERROR:", err?.response?.data || err.message);

      ctx.reply("⚠️ Server error");

    }

  });

  // ------------------------------------------------
  // AGENT INPUT
  // ------------------------------------------------
  bot.on("text", async (ctx) => {

    if (ctx.session?.step === "ask_agent") {

      const agentInput = ctx.message.text.trim();

      const agent = await validateAgent(agentInput);

      if (!agent) {

        return ctx.reply(
          "❌ Agent not found.\nPlease enter a valid agent username."
        );

      }

      ctx.session.startAgent = agent.username;

      ctx.session.step = "ask_phone";

      return ctx.reply(
        `Agent confirmed: ${agent.username}\n\nPlease share your phone number:`,
        registerKeyboard()
      );

    }

  });

  // ------------------------------------------------
  // REGISTER (PHONE SHARE)
  // ------------------------------------------------
  bot.on("contact", async (ctx) => {

    const telegramId = String(ctx.from.id);

    if (ctx.message.contact.user_id !== ctx.from.id) {
      return ctx.reply("❌ Please share your own phone number");
    }

    const agent = ctx.session.startAgent;

    if (!agent) {
      return ctx.reply(
        "❌ Agent missing. Please restart registration."
      );
    }

    // prevent duplicate requests
    if (ctx.session.registering) {
      return ctx.reply("⚠️ Registration already in progress...");
    }

    ctx.session.registering = true;

    const phone = ctx.message.contact.phone_number;

    try {

      const { data } = await axios.post(registerUrl(), {

        telegramId,
        phone,
        agent,

        telegramUsername: ctx.from.username || "",
        telegramFirstName: ctx.from.first_name || "",
        telegramLastName: ctx.from.last_name || ""

      });

      ctx.session.registering = false;

      if (data?.token || data?.userId) {

        await ctx.reply(
          "✅ Registration successful!",
          Markup.removeKeyboard()
        );

        return ctx.reply("Tap Play:", playInline());

      }

      ctx.reply("❌ Registration failed");

    } catch (err) {

      ctx.session.registering = false;

      console.error(
        "REGISTER ERROR:",
        err?.response?.data || err?.message || err
      );

      ctx.reply("⚠️ Registration error. Please try again.");

    }

  });

  // ------------------------------------------------
  // DEPOSIT
  // ------------------------------------------------
  bot.command("deposit", async (ctx) => {

    const admin = await getAgent(ctx);

    if (!admin) return ctx.reply("❌ Not authorized");

    ctx.session = { step: "deposit_phone" };

    ctx.reply("Send player phone");

  });

  // ------------------------------------------------
  // WITHDRAW
  // ------------------------------------------------
  bot.command("withdraw", async (ctx) => {

    const admin = await getAgent(ctx);

    if (!admin) return ctx.reply("❌ Not authorized");

    ctx.session = { step: "withdraw_code" };

    ctx.reply("Send withdrawal code");

  });

  // ------------------------------------------------
  // PROMO MENU
  // ------------------------------------------------
  bot.command("promo", async (ctx) => {

    const admin = await getAgent(ctx);

    if (!admin) return ctx.reply("❌ Not authorized");

    ctx.reply("Promo Management", {
      reply_markup: {
        inline_keyboard: [
          [{ text: "Create Promo", callback_data: "PROMO_CREATE" }],
          [{ text: "My Promos", callback_data: "PROMO_LIST" }]
        ]
      }
    });

  });

  // ------------------------------------------------
  // PROMO CREATE
  // ------------------------------------------------
  bot.action("PROMO_CREATE", (ctx) => {

    ctx.answerCbQuery();

    ctx.session = { step: "promo_image" };

    ctx.reply("Send promo image or type /skip");

  });

  bot.command("skip", (ctx) => {

    if (ctx.session?.step === "promo_image") {

      ctx.session.image = null;

      ctx.session.step = "promo_text";

      ctx.reply("Send promo message");

    }

  });

  bot.on("photo", (ctx) => {

    if (ctx.session?.step !== "promo_image") return;

    ctx.session.image = ctx.message.photo.pop().file_id;

    ctx.session.step = "promo_text";

    ctx.reply("Send promo text");

  });

  // ------------------------------------------------
  // TEXT HANDLER (MAIN FLOWS)
  // ------------------------------------------------
  bot.on("text", async (ctx) => {

    const admin = await getAgent(ctx);

    // DEPOSIT FLOW
    if (ctx.session?.step === "deposit_phone") {

      ctx.session.phone = ctx.message.text;

      ctx.session.step = "deposit_amount";

      return ctx.reply("Send amount");

    }

    if (ctx.session?.step === "deposit_amount") {

      try {

        await axios.get(`${apiBase()}/updateUserAccount`, {
          params: {
            phone: ctx.session.phone,
            amount: ctx.message.text,
            agent: admin.username,
            company: admin.company,
            shop: admin.OnlineShop,
            cashier: admin.OnlineShop + ".c1"
          }
        });

        ctx.reply("✅ Deposit successful");

      } catch {

        ctx.reply("❌ Deposit failed");

      }

      ctx.session = null;

      return;

    }

    // WITHDRAW FLOW
    if (ctx.session?.step === "withdraw_code") {

      try {

        const { data } = await axios.get(`${apiBase()}/checkWithdrawal`, {
          params: {
            company: admin.company,
            agent: admin.username,
            code: ctx.message.text
          }
        });

        ctx.session.code = ctx.message.text;

        ctx.session.step = "withdraw_confirm";

        return ctx.reply(
          `Player: ${data.playerData.phone}\nAmount: ${data.cardData.amount}`,
          {
            reply_markup: {
              inline_keyboard: [
                [{ text: "✅ Confirm Withdrawal", callback_data: "WITHDRAW_CONFIRM" }],
                [{ text: "❌ Cancel", callback_data: "WITHDRAW_CANCEL" }]
              ]
            }
          }
        );

      } catch {

        ctx.session = null;

        return ctx.reply("❌ Invalid code");

      }

    }

    // PROMO TEXT
    if (ctx.session?.step === "promo_text") {

      ctx.session.message = ctx.message.text;

      ctx.session.step = "promo_preview";

      const keyboard = {
        inline_keyboard: [
          [{ text: "✅ Send", callback_data: "PROMO_SEND" }],
          [{ text: "❌ Cancel", callback_data: "PROMO_CANCEL" }]
        ]
      };

      if (ctx.session.image) {

        return ctx.replyWithPhoto(
          ctx.session.image,
          { caption: ctx.session.message, reply_markup: keyboard }
        );

      }

      return ctx.reply(ctx.session.message, { reply_markup: keyboard });

    }

  });

  // ------------------------------------------------
  // PROMO SEND
  // ------------------------------------------------
  bot.action("PROMO_SEND", async (ctx) => {

    await ctx.answerCbQuery();

    const admin = await getAgent(ctx);

    if (!admin || !ctx.session?.message)
      return ctx.reply("Session expired");

    const promo = await PromoModel.create({
      agent: admin.username,
      message: ctx.session.message,
      image: ctx.session.image,
      buttonText: "🎮 Play Now",
      buttonUrl: process.env.MINIAPP_URL
    });

    ctx.reply("🚀 Sending promo...");

    const stats = await sendPromo(bot, promo._id);

    ctx.reply(
      `Promo sent\n\nTotal: ${stats.total}\nSent: ${stats.sent}\nFailed: ${stats.failed}`
    );

    ctx.session = null;

  });

  bot.action("PROMO_CANCEL", async (ctx) => {

    await ctx.answerCbQuery();

    ctx.session = null;

    ctx.reply("Promo cancelled");

  });

  // ------------------------------------------------
  // WITHDRAW CONFIRM
  // ------------------------------------------------
  bot.action("WITHDRAW_CONFIRM", async (ctx) => {

    await ctx.answerCbQuery();

    const admin = await getAgent(ctx);

    if (!admin || !ctx.session?.code) {

      ctx.session = null;

      return ctx.reply("Session expired");

    }

    try {

      await axios.get(`${apiBase()}/AcceptPlayerWithdrawal`, {
        params: {
          company: admin.company,
          agent: admin.username,
          cashier: admin.OnlineShop + ".c1",
          code: ctx.session.code
        }
      });

      ctx.reply("✅ Withdrawal approved");

    } catch {

      ctx.reply("❌ Withdrawal failed");

    }

    ctx.session = null;

  });

  bot.action("WITHDRAW_CANCEL", async (ctx) => {

    await ctx.answerCbQuery();

    ctx.session = null;

    ctx.reply("❌ Withdrawal cancelled");

  });

  await bot.launch();

  console.log("Telegram bot running");

  const { scheduleRandomPromos } = require("../services/schedulePromo");

  scheduleRandomPromos(bot);

}

module.exports = { startTelegramBot };