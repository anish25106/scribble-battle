/**
 * Scribble Battle - entry point.
 * Starts the Express web server, attaches Socket.IO to it and connects the storage layer.
 */
const http = require('http');
const path = require('path');
const express = require('express');
const { Server } = require('socket.io');

const store = require('./server/store');
const { createAuthRouter } = require('./server/auth');
const registerSockets = require('./server/sockets');

const PORT = process.env.PORT || 3000;

async function main() {
  // 1. Storage (MongoDB if MONGODB_URI is set, otherwise a JSON file)
  await store.init();

  // 2. Express app: JSON API + static frontend
  const app = express();
  app.use(express.json({ limit: '20kb' }));
  app.use('/api', createAuthRouter());
  app.get('/health', (req, res) => res.json({ ok: true, storage: store.label }));
  app.use(express.static(path.join(__dirname, 'public')));

  // Unknown API route -> JSON 404 (instead of HTML)
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

  // Central error handler so a bug never crashes the server
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    console.error('Express error:', err.message);
    res.status(err.status || 500).json({ error: 'Something went wrong on the server.' });
  });

  // 3. HTTP server + Socket.IO (real-time multiplayer)
  const server = http.createServer(app);
  const io = new Server(server, { maxHttpBufferSize: 2e6 });
  registerSockets(io);

  server.listen(PORT, () => {
    console.log('\n  🎨  Scribble Battle is running!');
    console.log(`  ➜  Open:     http://localhost:${PORT}`);
    console.log(`  ➜  Storage:  ${store.label}\n`);
  });
}

main().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
