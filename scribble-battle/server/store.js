/**
 * Storage layer (database configuration).
 *
 *  - If the environment variable MONGODB_URI is set  -> users are stored in MongoDB (mongoose).
 *  - Otherwise                                       -> users are stored in data/db.json
 *    (so the project runs on any laptop without installing a database).
 *
 * Both back-ends expose the same functions, so the rest of the code does not care which is used.
 */
const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DATA_FILE = path.join(DATA_DIR, 'db.json');

/* ---------------------------- JSON file back-end ---------------------------- */
function createFileStore() {
  let db = { users: [] };

  // Write to a temp file first, then rename, so a crash never corrupts the database.
  function persist() {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = DATA_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
    fs.renameSync(tmp, DATA_FILE);
  }

  return {
    label: 'JSON file (data/db.json)',
    async init() {
      try {
        db = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
        if (!Array.isArray(db.users)) db.users = [];
      } catch {
        db = { users: [] };
      }
    },
    async findByUsername(name) {
      const n = name.toLowerCase();
      return db.users.find((u) => u.username.toLowerCase() === n) || null;
    },
    async findById(id) {
      return db.users.find((u) => u.id === id) || null;
    },
    async create(user) {
      db.users.push(user);
      persist();
      return user;
    },
    async update(user) {
      const i = db.users.findIndex((u) => u.id === user.id);
      if (i >= 0) db.users[i] = user;
      persist();
      return user;
    },
    async top(n) {
      return [...db.users].sort((a, b) => b.stats.totalPoints - a.stats.totalPoints).slice(0, n);
    },
  };
}

/* ------------------------------ MongoDB back-end ---------------------------- */
function createMongoStore(uri) {
  let User;
  return {
    label: 'MongoDB',
    async init() {
      const mongoose = require('mongoose'); // only loaded when MongoDB is really used
      await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
      const schema = new mongoose.Schema(
        {
          id: { type: String, unique: true, index: true },
          username: String,
          usernameLower: { type: String, unique: true },
          passwordHash: String,
          avatar: String,
          createdAt: String,
          stats: Object,
          history: Array,
        },
        { minimize: false }
      );
      User = mongoose.models.User || mongoose.model('User', schema);
    },
    async findByUsername(name) {
      return User.findOne({ usernameLower: name.toLowerCase() }).lean();
    },
    async findById(id) {
      return User.findOne({ id }).lean();
    },
    async create(user) {
      await User.create({ ...user, usernameLower: user.username.toLowerCase() });
      return user;
    },
    async update(user) {
      await User.updateOne({ id: user.id }, { $set: { avatar: user.avatar, stats: user.stats, history: user.history } });
      return user;
    },
    async top(n) {
      return User.find().sort({ 'stats.totalPoints': -1 }).limit(n).lean();
    },
  };
}

/* ------------------------------- public API -------------------------------- */
let impl = null;

const store = {
  label: 'not started',

  async init() {
    if (process.env.MONGODB_URI) {
      try {
        impl = createMongoStore(process.env.MONGODB_URI);
        await impl.init();
      } catch (err) {
        console.warn('⚠  Could not connect to MongoDB (' + err.message + '). Falling back to JSON file storage.');
        impl = createFileStore();
        await impl.init();
      }
    } else {
      impl = createFileStore();
      await impl.init();
    }
    this.label = impl.label;
  },

  findByUsername: (n) => impl.findByUsername(n),
  findById: (id) => impl.findById(id),
  create: (u) => impl.create(u),
  update: (u) => impl.update(u),
  top: (n) => impl.top(n),

  /** Called when a game ends: updates the lifetime statistics and game history of a registered user. */
  async recordGame(userId, { rank, score, players, won }) {
    const user = await impl.findById(userId);
    if (!user) return;
    user.stats.gamesPlayed += 1;
    if (won) user.stats.wins += 1;
    user.stats.totalPoints += score;
    user.stats.bestScore = Math.max(user.stats.bestScore, score);
    user.history = [{ date: new Date().toISOString(), rank, score, players, won }, ...(user.history || [])].slice(0, 25);
    await impl.update(user);
  },
};

module.exports = store;
