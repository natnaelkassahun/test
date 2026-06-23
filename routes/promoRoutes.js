"use strict";

const express = require("express");

const router = express.Router();

const {

 createPromo,
 sendPromoNow,
 listPromos

} = require("../controllers/promoController");

router.post("/promo/create", createPromo);

router.post("/promo/send", sendPromoNow);

router.get("/promo/list", listPromos);

module.exports = router;