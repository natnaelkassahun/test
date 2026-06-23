// server.js
const express = require('express');
const dotenv = require('dotenv');
const { notFound, errorHandler } = require('./middleware/errorMiddleware.js');
const connectDB = require('./config/db');
const morgan = require('morgan');
const http = require('http');
const fs = require('fs');
const cron = require('node-cron');
const winston = require('winston');
const { kenoTimer, loadKenoDraw } = require('./Timer/Keno/KenoTimer1/KenoTimer.js');
const { SpinTimer, loadSpinDraw } = require('./Timer/Spin/SpinTimer1/SpinTimer.js');
const { SpinTimer2, loadSpinDraw2 } = require('./Timer/Spin/SpinTimer2/SpinTimer2.js');
const { kenoTimer2, loadKenoDraw2 } = require('./Timer/Keno/KenoTimer2/KenoTimer2.js');
const { saveBingoDraw, loadBingoDraw } = require('./Timer/Bingo/Bingo.jsx');
const { kenoTimer3, loadKenoDraw3 } = require('./Timer/Keno/KenoTimer3/KenoTimer3.js');

// NEW: Plinko socket namespace
const { createPlinkoNamespace } = require('./sockets/plinko/plinkoSocket.js');

// NEW: Bingo socket namespace
const { createBingoNamespace } = require('./sockets/bingo/bingoSocket.js');

// NEW: Aviator socket namespace
const { createAviatorNamespace } = require('./sockets/aviator/aviatorSocket.js');

// NEW: Dice socket namespace
const { createDiceNamespace } = require('./sockets/dice/diceSocket.js');

// NEW: Checkers socket namespace
const { createCheckersNamespace } = require('./sockets/checkers/checkersSocket.js');

// NEW: Lucky Loot socket namespace
const { createLuckyLootNamespace } = require('./sockets/luckyloot/luckylootSocket.js');

// NEW: keno socket namespace
const { createEasyKenoNamespace } = require('./sockets/easykeno/easykenoSocket.js');

// NEW: fastkeno socket namespace
const { createFastKenoNamespace } = require('./sockets/fastkeno/fastkenoSocket.js');

// NEW: spin socket namespace
const { createSpinNamespace } = require('./sockets/spin/spinSocket.js')

const promoRoutes = require("./routes/promoRoutes");


// Load environment variables
dotenv.config();

// Logger configuration
const logger = winston.createLogger({
  transports: [
    new winston.transports.Console(),
    new winston.transports.File({ filename: 'error.log' })
  ],
  exceptionHandlers: [
    new winston.transports.File({ filename: 'exceptions.log' })
  ]
});

// Constants
const port = process.env.PORT || 8081;
const LOCK_FILE = './app.lock';
const allowedOrigins = [
  'https://frankonlinebetting.com',
  'https://retail.frankonlinebetting.com',
  'https://test.frankonlinebetting.com',
  'https://spin.frankonlinebetting.com',
  'https://keno.frankonlinebetting.com',
  'https://admin.frankonlinebetting.com',
  'https://retail.frankonlinebetting.com',

  'http://frankonlinebetting.com',
  'http://retail.frankonlinebetting.com',
  'http://test.frankonlinebetting.com',
  'http://spin.frankonlinebetting.com',
  'http://keno.frankonlinebetting.com',
  'http://admin.frankonlinebetting.com',
  'http://retail.frankonlinebetting.com',

  'http://localhost:5174',
  'http://localhost:5175',
  'http://localhost:5173',
  'http://localhost:5176'
];

const newLocalhostPorts = [
  11340, 12955, 13572, 14194, 16853, 17735, 18199, 18520, 19271, 21736,
  21982, 22841, 23813, 25397, 27659, 28905, 29472, 31106, 32157, 32861,
  33719, 34590, 35416, 35829, 36411, 37102, 38645, 39682, 41370, 42495,
  43906, 44315, 47120, 48533, 49761, 51300, 53480, 57293, 58920, 63944
];

// Add local dev ports
for (const port of newLocalhostPorts) {
  allowedOrigins.push(`http://localhost:${port}`);
  allowedOrigins.push(`https://localhost:${port}`);
}

// Check for lock file existence
if (fs.existsSync(LOCK_FILE)) {
  console.error('Lock file exists. Exiting process.');
  process.exit(1);
}

// Create lock file
fs.writeFileSync(LOCK_FILE, 'locked');

// Set timezone
process.env.TZ = 'Africa/Nairobi';

// Schedule cron jobs
cron.schedule('0 7 * * *', () => {
  global.KenoDraw = 1001;
  global.SpinDraw = 2001;

  global.KenoDraw2 = 3001;
  global.SpinDraw2 = 4001;

  global.KenoDraw3 = 5001;

  global.BingoDraw = 100;
});

// Express app setup
const app = express();
const server = http.createServer(app);

// Middleware
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));
app.use(morgan('tiny'));

// CORS middleware
app.use((req, res, next) => {
  const origin = req.headers.origin;

  // If this is a browser request and origin is not allowed, reject (do NOT spoof another origin)
  if (origin && !allowedOrigins.includes(origin)) {
    return res.status(403).end();
  }

  // If origin is allowed, echo it back (required for credentials + avoids mismatch)
  if (origin && allowedOrigins.includes(origin)) {
    res.header('Access-Control-Allow-Origin', origin);
    res.header('Vary', 'Origin');
    res.header('Access-Control-Allow-Credentials', 'true');
  }

  res.header('Access-Control-Allow-Methods', 'PUT, POST, GET, DELETE, OPTIONS');
  res.header(
    'Access-Control-Allow-Headers',
    'Origin, X-Requested-With, Content-Type, Accept, Authorization'
  );

  res.header('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.header('Access-Control-Max-Age', '43200');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  next();
});

// Routes
const router = require('./routes/userRoutes.js');
const { footballRouter } = require('./football.js');
const authRoutes = require('./routes/authRoutes.js');

// NEW: football-data proxy endpoints
// e.g. /api/football/live, /api/football/today, /api/football/match/:id, /api/football/competitions
app.use('/api/football', footballRouter);

app.use('/api', router);
app.use("/api", authRoutes);
app.use("/api", promoRoutes);


// Default route
app.get('/', (req, res) => res.send('Server ready'));

app.get('/api/getServerTime', (req, res) => {
  const serverTime = new Date();
  res.json({ serverTime });
});

// Error handling middleware
app.use((err, req, res, next) => {
  logger.error(err.stack);
  res.status(500).json({ error: 'Something went wrong!' });
});

// Error handlers
app.use(notFound);
app.use(errorHandler);

// ---------------- WebSocket integration ----------------

// Create Plinko namespace
const { wss: wssPlinko } = createPlinkoNamespace();

// Create Bingo namespace
const { wss: wssBingo } = createBingoNamespace();

// Create Aviator namespace
const { wss: wssAviator } = createAviatorNamespace();

// Create Dice namespace
const { wss: wssDice } = createDiceNamespace();

// Create Checkers namespace
const { wss: wssCheckers } = createCheckersNamespace();

// Create Lucky Loot namespace
const { wss: wssLuckyLoot } = createLuckyLootNamespace();

// Create keno namespace
const { wss: wssEasyKeno } = createEasyKenoNamespace();

// Create fastkeno namespace
const { wss: wssFastKeno } = createFastKenoNamespace();

// Create spin namespace
const { wss: wssSpin } = createSpinNamespace();

server.on('upgrade', (req, socket, head) => {
  // NEW: origin allowlist for WebSocket (same policy as HTTP)
  const origin = req.headers.origin;
  if (origin && !allowedOrigins.includes(origin)) {
    try { socket.destroy(); } catch {}
    return;
  }

  // NEW: support querystrings like /aviator?token=...
  // NEW: normalize trailing slash so "/plinko/" works too
  let pathname = String(req.url || '').split('?')[0];
  if (pathname.length > 1 && pathname.endsWith('/')) pathname = pathname.slice(0, -1);

  if (pathname === '/plinko') {
    wssPlinko.handleUpgrade(req, socket, head, (ws) => {
      wssPlinko.emit('connection', ws, req);
    });
  } else if (pathname === '/bingo') {
    wssBingo.handleUpgrade(req, socket, head, (ws) => {
      wssBingo.emit('connection', ws, req);
    });
  } else if (pathname === '/aviator') {
    wssAviator.handleUpgrade(req, socket, head, (ws) => {
      wssAviator.emit('connection', ws, req);
    });
  } else if (pathname === '/dice') {
    wssDice.handleUpgrade(req, socket, head, (ws) => {
      wssDice.emit('connection', ws, req);
    });
  // Checkers WS endpoint
  } else if (pathname === '/checkers') {
    wssCheckers.handleUpgrade(req, socket, head, (ws) => {
      wssCheckers.emit('connection', ws, req);
    });
  } else if (pathname === '/luckyloot') {
    wssLuckyLoot.handleUpgrade(req, socket, head, (ws) => {
      wssLuckyLoot.emit('connection', ws, req);
    });
  } else if (pathname === '/easykeno') {
    wssEasyKeno.handleUpgrade(req, socket, head, (ws) => {
      wssEasyKeno.emit('connection', ws, req);
    });
  } else if (pathname === '/fastkeno') {
    wssFastKeno.handleUpgrade(req, socket, head, (ws) => {
      wssFastKeno.emit('connection', ws, req);
    });
  } else if (pathname === '/spin') {
    wssSpin.handleUpgrade(req, socket, head, (ws) => {
      wssSpin.emit('connection', ws, req);
    });
  } else {
    // refuse unknown websocket upgrades (stability/security)
    try { socket.destroy(); } catch {}
  }
});

// --------------------------------------------------------

// Connect to MongoDB and start server
connectDB()
  .then(() => {
    // Uncomment to enable timers if needed
    //loadKenoDraw(); kenoTimer();
    //loadKenoDraw2(); kenoTimer2();
    //loadKenoDraw3(); kenoTimer3();
    //loadSpinDraw(); SpinTimer();
    //loadSpinDraw2(); SpinTimer2();

    // loadBingoDraw();

    server.listen(port, () => {
      console.log(`Server is running on port ${port}`);
      console.log(`Plinko WS available at ws://localhost:${port}/plinko`);
      console.log(`Bingo WS available at ws://localhost:${port}/bingo`);
      console.log(`Aviator WS available at ws://localhost:${port}/aviator`);
      console.log(`Dice WS available at ws://localhost:${port}/dice`);
      console.log(`Checkers WS available at ws://localhost:${port}/checkers`);
    });
  })
  .catch((error) => {
    console.error('MongoDB connection error:', error);
    process.exit(1);
  });

// Cleanup on server shutdown
process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);

function cleanup() {
  stopServer();
  server.close(() => {
    console.log('Server closed');
    process.exit(0);
  });
}

// Function to stop the server and remove lock file
function stopServer() {
  if (fs.existsSync(LOCK_FILE)) {
    fs.unlinkSync(LOCK_FILE);
    console.log('Lock file removed');
  }
}

// Global unhandled rejection handler
process.on('unhandledRejection', (reason, promise) => {
  logger.error('Unhandled Rejection at:', promise, 'reason:', reason);
});

// NOTE: If you see "broadcastMatch is not defined", it is a checkersSocket.js runtime ReferenceError,
// not a server.js websocket routing issue.

// NOTE: Checkers match cleanup (unpair + delete match) is handled in checkersSocket.js via cleanupAfterMatch()
// after win/resign/forfeit.