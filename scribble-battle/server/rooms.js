/**
 * Game engine. One Room object = one multiplayer game.
 * ALL timers and scoring live here on the server so players cannot cheat.
 *
 * Room states:
 *   lobby    -> players join / get ready
 *   starting -> 3-2-1 countdown
 *   choosing -> the drawer picks 1 of 3 words
 *   drawing  -> the drawer draws, everyone else guesses
 *   turnEnd  -> the word is revealed, points are shown
 *   gameOver -> final leaderboard
 */
const { getChoices } = require('./words');

const MAX_PLAYERS = 8;
const CHOOSE_SECONDS = 15;
const TURN_END_SECONDS = 5;
const COUNTDOWN_SECONDS = 3;
const DIFFICULTY_BONUS = { easy: 1, medium: 1.25, hard: 1.5 };
const CANVAS_W = 800;
const CANVAS_H = 600;

const DEFAULT_SETTINGS = { rounds: 3, drawTime: 80, difficulty: 'mixed' };

const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
/** "Ice-Cream " and "icecream" count as the same guess. */
const normalize = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');

/** Levenshtein edit distance - used to tell a player "you are close!". */
function editDistance(a, b) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[a.length][b.length];
}

/** Validates room settings coming from the browser. */
function cleanSettings(input = {}, base = DEFAULT_SETTINGS) {
  const s = { ...base };
  if (input.rounds !== undefined) s.rounds = clamp(parseInt(input.rounds, 10) || base.rounds, 1, 10);
  if (input.drawTime !== undefined) s.drawTime = clamp(parseInt(input.drawTime, 10) || base.drawTime, 30, 180);
  if (['easy', 'medium', 'hard', 'mixed'].includes(input.difficulty)) s.difficulty = input.difficulty;
  return s;
}

class Room {
  constructor(io, code, isPublic, settings, { onEmpty, onGameOver }) {
    this.io = io;
    this.code = code;
    this.isPublic = isPublic;
    this.settings = cleanSettings(settings);
    this.onEmpty = onEmpty;
    this.onGameOver = onGameOver;
    this.players = new Map(); // socketId -> player object
    this.hostId = null;
    this.timer = null;
    this.phaseTimeout = null;
    this.resetGame();
  }

  /* ------------------------------ helpers ------------------------------ */
  emit(event, data) {
    this.io.to(this.code).emit(event, data);
  }
  emitTo(id, event, data) {
    this.io.to(id).emit(event, data);
  }

  stopTimer() {
    clearInterval(this.timer);
    this.timer = null;
  }

  /** Server-side countdown. Ticks are sent to every player once per second. */
  startTimer(seconds, onEnd, onTick) {
    this.stopTimer();
    this.timeLeft = seconds;
    this.emit('timer:tick', { t: seconds, total: seconds, phase: this.state });
    this.timer = setInterval(() => {
      this.timeLeft -= 1;
      this.emit('timer:tick', { t: this.timeLeft, total: seconds, phase: this.state });
      if (onTick) onTick(this.timeLeft);
      if (this.timeLeft <= 0 && this.timer) {
        this.stopTimer();
        onEnd();
      }
    }, 1000);
  }

  resetGame() {
    this.stopTimer();
    clearTimeout(this.phaseTimeout);
    this.state = 'lobby';
    this.round = 0;
    this.queue = [];
    this.drawerId = null;
    this.word = null;
    this.wordDifficulty = null;
    this.choices = [];
    this.strokes = [];
    this.redoStack = [];
    this.currentStroke = null;
    this.guessedIds = new Set();
    this.turnPoints = new Map();
    this.revealed = new Set();
    this.usedWords = new Set();
    this.timeLeft = 0;
    for (const p of this.players.values()) {
      p.score = 0;
      p.ready = p.id === this.hostId;
    }
  }

  /** The data every browser needs to draw the room / scoreboard. */
  publicState() {
    return {
      code: this.code,
      isPublic: this.isPublic,
      hostId: this.hostId,
      settings: this.settings,
      state: this.state,
      round: this.round,
      totalRounds: this.settings.rounds,
      drawerId: this.drawerId,
      players: [...this.players.values()].map((p) => ({
        id: p.id,
        name: p.name,
        avatar: p.avatar,
        score: p.score,
        ready: p.ready,
        isHost: p.id === this.hostId,
        isGuest: !p.userId,
        guessed: this.guessedIds.has(p.id),
      })),
    };
  }
  broadcastRoom() {
    this.emit('room:update', this.publicState());
  }
  systemMessage(text) {
    this.emit('chat:message', { type: 'system', text });
  }

  /* --------------------------- players & lobby --------------------------- */
  addPlayer(socket, user) {
    if (this.state !== 'lobby') return { error: 'That game is already in progress. Try another room!' };
    if (this.players.size >= MAX_PLAYERS) return { error: `Room is full (max ${MAX_PLAYERS} players).` };
    const isFirst = this.players.size === 0;
    if (isFirst) this.hostId = socket.id;
    this.players.set(socket.id, {
      id: socket.id,
      userId: user.userId,
      name: user.name,
      avatar: user.avatar,
      score: 0,
      ready: isFirst, // the host is always ready
    });
    socket.join(this.code);
    this.systemMessage(`${user.name} joined the room.`);
    this.broadcastRoom();
    return { ok: true };
  }

  removePlayer(id) {
    const p = this.players.get(id);
    if (!p) return;
    this.players.delete(id);
    this.guessedIds.delete(id);
    this.queue = this.queue.filter((x) => x !== id);

    if (this.players.size === 0) {
      this.resetGame();
      this.onEmpty(this);
      return;
    }
    // If the host left, the next player becomes host.
    if (this.hostId === id) {
      this.hostId = this.players.keys().next().value;
      this.players.get(this.hostId).ready = true;
      this.systemMessage(`${this.players.get(this.hostId).name} is now the host.`);
    }
    this.systemMessage(`${p.name} left the room.`);

    if (this.state === 'starting' && this.players.size < 2) {
      this.resetGame();
    } else if (this.state === 'choosing' || this.state === 'drawing') {
      if (this.players.size < 2) this.endGame();
      else if (id === this.drawerId) this.endTurn('drawerLeft');
      else if (this.state === 'drawing' && this.allGuessed()) this.endTurn('allGuessed');
    } else if (this.state === 'turnEnd' && this.players.size < 2) {
      this.endGame();
    }
    this.broadcastRoom();
  }

  setReady(id, ready) {
    const p = this.players.get(id);
    if (!p || this.state !== 'lobby' || id === this.hostId) return;
    p.ready = !!ready;
    this.broadcastRoom();
  }

  updateSettings(id, input) {
    if (id !== this.hostId) return { error: 'Only the host can change settings.' };
    if (this.state !== 'lobby') return { error: 'Settings can only be changed in the lobby.' };
    this.settings = cleanSettings(input, this.settings);
    this.broadcastRoom();
    return { ok: true };
  }

  /* ------------------------------ game flow ------------------------------ */
  start(id) {
    if (id !== this.hostId) return { error: 'Only the host can start the game.' };
    if (this.state !== 'lobby') return { error: 'The game has already started.' };
    if (this.players.size < 2) return { error: 'You need at least 2 players to start.' };
    const waiting = [...this.players.values()].filter((p) => !p.ready);
    if (waiting.length) return { error: `Waiting for ${waiting.map((p) => p.name).join(', ')} to get ready.` };

    this.resetGame();
    this.state = 'starting';
    this.emit('game:countdown', { seconds: COUNTDOWN_SECONDS });
    this.broadcastRoom();
    this.phaseTimeout = setTimeout(() => this.nextTurn(), (COUNTDOWN_SECONDS + 1) * 1000);
    return { ok: true };
  }

  playAgain(id) {
    if (id !== this.hostId) return { error: 'Only the host can start a new game.' };
    if (this.state !== 'gameOver') return { error: 'The game is not finished yet.' };
    this.resetGame();
    this.broadcastRoom();
    return { ok: true };
  }

  /** Picks the next drawer. Each player draws once per round. */
  nextTurn() {
    if (this.players.size < 2) return this.endGame();

    let drawerId = null;
    while (!drawerId) {
      if (this.queue.length === 0) {
        this.round += 1; // a new round begins
        if (this.round > this.settings.rounds) return this.endGame();
        this.queue = [...this.players.keys()];
      }
      const next = this.queue.shift();
      if (this.players.has(next)) drawerId = next;
    }

    this.state = 'choosing';
    this.drawerId = drawerId;
    this.word = null;
    this.strokes = [];
    this.redoStack = [];
    this.currentStroke = null;
    this.guessedIds = new Set();
    this.turnPoints = new Map();
    this.revealed = new Set();
    this.choices = getChoices(this.settings.difficulty, this.usedWords);

    const drawer = this.players.get(drawerId);
    this.emit('turn:choosing', {
      drawerId,
      drawerName: drawer.name,
      drawerAvatar: drawer.avatar,
      round: this.round,
      totalRounds: this.settings.rounds,
      seconds: CHOOSE_SECONDS,
    });
    // Only the drawer receives the word choices.
    this.emitTo(drawerId, 'turn:choices', { choices: this.choices });
    this.broadcastRoom();

    // If the drawer does not choose in time, a random word is picked for them.
    this.startTimer(CHOOSE_SECONDS, () => this.chooseWord(drawerId, Math.floor(Math.random() * this.choices.length)));
  }

  chooseWord(id, index) {
    if (this.state !== 'choosing' || id !== this.drawerId) return;
    const choice = this.choices[parseInt(index, 10)];
    if (!choice) return;

    this.word = choice.word;
    this.wordDifficulty = choice.difficulty;
    this.usedWords.add(choice.word);
    this.state = 'drawing';
    this.strokes = [];
    this.redoStack = [];

    const drawer = this.players.get(id);
    this.emit('turn:start', {
      drawerId: id,
      drawerName: drawer.name,
      round: this.round,
      totalRounds: this.settings.rounds,
      hint: this.buildHint(),
      seconds: this.settings.drawTime,
    });
    this.emitTo(id, 'turn:word', { word: this.word }); // secret: only the drawer sees it
    this.broadcastRoom();

    const total = this.settings.drawTime;
    this.startTimer(
      total,
      () => this.endTurn('time'),
      (t) => {
        // Reveal one extra letter at 50% and 25% of the time left.
        if (t === Math.floor(total * 0.5) || t === Math.floor(total * 0.25)) {
          if (this.revealLetter()) this.emit('turn:hint', { hint: this.buildHint() });
        }
      }
    );
  }

  buildHint() {
    return [...this.word].map((ch, i) => (/[a-z0-9]/i.test(ch) ? (this.revealed.has(i) ? ch : '_') : ch)).join('');
  }

  revealLetter() {
    const hidden = [...this.word].map((_, i) => i).filter((i) => /[a-z0-9]/i.test(this.word[i]) && !this.revealed.has(i));
    if (hidden.length <= 2) return false; // always keep at least 2 letters hidden
    this.revealed.add(hidden[Math.floor(Math.random() * hidden.length)]);
    return true;
  }

  allGuessed() {
    const guessers = [...this.players.keys()].filter((id) => id !== this.drawerId);
    return guessers.length > 0 && guessers.every((id) => this.guessedIds.has(id));
  }

  endTurn(reason) {
    if (this.state !== 'drawing' && this.state !== 'choosing') return;
    this.stopTimer();
    const hadWord = this.state === 'drawing';
    this.state = 'turnEnd';

    const deltas = [...this.players.values()]
      .map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, points: this.turnPoints.get(p.id) || 0 }))
      .sort((a, b) => b.points - a.points);

    this.emit('turn:end', { word: hadWord ? this.word : null, reason, deltas });
    this.broadcastRoom();
    this.phaseTimeout = setTimeout(() => this.nextTurn(), TURN_END_SECONDS * 1000);
  }

  endGame() {
    this.stopTimer();
    clearTimeout(this.phaseTimeout);
    this.state = 'gameOver';

    const sorted = [...this.players.values()].sort((a, b) => b.score - a.score);
    let rank = 0;
    let lastScore = null;
    const board = sorted.map((p, i) => {
      if (p.score !== lastScore) {
        rank = i + 1; // equal scores share the same rank
        lastScore = p.score;
      }
      return { id: p.id, name: p.name, avatar: p.avatar, score: p.score, rank, userId: p.userId };
    });

    this.emit('game:over', { leaderboard: board.map(({ userId, ...pub }) => pub) });
    this.broadcastRoom();
    this.onGameOver(board.filter((b) => b.userId), board.length);
  }

  /* ----------------------- chat and guessing logic ----------------------- */
  handleChat(id, rawText) {
    const p = this.players.get(id);
    if (!p) return { error: 'You are not in this room.' };
    const text = String(rawText || '').replace(/\s+/g, ' ').trim().slice(0, 100);
    if (!text) return { error: 'Type something first!' };

    // Outside of a drawing turn this is just normal chat.
    if (this.state !== 'drawing') {
      this.emit('chat:message', { type: 'chat', name: p.name, avatar: p.avatar, text });
      return { ok: true };
    }

    // The drawer is NOT allowed to guess or leak the word.
    if (id === this.drawerId) return { error: "You're the drawer - you can't chat while drawing!" };

    // Players who already guessed can only talk to other guessers (so they can't spoil the word).
    if (this.guessedIds.has(id)) {
      const msg = { type: 'private', name: p.name, avatar: p.avatar, text };
      for (const gid of [...this.guessedIds, this.drawerId]) this.emitTo(gid, 'chat:message', msg);
      return { ok: true };
    }

    const guess = normalize(text);
    const answer = normalize(this.word);

    if (guess === answer) {
      // ---- CORRECT GUESS ----
      // Faster guess = more points. Harder word = bonus multiplier.
      const ratio = Math.max(0, this.timeLeft) / this.settings.drawTime;
      const points = Math.round((50 + 450 * ratio) * DIFFICULTY_BONUS[this.wordDifficulty]);
      p.score += points;
      this.turnPoints.set(id, points);
      this.guessedIds.add(id);

      // The drawer earns points whenever someone guesses their drawing.
      const drawer = this.players.get(this.drawerId);
      const drawerPoints = Math.round(points * 0.25);
      drawer.score += drawerPoints;
      this.turnPoints.set(this.drawerId, (this.turnPoints.get(this.drawerId) || 0) + drawerPoints);

      this.emit('chat:message', { type: 'correct', text: `${p.name} guessed the word! (+${points})` });
      this.emit('guess:correct', { playerId: id, points });
      this.broadcastRoom();
      if (this.allGuessed()) this.endTurn('allGuessed');
      return { ok: true };
    }

    // Wrong guess: show to everyone. If it is very close, privately tell the guesser.
    this.emit('chat:message', { type: 'guess', name: p.name, avatar: p.avatar, text });
    if (answer.length >= 4 && editDistance(guess, answer) === 1) {
      this.emitTo(id, 'chat:message', { type: 'close', text: `"${text}" is very close!` });
    }
    return { ok: true };
  }

  /* ----------------------------- drawing sync ----------------------------- */
  canDraw(id) {
    return this.state === 'drawing' && id === this.drawerId;
  }

  /** Relay to everyone except the drawer (the drawer already has it on their own canvas). */
  relay(id, event, data) {
    this.io.to(this.code).except(id).emit(event, data);
  }

  drawStart(id, d = {}) {
    if (!this.canDraw(id)) return;
    const stroke = {
      type: 'stroke',
      tool: ['pencil', 'brush', 'eraser'].includes(d.tool) ? d.tool : 'pencil',
      color: /^#[0-9a-f]{6}$/i.test(d.color) ? d.color : '#111111',
      size: clamp(Number(d.size) || 4, 1, 80),
      points: [[clamp(Math.round(d.x) || 0, 0, CANVAS_W), clamp(Math.round(d.y) || 0, 0, CANVAS_H)]],
    };
    this.strokes.push(stroke);
    this.redoStack = [];
    this.currentStroke = stroke;
    this.relay(id, 'draw:start', { ...stroke, x: stroke.points[0][0], y: stroke.points[0][1], points: undefined });
  }

  drawMove(id, d = {}) {
    if (!this.canDraw(id) || !this.currentStroke || !Array.isArray(d.points)) return;
    const clean = [];
    for (const pt of d.points.slice(0, 100)) {
      if (!Array.isArray(pt)) continue;
      clean.push([clamp(Math.round(pt[0]) || 0, 0, CANVAS_W), clamp(Math.round(pt[1]) || 0, 0, CANVAS_H)]);
    }
    if (!clean.length || this.currentStroke.points.length > 10000) return;
    this.currentStroke.points.push(...clean);
    this.relay(id, 'draw:move', { points: clean });
  }

  drawEnd(id) {
    if (this.canDraw(id)) this.currentStroke = null;
  }

  undo(id) {
    if (!this.canDraw(id) || !this.strokes.length) return;
    this.redoStack.push(this.strokes.pop());
    this.currentStroke = null;
    this.emit('draw:sync', { strokes: this.strokes });
  }

  redo(id) {
    if (!this.canDraw(id) || !this.redoStack.length) return;
    this.strokes.push(this.redoStack.pop());
    this.emit('draw:sync', { strokes: this.strokes });
  }

  /** "Clear" is stored as a special stroke so it can also be undone. */
  clear(id) {
    if (!this.canDraw(id)) return;
    const last = this.strokes[this.strokes.length - 1];
    if (!last || last.type === 'clear') return;
    this.strokes.push({ type: 'clear' });
    this.redoStack = [];
    this.currentStroke = null;
    this.emit('draw:sync', { strokes: this.strokes });
  }
}

module.exports = { Room, cleanSettings, DEFAULT_SETTINGS, MAX_PLAYERS };
