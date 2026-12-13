/**
 * Authentication REST API (register, login, profile, leaderboard).
 * Passwords are hashed with bcrypt; sessions use JSON Web Tokens (JWT) sent in the
 * "Authorization: Bearer <token>" header.
 */
const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const store = require('./store');

const SECRET = process.env.JWT_SECRET || 'scribble-battle-dev-secret-change-me';

const signToken = (user) => jwt.sign({ id: user.id }, SECRET, { expiresIn: '7d' });

function verifyToken(token) {
  try {
    return jwt.verify(token, SECRET);
  } catch {
    return null;
  }
}

/** Avatars are emoji; strip anything dangerous and limit length. */
function cleanAvatar(a) {
  const s = String(a || '').replace(/[<>&"'`]/g, '').trim();
  return Array.from(s).slice(0, 2).join('') || '🙂';
}

/** Only send safe fields to the browser (never the password hash). */
function publicUser(u) {
  return {
    id: u.id,
    username: u.username,
    avatar: u.avatar,
    createdAt: u.createdAt,
    stats: u.stats,
    history: u.history || [],
  };
}

/** Express middleware: requires a valid token. */
async function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const payload = verifyToken(header.replace('Bearer ', ''));
  if (!payload) return res.status(401).json({ error: 'Please log in again.' });
  const user = await store.findById(payload.id);
  if (!user) return res.status(401).json({ error: 'Account not found.' });
  req.user = user;
  next();
}

/** Wrap async handlers so thrown errors become a clean 500 response. */
const safe = (fn) => (req, res) =>
  fn(req, res).catch((err) => {
    console.error('API error:', err);
    res.status(500).json({ error: 'Server error. Please try again.' });
  });

function createAuthRouter() {
  const router = express.Router();

  // POST /api/register
  router.post(
    '/register',
    safe(async (req, res) => {
      const { username, password, avatar } = req.body || {};
      if (!/^[a-zA-Z0-9_]{3,16}$/.test(username || ''))
        return res.status(400).json({ error: 'Username must be 3-16 characters: letters, numbers or underscore.' });
      if (typeof password !== 'string' || password.length < 6)
        return res.status(400).json({ error: 'Password must be at least 6 characters.' });
      if (await store.findByUsername(username))
        return res.status(409).json({ error: 'That username is already taken.' });

      const user = {
        id: crypto.randomUUID(),
        username,
        passwordHash: await bcrypt.hash(password, 10),
        avatar: cleanAvatar(avatar),
        createdAt: new Date().toISOString(),
        stats: { gamesPlayed: 0, wins: 0, totalPoints: 0, bestScore: 0 },
        history: [],
      };
      await store.create(user);
      res.status(201).json({ token: signToken(user), user: publicUser(user) });
    })
  );

  // POST /api/login
  router.post(
    '/login',
    safe(async (req, res) => {
      const { username, password } = req.body || {};
      const user = username ? await store.findByUsername(String(username)) : null;
      // Same message for both cases so attackers cannot discover which usernames exist.
      if (!user || !(await bcrypt.compare(String(password || ''), user.passwordHash)))
        return res.status(401).json({ error: 'Wrong username or password.' });
      res.json({ token: signToken(user), user: publicUser(user) });
    })
  );

  // GET /api/me  -> current user with fresh stats
  router.get('/me', requireAuth, safe(async (req, res) => res.json({ user: publicUser(req.user) })));

  // PUT /api/me/avatar
  router.put(
    '/me/avatar',
    requireAuth,
    safe(async (req, res) => {
      req.user.avatar = cleanAvatar(req.body && req.body.avatar);
      await store.update(req.user);
      res.json({ user: publicUser(req.user) });
    })
  );

  // GET /api/leaderboard -> top 10 players by total points
  router.get(
    '/leaderboard',
    safe(async (req, res) => {
      const top = await store.top(10);
      res.json({
        players: top
          .filter((u) => u.stats.gamesPlayed > 0)
          .map((u) => ({ username: u.username, avatar: u.avatar, totalPoints: u.stats.totalPoints, wins: u.stats.wins })),
      });
    })
  );

  return router;
}

module.exports = { createAuthRouter, verifyToken, cleanAvatar };
