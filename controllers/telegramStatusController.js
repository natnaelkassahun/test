"use strict";

const PlayerModel = require("../models/playerModel");

const telegramStatus = async (req, res) => {
  try {
    const telegramId = String(req.query.telegramId || "").trim();
    if (!telegramId) return res.status(400).json({ registered: false, error: "telegramId required" });

    // handle schema mismatch (string vs number)
    const numId = Number(telegramId);
    const q = Number.isFinite(numId)
      ? { telegramId: { $in: [telegramId, numId] } }
      : { telegramId };

    const user = await PlayerModel.findOne(q).select("_id telegramId");
    return res.status(200).json({ registered: !!user });
  } catch (e) {
    console.error("[tg][status] error:", e?.message || e);
    return res.status(500).json({ registered: false });
  }
};

module.exports = { telegramStatus };
