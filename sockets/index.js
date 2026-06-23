// sockets/index.js
const { WebSocketServer } = require('ws');
const url = require('url');
const { createPlinkoNamespace } = require('./utils/plinkoSocket');
// Later we can import bingo too: const { createBingoNamespace } = require('./bingoSocket');

function originAllowed(origin, allowedOrigins = []) {
  if (!origin) return true; // allow if no origin header
  return allowedOrigins.includes(origin);
}

function attachWebSockets(server, { allowedOrigins = [] } = {}) {
  // Main WebSocket upgrade handler
  const wss = new WebSocketServer({ noServer: true });

  // Create namespaces
  const namespaces = {
    '/plinko': createPlinkoNamespace(),
    // '/bingo': createBingoNamespace(), // ready for bingo later
  };

  server.on('upgrade', (request, socket, head) => {
    const { pathname } = url.parse(request.url);

    // Validate origin
    const reqOrigin = request.headers.origin || '';
    if (!originAllowed(reqOrigin, allowedOrigins)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }

    const ns = namespaces[pathname];
    if (!ns) {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }

    ns.wss.handleUpgrade(request, socket, head, (ws) => {
      ns.wss.emit('connection', ws, request);
    });
  });

  console.log('[WS] Upgrade handler attached for:', Object.keys(namespaces));
}

module.exports = { attachWebSockets };
