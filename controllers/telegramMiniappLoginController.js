"use strict";

const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const PlayerModel = require("../models/playerModel");
const AdminModel = require("../models/adminModel");

/**
 * Verifies Telegram Mini App initData
 * @param {string} initData - Raw initData string from Telegram
 * @param {string} botToken - Your bot token
 * @param {number} maxAgeSeconds - Maximum allowed age of initData
 * @returns {{ok: boolean, user?: object, authDate?: number, reason?: string}}
 */
function verifyTelegramInitData(initData, botToken, maxAgeSeconds = 600) {
  try {
    const params = new URLSearchParams(String(initData || "").trim());

    const hash = params.get("hash")?.trim();
    if (!hash || !/^[0-9a-f]{64}$/i.test(hash)) {
      return { ok: false, reason: "INVALID_HASH" };
    }

    const authDateStr = params.get("auth_date");
    const authDate = Number(authDateStr);
    if (!authDate || !Number.isFinite(authDate)) {
      return { ok: false, reason: "INVALID_AUTH_DATE" };
    }

    const now = Math.floor(Date.now() / 1000);
    if (now - authDate > maxAgeSeconds) {
      return { ok: false, reason: "INIT_DATA_EXPIRED" };
    }

    // Prepare data-check-string
    params.delete("hash");
    const pairs = Array.from(params.entries())
      .sort(([a], [b]) => a.localeCompare(b));
    const dataCheckString = pairs.map(([k, v]) => `${k}=${v}`).join("\n");

    // HMAC-SHA256 computation
    const secretKey = crypto.createHmac("sha256", "WebAppData").update(botToken).digest();
    const computedHash = crypto.createHmac("sha256", secretKey).update(dataCheckString).digest("hex");

    // Constant-time comparison
    const computedBuf = Buffer.from(computedHash, "hex");
    const receivedBuf = Buffer.from(hash, "hex");

    if (computedBuf.length !== receivedBuf.length || !crypto.timingSafeEqual(computedBuf, receivedBuf)) {
      return { ok: false, reason: "INVALID_SIGNATURE" };
    }

    // Parse user object
    let user = null;
    const userJson = params.get("user");
    if (userJson) {
      try {
        user = JSON.parse(userJson);
      } catch {
        return { ok: false, reason: "INVALID_USER_JSON" };
      }
    }

    return { ok: true, user, authDate };
  } catch (err) {
    console.error("[TG_VERIFY] Exception:", err);
    return { ok: false, reason: "VERIFY_EXCEPTION" };
  }
}

/**
 * Signs JWT for player
 */
function signPlayerToken(player) {
  if (!process.env.JWT_SECRET) {
    throw new Error("JWT_SECRET is not configured");
  }

  return jwt.sign(
    {
      sub: String(player._id),
      typ: "player",
      provider: "telegram",
      telegramId: player.telegramId || "",
      userId: player._id,
      phone: player.phone,
      agent: player.agent,
      agentlist: player.agentlist,
      company: player.company,
      brand: player.brand,
      color: player.color,
      // For WebSocket / legacy compatibility
      username: player.agent,
      player: player.phone,
    },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || "7d" }
  );
}

/**
 * POST /api/auth/telegram/miniappLogin
 */
async function telegramMiniappLogin(req, res) {
  const traceId = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const ip = req.ip || req.socket.remoteAddress || "unknown";

  console.log(`[TG_LOGIN][${traceId}] Request from IP: ${ip}`);

  try {
    const initData = String(req.body?.initData || "").trim();
    if (!initData) {
      console.warn(`[TG_LOGIN][${traceId}] Missing initData`);
      return res.status(400).json({ success: false, error: "missing_init_data" });
    }

    if (!process.env.TG_BOT_TOKEN) {
      console.error(`[TG_LOGIN][${traceId}] TG_BOT_TOKEN not configured`);
      return res.status(500).json({ success: false, error: "server_configuration_error" });
    }

    const maxAge = Number(process.env.TG_INITDATA_MAX_AGE_SECONDS) || 600;
    const verification = verifyTelegramInitData(initData, process.env.TG_BOT_TOKEN, maxAge);

    if (!verification.ok) {
      console.warn(`[TG_LOGIN][${traceId}] Verification failed: ${verification.reason}`);
      return res.status(401).json({ success: false, error: verification.reason.toLowerCase() });
    }

    const tgUser = verification.user;
    if (!tgUser?.id) {
      console.warn(`[TG_LOGIN][${traceId}] No user in initData`);
      return res.status(400).json({ success: false, error: "invalid_telegram_user" });
    }

    const telegramId = String(tgUser.id);
    console.log(`[TG_LOGIN][${traceId}] telegramId: ${telegramId}`);

    // Find player
    const player = await PlayerModel.findOne({ telegramId });
    if (!player) {
      console.warn(`[TG_LOGIN][${traceId}] Player not registered: ${telegramId}`);
      return res.status(403).json({ success: false, error: "not_registered" });
    }

    // Optional: block inactive/banned players
    if (player.status === "inactive") {
      console.warn(`[TG_LOGIN][${traceId}] Blocked status: ${player.status} for ${telegramId}`);
      return res.status(403).json({ success: false, error: "account_restricted" });
    }

    // Update fresh Telegram data
    player.telegramUsername = tgUser.username || player.telegramUsername || "";
    player.telegramFirstName = tgUser.first_name || player.telegramFirstName || "";
    player.lastLogin = new Date(); // Optional: track last login
    await player.save();

    // Find agent (for brand/color)
    const agent = await AdminModel.findOne({ username: player.agent })
    const brand = agent?.brand || "mailbet";
    const color = agent?.color || "#ffae00";

    if (!agent) {
      console.warn(`[TG_LOGIN][${traceId}] Agent not found for player: ${player.agent}`);
      // Proceed with fallback values instead of failing
    }

    // Safe money extraction for this agent
    let money = 0;
    if (Array.isArray(player.money) && player.agent) {
      const moneyObj = player.money.find(m => m && m.hasOwnProperty(player.agent));
      money = moneyObj ? Number(moneyObj[player.agent]) || 0 : 0;
    }

    const token = signPlayerToken(player);

    console.log(`[TG_LOGIN][${traceId}] Success - userId: ${player._id}, agent: ${player.agent}`);

    return res.status(200).json({
      success: true,
      token,
      accessToken: token, // alias for frontend compatibility
      jwt: token,

      provider: "telegram",
      telegramId,

      userId: player._id.toString(),
      phone: player.phone || "",
      agent: player.agent || "",
      agentlist: player.agentlist || [],
      company: player.company || "",
      status: player.status || "active",
      coin: player.coin || 0,
      money,

      brand,
      color,

      telegramPhoto: player.telegramPhoto || "",
      telegramUsername: player.telegramUsername || "",
      telegramFirstName: player.telegramFirstName || "",

      // Optional: expiration info
      expiresIn: process.env.JWT_EXPIRES_IN || "7d",
    });
  } catch (err) {
    console.error(`[TG_LOGIN][${traceId}] Fatal error:`, err.stack || err);
    return res.status(500).json({ success: false, error: "internal_server_error" });
  }
}

module.exports = { telegramMiniappLogin };