"use strict";

const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");

const AdminModel = require("../models/adminModel");
const PlayerModel = require("../models/playerModel");

const JWT_EXPIRES_IN = "1h";

function normalizePhone(raw) {
  if (!raw) return "";

  let p = String(raw).trim().replace(/[^\d+]/g, "");

  if (p.startsWith("+")) p = p.slice(1);

  // Ethiopia normalize
  if (p.startsWith("09")) p = "251" + p.slice(1);

  return p;
}

function generatePassword() {
  return "123456";
}

function signPlayerToken(user) {
  if (!process.env.JWT_SECRET) {
    console.error("[auth] JWT_SECRET missing");
    throw new Error("JWT_SECRET missing");
  }

  return jwt.sign(
    {
      sub: String(user._id),
      userId: user._id,

      company: user.company,
      agent: user.agent,
      agentlist: user.agentlist,

      phone: user.phone,

      // WS compatibility
      username: user.agent,
      player: user.phone,

      typ: "player",
      provider: "telegram",
      telegramId: user.telegramId || ""
    },
    process.env.JWT_SECRET,
    { expiresIn: JWT_EXPIRES_IN }
  );
}

const telegramRegisterPlayer = async (req, res) => {
  try {
    const {
      phone,
      agent,
      telegramId,
      telegramUsername,
      telegramFirstName,
      telegramLastName,
      telegramPhoto
    } = req.body;

    if (!telegramId) {
      return res.status(400).json({ error: "telegramId required" });
    }

    const tgId = String(telegramId).trim();
    const normPhone = normalizePhone(phone);

    /* --------------------------------------------------
       1️⃣ EXISTING TELEGRAM USER -> LOGIN
    -------------------------------------------------- */

    const existingByTelegram = await PlayerModel.findOne({ telegramId: tgId });

    if (existingByTelegram) {

      existingByTelegram.telegramUsername =
        telegramUsername || existingByTelegram.telegramUsername || "";

      existingByTelegram.telegramFirstName =
        telegramFirstName || existingByTelegram.telegramFirstName || "";

      existingByTelegram.telegramLastName =
        telegramLastName || existingByTelegram.telegramLastName || "";

      existingByTelegram.telegramPhoto =
        telegramPhoto || existingByTelegram.telegramPhoto || "";

      existingByTelegram.signupProvider =
        existingByTelegram.signupProvider || "telegram";

      await existingByTelegram.save();

      const token = signPlayerToken(existingByTelegram);

      return res.status(200).json({
        msg: "Login successful",
        userId: existingByTelegram._id,
        company: existingByTelegram.company,
        agent: existingByTelegram.agent,
        log: existingByTelegram.log,
        money: existingByTelegram.money,
        transaction: existingByTelegram.transaction,
        tempToken: existingByTelegram.tempToken,
        coin: existingByTelegram.coin,
        status: existingByTelegram.status,
        phone: existingByTelegram.phone,
        telegramPhoto: existingByTelegram.telegramPhoto,
        token
      });
    }

    /* --------------------------------------------------
       2️⃣ PHONE EXISTS -> LINK TELEGRAM -> LOGIN
    -------------------------------------------------- */

    if (normPhone) {

      const existingByPhone = await PlayerModel.findOne({ phone: normPhone });

      if (existingByPhone) {

        existingByPhone.telegramId = tgId;

        existingByPhone.telegramUsername =
          telegramUsername || existingByPhone.telegramUsername || "";

        existingByPhone.telegramFirstName =
          telegramFirstName || existingByPhone.telegramFirstName || "";

        existingByPhone.telegramLastName =
          telegramLastName || existingByPhone.telegramLastName || "";

        existingByPhone.telegramPhoto =
          telegramPhoto || existingByPhone.telegramPhoto || "";

        existingByPhone.signupProvider =
          existingByPhone.signupProvider || "phone";

        await existingByPhone.save();

        const token = signPlayerToken(existingByPhone);

        return res.status(200).json({
          msg: "Login successful (linked Telegram)",
          userId: existingByPhone._id,
          company: existingByPhone.company,
          agent: existingByPhone.agent,
          log: existingByPhone.log,
          money: existingByPhone.money,
          transaction: existingByPhone.transaction,
          tempToken: existingByPhone.tempToken,
          coin: existingByPhone.coin,
          status: existingByPhone.status,
          phone: existingByPhone.phone,
          telegramPhoto: existingByPhone.telegramPhoto,
          token
        });
      }
    }

    /* --------------------------------------------------
       3️⃣ NEW PLAYER REGISTRATION
    -------------------------------------------------- */

    if (!normPhone) {
      return res.status(400).json({ error: "phone required" });
    }

    const agentName = (agent || process.env.DEFAULT_AGENT || "").trim();

    if (!agentName) {
      return res.status(400).json({
        error: "agent required (or set DEFAULT_AGENT)"
      });
    }

    const agentData = await AdminModel.findOne({
      username: agentName,
      access: { $in: ["Agent", "Manager"] }
    });

    if (!agentData) {
      return res.status(400).json({
        error: "Incorrect Agent username..!"
      });
    }

    const money = [{}];
    money[0][agentName] = 0;

    const rawPassword = generatePassword();
    const hashedPassword = await bcrypt.hash(rawPassword, 10);

    const player = new PlayerModel({
      company: agentData.company,
      agent: agentName,
      agentlist: [agentName],
      shop: agentData.shop,

      phone: normPhone,
      password: hashedPassword,

      telegramId: tgId,
      telegramUsername: telegramUsername || "",
      telegramFirstName: telegramFirstName || "",
      telegramLastName: telegramLastName || "",
      telegramPhoto: telegramPhoto || "",
      signupProvider: "telegram",

      log: [],
      money: money,
      transaction: [],
      tempToken: "",
      coin: 0,
      status: "Active",

      bonusGiven: false
    });

    const user = await player.save();

    /* --------------------------------------------------
       4️⃣ WELCOME BONUS
    -------------------------------------------------- */

    const WELCOME_BONUS = Number(process.env.WELCOME_BONUS || 10);

    if (WELCOME_BONUS > 0 && !user.bonusGiven) {

      user.coin = (user.coin || 0) + WELCOME_BONUS;
      user.bonusGiven = true;

      await user.save();
    }

    const token = signPlayerToken(user);

    return res.status(200).json({
      msg: "Login successful",
      userId: user._id,
      company: user.company,
      agent: user.agent,
      log: user.log,
      money: user.money,
      transaction: user.transaction,
      tempToken: user.tempToken,
      coin: user.coin,
      status: user.status,
      phone: user.phone,
      telegramPhoto: user.telegramPhoto,
      token
    });

  } catch (error) {

    console.error(
      "[auth] telegramRegisterPlayer error:",
      error?.response?.data || error?.message || error
    );

    return res.status(500).json({
      error: "Registration error"
    });
  }
};

module.exports = { telegramRegisterPlayer };