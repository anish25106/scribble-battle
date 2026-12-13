/**
 * Socket.IO wiring: translates browser events into Room method calls.
 * Every handler validates its input and answers with an acknowledgement callback { ok } or { error }.
 */
const store = require('./store');
const { verifyToken, cleanAvatar } = require('./auth');
const { Room, cleanSettings, DEFAULT_SETTINGS } = require('./rooms');

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I to avoid confusion

module.exports = function registerSockets(io) {
  const rooms = new Map(); // roomCode -> Room

  /* ------------------------------ room helpers ------------------------------ */
  function makeCode() {
    let code;
    do {
      code = Array.from({ length: 5 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
    } while (rooms.has(code));
    return code;
  }

  function createRoom(isPublic, settings) {
    const code = makeCode();
    const room = new Room(io, code, isPublic, settings, {
      onEmpty: (r) => rooms.delete(r.code),
      // Save statistics for every logged-in player when a game ends.
      onGameOver: async (results, total) => {
        for (const r of results) {
          try {
            await store.recordGame(r.userId, { rank: r.rank, score: r.score, players: total, won: r.rank === 1 && r.score > 0 });
          } catch (err) {
            console.error('Could not save game result:', err.message);
          }
        }
      },
    });
    rooms.set(code, room);
    return room;
  }

  function leaveCurrentRoom(socket) {
    const code = socket.data.roomCode;
    if (!code) return;
    const room = rooms.get(code);
    socket.leave(code);
    socket.data.roomCode = null;
    if (room) room.removePlayer(socket.id);
  }

  function joinRoom(socket, room) {
    leaveCurrentRoom(socket);
    const result = room.addPlayer(socket, socket.data.user);
    if (result.ok) socket.data.roomCode = room.code;
    return result;
  }

  /* ---------------------- identify every connecting browser ---------------------- */
  io.use(async (socket, next) => {
    try {
      const { token, name, avatar } = socket.handshake.auth || {};
      if (token) {
        const payload = verifyToken(token);
        const user = payload && (await store.findById(payload.id));
        if (user) {
          socket.data.user = { userId: user.id, name: user.username, avatar: user.avatar };
          return next();
        }
      }
      // Guest: needs a display name.
      const clean = String(name || '').replace(/[<>&"'`]/g, '').trim().slice(0, 16);
      if (clean.length < 2) return next(new Error('Please enter a name (2-16 characters).'));
      socket.data.user = { userId: null, name: clean, avatar: cleanAvatar(avatar) };
      next();
    } catch (err) {
      next(new Error('Could not connect. Please try again.'));
    }
  });

  io.on('connection', (socket) => {
    socket.data.roomCode = null;
    const room = () => rooms.get(socket.data.roomCode);

    /** Registers an event with safe error handling + a guaranteed callback. */
    const on = (event, handler) =>
      socket.on(event, (payload, cb) => {
        if (typeof payload === 'function') {
          cb = payload;
          payload = {};
        }
        const reply = typeof cb === 'function' ? cb : () => {};
        try {
          const result = handler(payload || {});
          if (result && typeof result.then === 'function') result.then(reply).catch(() => reply({ error: 'Server error.' }));
          else reply(result || { ok: true });
        } catch (err) {
          console.error(`Socket error in "${event}":`, err);
          reply({ error: 'Server error. Please try again.' });
        }
      });

    // ----- Lobby -----
    on('room:create', ({ settings }) => {
      const r = createRoom(false, cleanSettings(settings, DEFAULT_SETTINGS));
      const result = joinRoom(socket, r);
      return result.ok ? { ok: true, code: r.code } : result;
    });

    on('room:join', ({ code }) => {
      const r = rooms.get(String(code || '').toUpperCase().trim());
      if (!r) return { error: 'Room not found. Check the code and try again.' };
      const result = joinRoom(socket, r);
      return result.ok ? { ok: true, code: r.code } : result;
    });

    // Random matchmaking: join any open public room, otherwise create a new one.
    on('room:quick', () => {
      let target = [...rooms.values()].find((r) => r.isPublic && r.state === 'lobby' && r.players.size < 8 && !r.players.has(socket.id));
      if (!target) target = createRoom(true, DEFAULT_SETTINGS);
      const result = joinRoom(socket, target);
      return result.ok ? { ok: true, code: target.code } : result;
    });

    on('room:leave', () => leaveCurrentRoom(socket));
    on('player:ready', ({ ready }) => room() && room().setReady(socket.id, ready));
    on('room:settings', (settings) => (room() ? room().updateSettings(socket.id, settings) : { error: 'No room.' }));
    on('game:start', () => (room() ? room().start(socket.id) : { error: 'No room.' }));
    on('game:playAgain', () => (room() ? room().playAgain(socket.id) : { error: 'No room.' }));

    // ----- Game -----
    on('turn:choose', ({ index }) => room() && room().chooseWord(socket.id, index));
    on('chat:send', ({ text }) => (room() ? room().handleChat(socket.id, text) : { error: 'Join a room first.' }));

    // ----- Drawing (high-frequency, no acknowledgement needed) -----
    on('draw:start', (d) => room() && room().drawStart(socket.id, d));
    on('draw:move', (d) => room() && room().drawMove(socket.id, d));
    on('draw:end', () => room() && room().drawEnd(socket.id));
    on('draw:undo', () => room() && room().undo(socket.id));
    on('draw:redo', () => room() && room().redo(socket.id));
    on('draw:clear', () => room() && room().clear(socket.id));

    socket.on('disconnect', () => leaveCurrentRoom(socket));
  });
};
