"use strict";

require("dotenv").config(); // optional for local dev

const connectDB = require("../config/db");          // ✅ same connectDB you use in server.js
const { startTelegramBot } = require("./telegram_bot");

(async function bootstrap() {
  try {
    // ✅ loads AWS secrets into process.env (and connects mongo)
    await connectDB();

    // ✅ now env exists; safe to start bot
    await startTelegramBot();

    console.log("Telegram service started ✅");
  } catch (err) {
    console.error("Telegram bootstrap failed:", err?.message || err);
    process.exit(1);
  }
})();
