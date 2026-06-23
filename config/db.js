const mongoose = require("mongoose");
// ✅ Modular v3 imports
const { SecretsManagerClient, GetSecretValueCommand } = require("@aws-sdk/client-secrets-manager");

// ✅ client replaces the old 'new SecretsManager()'
const secretsManager = new SecretsManagerClient({ region: "eu-north-1" });
require("dotenv").config();

const connectDB = async () => {
    try {
        const secretName = "frankbackend/env";
        
        // ✅ Create and send a Command (v3 standard)
        const command = new GetSecretValueCommand({ SecretId: secretName });
        const secret = await secretsManager.send(command);
        
        const secretData = JSON.parse(secret.SecretString);

        // Map secrets to process.env
        const mongoUri = secretData.MONGO_URI_server;
        process.env.JWT_SECRET = secretData.JWT_SECRET;
        process.env.NODE_ENV   = secretData.NODE_ENV;
        process.env.PORT       = secretData.PORT;
        process.env.ENC_KEY    = secretData.ENC_KEY;
        process.env.FOOTBALL_DATA_TOKEN = secretData.FOOTBALL_DATA_TOKEN;

        process.env.TG_BOT_TOKEN  = secretData.TG_BOT_TOKEN;
        process.env.API_BASE_URL  = secretData.API_BASE_URL;   // e.g. https://frankonlinebetting.com/api
        process.env.DEFAULT_AGENT = secretData.DEFAULT_AGENT;  // e.g. Niko
        process.env.MINIAPP_URL   = secretData.MINIAPP_URL;    // e.g. https://t.me/YourBot/YourApp
        
        process.env.AVIATOR_HOUSE_EDGE_PCT = secretData.AVIATOR_HOUSE_EDGE_PCT;

        const conn = await mongoose.connect(mongoUri);

        console.log("MongoDB Connected:", conn.connection.host);
        return conn;
    } catch (error) {
        // GENTLE REMINDER: Be careful not to log the full 'error' object 
        // in production as it might contain your SecretId or URI.
        console.error("Error connecting to MongoDB:", error.message);
        
        if (process.env.NODE_ENV !== 'production') {
            console.log("Error details:", error);
        }
        process.exit(1);
    }
};

module.exports = connectDB;
module.exports.JWT_SECRET = process.env.JWT_SECRET;