"use strict";

const router = require("express").Router();

const telegramAuth = require("../controllers/telegramAuthController");
const telegramMini = require("../controllers/telegramMiniappLoginController");
const telegramStatusMod = require("../controllers/telegramStatusController");

// show what is actually imported
console.log("[authRoutes] telegramAuth keys:", Object.keys(telegramAuth || {}));
console.log("[authRoutes] telegramMini keys:", Object.keys(telegramMini || {}));
console.log("[authRoutes] telegramStatus keys:", Object.keys(telegramStatusMod || {}));

// support BOTH export styles: module.exports = { fn } OR module.exports = fn
const telegramRegisterPlayer = telegramAuth.telegramRegisterPlayer || telegramAuth;
const telegramMiniappLogin = telegramMini.telegramMiniappLogin || telegramMini;
const telegramStatus = telegramStatusMod.telegramStatus || telegramStatusMod;

// hard fail with clear error
if (typeof telegramMiniappLogin !== "function") throw new Error("telegramMiniappLogin is undefined (bad export/import)");
if (typeof telegramRegisterPlayer !== "function") throw new Error("telegramRegisterPlayer is undefined (bad export/import)");
if (typeof telegramStatus !== "function") throw new Error("telegramStatus is undefined (bad export/import)");

// ✅ routes
router.post("/auth/telegram/miniappLogin", telegramMiniappLogin);
router.post("/auth/telegram/register", telegramRegisterPlayer);

// ✅ status must be GET (your bot uses axios.get + req.query)
router.get("/auth/telegram/status", telegramStatus);

module.exports = router;
