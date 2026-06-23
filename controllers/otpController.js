const OtpModel = require("../models/otpModel");
const PlayerModel = require("../models/playerModel");
const AdminModel = require("../models/adminModel");
const axios = require("axios");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const { getDate, getTime } = require("../util/util");

const AFROMESSAGE_URL = "https://api.afromessage.com/api/send";
const AFROMESSAGE_USERNAME = process.env.AFROMSG_USER || "your_afromessage_username";
const AFROMESSAGE_PASSWORD = process.env.AFROMSG_PASS || "your_afromessage_password";
const TOKEN_SECRET = process.env.TOKEN_SECRET || "4C1F844C91169487C108E2A8FB64BC24A97EB06B726515DC3EA346685567818E";

// Utility: generate 4-digit OTP
function generateOtp() {
  return Math.floor(1000 + Math.random() * 9000).toString();
}

// =============================================
//  SEND OTP
// =============================================
exports.sendOtp = async (req, res) => {
  try {
    const { phone } = req.body;
    if (!phone) return res.status(400).json({ error: "Phone number is required" });

    // Generate new OTP
    const otp = generateOtp();
    const expiresAt = new Date(Date.now() + 3 * 60 * 1000); // 3 min

    // Save or update OTP
    await OtpModel.findOneAndUpdate(
      { phone },
      { otp, expiresAt, verified: false },
      { upsert: true, new: true }
    );

    // Send SMS via AfroMessage
    const message = `Your FrankOnline OTP code is ${otp}. It expires in 3 minutes.`;
    await axios.post(AFROMESSAGE_URL, {
      sender: "FrankOnline",
      to: phone,
      message,
      username: AFROMESSAGE_USERNAME,
      password: AFROMESSAGE_PASSWORD,
    });

    return res.status(200).json({ message: "OTP sent successfully" });
  } catch (error) {
    console.error("OTP Send Error:", error.message);
    return res.status(500).json({ error: "Failed to send OTP" });
  }
};

// =============================================
//  VERIFY OTP
// =============================================
exports.verifyOtp = async (req, res) => {
  try {
    const { phone, otp } = req.body;
    if (!phone || !otp) return res.status(400).json({ error: "Phone and OTP required" });

    const otpRecord = await OtpModel.findOne({ phone, otp });
    if (!otpRecord) return res.status(400).json({ error: "Invalid OTP" });
    if (otpRecord.expiresAt < new Date()) return res.status(400).json({ error: "OTP expired" });

    otpRecord.verified = true;
    await otpRecord.save();

    // Create a temporary token valid for 5 minutes
    const token = jwt.sign({ phone }, TOKEN_SECRET, { expiresIn: "5m" });

    return res.status(200).json({ message: "OTP verified", token });
  } catch (error) {
    console.error("OTP Verify Error:", error.message);
    return res.status(500).json({ error: "Failed to verify OTP" });
  }
};

// =============================================
//  SIGNUP USING VERIFIED OTP
// =============================================
exports.signup = async (req, res) => {
  try {
    const { phone, password, agent } = req.body;
    if (!phone || !password || !agent)
      return res.status(400).json({ error: "Phone, password, and agent required" });

    // Check OTP verified
    const otpRecord = await OtpModel.findOne({ phone, verified: true });
    if (!otpRecord) return res.status(400).json({ error: "OTP not verified or expired" });

    // Agent check
    const agentData = await AdminModel.findOne({ username: agent, access: { $in: ["Agent", "Manager"] } });
    if (!agentData) return res.status(404).json({ error: "Invalid agent" });

    // Check player
    const existing = await PlayerModel.findOne({ phone });
    if (existing) return res.status(400).json({ error: "Phone already registered" });

    // Hash password
    const hashedPassword = await bcrypt.hash(password, 10);

    const money = [{}];
    money[0][agent] = 0;

    const player = await PlayerModel.create({
      company: agentData.company,
      agent,
      agentlist: [agent],
      shop: agentData.shop,
      phone,
      password: hashedPassword,
      log: [],
      money,
      transaction: [],
      tempToken: "",
      coin: 0,
      status: "Active",
    });

    // Generate auth token
    const token = jwt.sign(
      {
        userId: player._id,
        agent: player.agent,
        money: player.money,
        phone: player.phone,
      },
      TOKEN_SECRET,
      { expiresIn: "30m" }
    );

    // Clear OTP after use
    await OtpModel.deleteOne({ phone });

    return res.status(200).json({
      message: "Signup successful",
      playerId: player._id,
      phone: player.phone,
      token,
    });
  } catch (error) {
    console.error("Signup Error:", error.message);
    return res.status(500).json({ error: "Signup failed" });
  }
};
