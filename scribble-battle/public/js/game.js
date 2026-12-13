/**
 * game.js - everything that talks to the server in real time (Socket.IO)
 * and updates the waiting room + game screen.
 */
import { state, identity } from './state.js';
import { $, $$, toast, confirmDialog, showLoader, hideLoader, showView, avatarHTML, escapeHTML } from './ui.js';
import { sfx } from './sound.js';
import { launchConfetti } from './confetti.js';
import { DrawingBoard } from './board.js';

const PALETTE = [
  '#111111', '#6b7280', '#ffffff', '#ef4444', '#f97316', '#fbbf24', '#84cc16', '#22c55e', '#14b8a6',
  '#06b6d4', '#3b82f6', '#6366f1', '#8b5cf6', '#d946ef', '#ec4899', '#92400e', '#fca5a5', '#bef264',
];
const RING_LENGTH = 163.4; // circumference of the SVG timer ring (2 * PI * 26)

let board = null;
let countdownTimers = [];
const myId = () => (state.socket ? state.socket.id : null);
const isHost = () => !!(state.room && state.room.hostId === myId());

/* =============================== connection =============================== */
function connectSocket() {
  return new Promise((resolve, reject) => {
    if (state.socket && state.socket.connected) return resolve(state.socket);
    if (state.socket) state.socket.disconnect();
    const who = identity() || {};
    const socket = io({ auth: { token: state.token, name: who.name, avatar: who.avatar }, reconnection: false });
    socket.once('connect', () => {
      state.socket = socket;
      bindSocketEvents(socket);
      resolve(socket);
    });
    socket.once('connect_error', (err) => {
      socket.close();
      reject(new Error(err.message || 'Could not connect to the game server.'));
    });
  });
}

export function disconnectSocket() {
  const s = state.socket;
  state.socket = null;
  if (s) s.disconnect();
  resetRoomState();
}

/** Emit an event and wait for the server's acknowledgement { ok } / { error }. */
function ask(event, payload = {}) {
  return new Promise((resolve) => {
    state.socket.timeout(6000).emit(event, payload, (err, reply) => resolve(err ? { error: 'The server did not respond. Please try again.' } : reply || {}));
  });
}

async function enterRoom(event, payload) {
  showLoader('Connecting to the game server…');
  try {
    await connectSocket();
    const res = await ask(event, payload);
    if (res.error) {
      toast(res.error, 'error');
      sfx.error();
      return false;
    }
    sfx.join();
    toast(`You are in room ${res.code}!`, 'success');
    return true;
  } catch (err) {
    toast(err.message, 'error');
    sfx.error();
    return false;
  } finally {
    hideLoader();
  }
}

export const createRoom = (settings) => enterRoom('room:create', { settings });
export const joinRoom = (code) => enterRoom('room:join', { code });
export const quickMatch = () => enterRoom('room:quick', {});

export function leaveRoom() {
  if (state.socket) state.socket.emit('room:leave');
  resetRoomState();
  showView('lobby');
}

function resetRoomState() {
  state.room = null;
  state.phase = null;
  state.isDrawer = false;
  hideOverlays();
  if (board) {
    board.reset();
    board.setEnabled(false);
  }
  $('#toolbar').classList.add('hidden');
  $('#chatLog').innerHTML = '';
}

/* ============================ socket event handlers ============================ */
function bindSocketEvents(socket) {
  socket.on('disconnect', () => {
    if (state.socket !== socket) return; // we closed it on purpose
    state.socket = null;
    if (state.room) {
      toast('Connection lost. You were removed from the room.', 'error', 5000);
      resetRoomState();
      showView('lobby');
    }
  });

  socket.on('room:update', onRoomUpdate);

  socket.on('game:countdown', ({ seconds }) => {
    hideOverlays();
    $('#chatLog').innerHTML = '';
    board.reset();
    runCountdown(seconds);
  });

  socket.on('turn:choosing', (d) => {
    hideOverlays();
    state.isDrawer = d.drawerId === myId();
    board.reset();
    board.setEnabled(false);
    $('#toolbar').classList.add('hidden');
    $('#guessNote').classList.add('hidden');
    $('#hint').innerHTML = '';
    $('#hintLabel').textContent = `${d.drawerName} is choosing a word…`;
    $('#roundInfo').textContent = `Round ${d.round}/${d.totalRounds}`;
    resetTimerUI();
    setChatEnabled(true, 'Chat while you wait…');

    $('#chooseTitle').textContent = state.isDrawer ? 'Choose a word to draw!' : `${d.drawerName} is choosing…`;
    $('#chooseSub').textContent = state.isDrawer ? 'Pick one of the three words below.' : 'Get ready to guess!';
    $('#chooseTimer').textContent = d.seconds;
    $('#chooseCards').innerHTML = state.isDrawer ? '' : `<div>${avatarHTML(d.drawerAvatar, 'xl')}<p class="muted waiting-dots" style="margin-top:.8rem">Waiting</p></div>`;
    $('#ovChoose').classList.remove('hidden');
  });

  socket.on('turn:choices', ({ choices }) => {
    $('#chooseCards').innerHTML = choices
      .map((c, i) => `<button class="choose-card" data-index="${i}"><span class="cc-word">${escapeHTML(c.word)}</span><span class="cc-diff ${c.difficulty}">${c.difficulty}</span></button>`)
      .join('');
  });

  socket.on('turn:start', (d) => {
    $('#ovChoose').classList.add('hidden');
    state.isDrawer = d.drawerId === myId();
    board.reset();
    board.setEnabled(state.isDrawer);
    $('#toolbar').classList.toggle('hidden', !state.isDrawer);
    $('#guessNote').classList.toggle('hidden', state.isDrawer);
    $('#guessNote').textContent = '👀 Watch the drawing and type your guess in the chat!';
    $('#roundInfo').textContent = `Round ${d.round}/${d.totalRounds}`;
    $('#hintLabel').textContent = state.isDrawer ? 'Draw this word' : `${d.drawerName} is drawing`;
    setHint(d.hint);
    setChatEnabled(!state.isDrawer, state.isDrawer ? 'Drawer: chat is off' : 'Type your guess…');
    addChat({ type: 'system', text: `✏️ ${d.drawerName} is drawing now!` });
    sfx.start();
  });

  socket.on('turn:word', ({ word }) => {
    const hint = $('#hint');
    hint.textContent = word.toUpperCase();
    hint.classList.add('is-word');
  });

  socket.on('turn:hint', ({ hint }) => {
    if (!state.isDrawer) setHint(hint);
  });

  socket.on('timer:tick', onTick);

  socket.on('draw:start', (d) => !state.isDrawer && board.remoteStart(d));
  socket.on('draw:move', (d) => !state.isDrawer && board.remoteMove(d.points));
  socket.on('draw:sync', (d) => board.sync(d.strokes));

  socket.on('chat:message', addChat);

  socket.on('guess:correct', ({ playerId, points }) => {
    sfx.correct();
    if (playerId === myId()) {
      toast(`Correct! +${points} points 🎉`, 'success');
      $('#guessNote').classList.remove('hidden');
      $('#guessNote').textContent = '✅ You got it! You can chat with other players who guessed.';
      setChatEnabled(true, 'Chat with other guessers…');
    }
  });

  socket.on('turn:end', onTurnEnd);
  socket.on('game:over', onGameOver);
}

function onRoomUpdate(r) {
  state.room = r;
  const phase = r.state === 'lobby' ? 'room' : 'game';
  if (phase !== state.phase) {
    state.phase = phase;
    if (phase === 'room') {
      hideOverlays();
      board.reset();
      board.setEnabled(false);
      $('#toolbar').classList.add('hidden');
    }
    showView(phase);
  }
  renderRoom();
  renderScoreboard();
  updateGameOverControls();
}

/* ================================ waiting room ================================ */
function renderRoom() {
  const r = state.room;
  if (!r || !state.socket) return;
  const me = r.players.find((p) => p.id === myId());
  const host = !!(me && me.isHost);

  $('#roomCode').textContent = r.code;
  $('#roomType').textContent = r.isPublic ? '🌍 Public' : '🔒 Private';
  $('#roomCount').textContent = `${r.players.length}/8 players`;

  let html = r.players
    .map(
      (p) => `<div class="player-card ${p.ready ? 'ready' : ''} ${p.id === myId() ? 'is-me' : ''}">
        ${p.isHost ? '<span class="crown" title="Host">👑</span>' : ''}
        ${avatarHTML(p.avatar, 'lg')}
        <div class="pc-name">${escapeHTML(p.name)}</div>
        <span class="pc-badge">${p.isHost ? 'Host' : p.ready ? '✔ Ready' : 'Not ready'}</span>
      </div>`
    )
    .join('');
  for (let i = r.players.length; i < 4; i++) html += '<div class="player-card empty-slot">Waiting for player…</div>';
  $('#roomPlayers').innerHTML = html;

  // Settings (only the host can change them)
  const set = (id, value) => {
    const el = $(id);
    if (document.activeElement !== el) el.value = String(value);
    el.disabled = !host;
  };
  set('#setRounds', r.settings.rounds);
  set('#setTime', r.settings.drawTime);
  set('#setDiff', r.settings.difficulty);
  $('#settingsNote').textContent = host ? 'You are the host – you can change these.' : 'Only the host can change these.';

  const waiting = r.players.filter((p) => !p.ready);
  const canStart = r.players.length >= 2 && waiting.length === 0;
  $('#btnReady').classList.toggle('hidden', host);
  $('#btnReady').textContent = me && me.ready ? '✔ Ready – click to cancel' : "I'm ready!";
  $('#btnStart').classList.toggle('hidden', !host);
  $('#btnStart').disabled = !canStart;

  let hint = '';
  if (r.players.length < 2) hint = '⏳ Waiting for more players… share the room code!';
  else if (waiting.length) hint = `⏳ Waiting for ${waiting.map((p) => p.name).join(', ')} to get ready.`;
  else hint = host ? '✅ Everyone is ready – start the game!' : '✅ Ready! Waiting for the host to start…';
  $('#roomHint').textContent = hint;
}

async function copyText(text, okMessage) {
  try {
    await navigator.clipboard.writeText(text);
    toast(okMessage, 'success');
  } catch {
    window.prompt('Copy this:', text); // fallback for browsers without clipboard access
  }
}

/* ================================== game UI ================================== */
function renderScoreboard() {
  const r = state.room;
  if (!r) return;
  const sorted = [...r.players].sort((a, b) => b.score - a.score);
  $('#scoreboard').innerHTML = sorted
    .map((p, i) => {
      const drawing = p.id === r.drawerId && (r.state === 'choosing' || r.state === 'drawing');
      return `<li class="sb-item ${p.id === myId() ? 'me' : ''} ${drawing ? 'drawing' : ''} ${p.guessed && r.state === 'drawing' ? 'guessed' : ''}">
        <span class="sb-rank">${i + 1}</span>${avatarHTML(p.avatar, 'sm')}
        <span class="sb-info"><span class="sb-name">${escapeHTML(p.name)}</span><span class="sb-score">${p.score} pts</span></span>
        <span class="sb-flag">${drawing ? '✏️' : p.guessed && r.state === 'drawing' ? '✅' : ''}</span></li>`;
    })
    .join('');
  if (r.round > 0) $('#roundInfo').textContent = `Round ${r.round}/${r.totalRounds}`;
}

/** Shows the secret word as blanks: _ _ _  (spaces between words are kept). */
function setHint(hint) {
  const el = $('#hint');
  el.classList.remove('is-word');
  el.setAttribute('aria-label', `Hint: ${hint.replace(/_/g, 'blank ')}`);
  el.innerHTML = [...hint]
    .map((ch) => (ch === '_' ? '<span class="hint-ch blank"></span>' : ch === ' ' ? '<span class="hint-gap"></span>' : `<span class="hint-ch">${escapeHTML(ch.toUpperCase())}</span>`))
    .join('');
}

function resetTimerUI() {
  $('#timerNum').textContent = '–';
  $('#timerRing').style.strokeDashoffset = 0;
  $('#timerRing').className.baseVal = 'ring';
  $('.timer').classList.remove('urgent');
}

function onTick({ t, total, phase }) {
  if (phase === 'choosing') {
    $('#chooseTimer').textContent = Math.max(0, t);
    return;
  }
  if (phase !== 'drawing') return;
  const frac = Math.max(0, t) / total;
  const ring = $('#timerRing');
  $('#timerNum').textContent = Math.max(0, t);
  ring.style.strokeDashoffset = RING_LENGTH * (1 - frac);
  ring.className.baseVal = 'ring' + (frac < 0.25 ? ' danger' : frac < 0.5 ? ' warn' : '');
  $('.timer').classList.toggle('urgent', t <= 10);
  if (t <= 10 && t > 0) sfx.tick();
}

function setChatEnabled(enabled, placeholder) {
  const input = $('#chatInput');
  input.disabled = !enabled;
  input.placeholder = placeholder || 'Type your guess…';
  $('#chatForm button').disabled = !enabled;
}

function addChat(m) {
  const log = $('#chatLog');
  const div = document.createElement('div');
  div.className = 'msg msg-' + m.type;
  if (m.name) {
    const b = document.createElement('b');
    b.textContent = m.name + ':';
    div.appendChild(b);
    div.appendChild(document.createTextNode(' ' + m.text));
  } else {
    div.textContent = m.text;
  }
  log.appendChild(div);
  while (log.children.length > 150) log.firstChild.remove();
  log.scrollTop = log.scrollHeight;
}

/* ================================== overlays ================================== */
function hideOverlays() {
  countdownTimers.forEach(clearTimeout);
  countdownTimers = [];
  ['#ovCountdown', '#ovChoose', '#ovTurnEnd', '#ovGameOver'].forEach((id) => $(id).classList.add('hidden'));
}

/** Animated 3 - 2 - 1 - GO! shown before the first turn. */
function runCountdown(seconds) {
  const ov = $('#ovCountdown');
  const num = $('#countNum');
  ov.classList.remove('hidden');
  const show = (text, go) => {
    num.textContent = text;
    num.style.animation = 'none';
    void num.offsetWidth; // restart the CSS animation
    num.style.animation = '';
    go ? sfx.go() : sfx.count();
  };
  for (let i = 0; i <= seconds; i++) {
    countdownTimers.push(setTimeout(() => show(i === seconds ? 'GO!' : String(seconds - i), i === seconds), i * 1000));
  }
}

function onTurnEnd({ word, reason, deltas }) {
  $('#ovChoose').classList.add('hidden');
  board.setEnabled(false);
  $('#toolbar').classList.add('hidden');
  const titles = { time: "⏰ Time's up!", allGuessed: '🎉 Everyone guessed it!', drawerLeft: '👋 The drawer left the game' };
  $('#turnEndTitle').textContent = titles[reason] || 'Turn over';
  $('#turnEndWord').textContent = word || '—';
  $('#turnEndList').innerHTML = deltas
    .map(
      (d, i) => `<li style="animation-delay:${i * 0.08}s">${avatarHTML(d.avatar, 'sm')}<span>${escapeHTML(d.name)}${d.id === myId() ? ' (you)' : ''}</span>
        <span class="delta-pts ${d.points ? '' : 'zero'}">${d.points ? '+' + d.points : '0'}</span></li>`
    )
    .join('');
  $('#ovTurnEnd').classList.remove('hidden');
  resetTimerUI();
  setChatEnabled(true, 'Chat…');
  sfx.turnEnd();
}

function onGameOver({ leaderboard }) {
  hideOverlays();
  board.setEnabled(false);
  $('#toolbar').classList.add('hidden');
  const top = leaderboard[0];
  const winners = leaderboard.filter((p) => p.rank === 1 && p.score > 0);
  const iWon = winners.some((w) => w.id === myId());
  $('#winnerLine').textContent = !winners.length
    ? 'Nobody scored this time – rematch?'
    : iWon
    ? `🎉 You won with ${top.score} points!`
    : `${winners.map((w) => w.name).join(' & ')} ${winners.length > 1 ? 'win' : 'wins'} with ${top.score} points!`;

  // Podium: 2nd - 1st - 3rd
  const top3 = leaderboard.slice(0, 3);
  const order = [top3[1], top3[0], top3[2]].filter(Boolean);
  $('#podium').innerHTML = order
    .map((p) => {
      const idx = top3.indexOf(p);
      return `<div class="place p${idx + 1}">${idx === 0 && p.score > 0 ? '<span class="crown-big">👑</span>' : ''}${avatarHTML(p.avatar, 'lg')}
        <div class="pl-name">${escapeHTML(p.name)}</div><div class="pl-score">${p.score} pts</div><div class="block">${p.rank}</div></div>`;
    })
    .join('');

  $('#finalBoard').innerHTML = leaderboard
    .map((p) => `<li class="${p.id === myId() ? 'me' : ''}"><span class="fb-rank">#${p.rank}</span>${avatarHTML(p.avatar, 'sm')}<span>${escapeHTML(p.name)}${p.id === myId() ? ' (you)' : ''}</span><span class="fb-score">${p.score}</span></li>`)
    .join('');

  $('#ovGameOver').classList.remove('hidden');
  updateGameOverControls();
  sfx.win();
  if (winners.length) launchConfetti();
  if (state.user) toast('Your stats were saved to your profile.', 'success');
}

function updateGameOverControls() {
  if ($('#ovGameOver').classList.contains('hidden')) return;
  $('#btnPlayAgain').classList.toggle('hidden', !isHost());
  $('#gameOverNote').textContent = isHost() ? 'Everyone returns to the waiting room when you press Play again.' : 'Waiting for the host to start another game…';
}

/* ================================ initialisation ================================ */
export function initGame() {
  // ----- drawing board -----
  board = new DrawingBoard($('#board'), {
    onStart: (d) => state.socket && state.socket.emit('draw:start', d),
    onMove: (points) => state.socket && state.socket.emit('draw:move', { points }),
    onEnd: () => state.socket && state.socket.emit('draw:end'),
  });

  // ----- colour palette -----
  const colors = $('#colors');
  colors.innerHTML =
    PALETTE.map((c, i) => `<button class="swatch ${i === 0 ? 'active' : ''}" data-color="${c}" style="background:${c}" title="${c}" aria-label="Colour ${c}"></button>`).join('') +
    '<span class="swatch custom" title="Pick any colour"><input type="color" id="customColor" value="#ff0000" aria-label="Custom colour" /></span>';
  const pickColor = (color) => {
    board.color = color;
    $$('.swatch', colors).forEach((s) => s.classList.toggle('active', s.dataset.color === color));
    if (board.tool === 'eraser') selectTool('pencil');
  };
  colors.addEventListener('click', (e) => {
    const sw = e.target.closest('.swatch[data-color]');
    if (sw) pickColor(sw.dataset.color);
  });
  $('#customColor').addEventListener('input', (e) => pickColor(e.target.value));

  // ----- tools & size -----
  const updateDot = () => {
    const px = Math.min(36, Math.max(4, board.effectiveSize() * 0.9));
    $('#sizeDot').style.width = $('#sizeDot').style.height = px + 'px';
    $('#sizeDot').style.background = board.tool === 'eraser' ? '#999' : board.color;
  };
  function selectTool(tool) {
    board.tool = tool;
    $$('[data-tool]').forEach((b) => b.classList.toggle('active', b.dataset.tool === tool));
    updateDot();
  }
  $$('[data-tool]').forEach((b) => b.addEventListener('click', () => { sfx.click(); selectTool(b.dataset.tool); }));
  $('#sizeRange').addEventListener('input', (e) => {
    board.size = Number(e.target.value);
    updateDot();
  });
  colors.addEventListener('click', updateDot);
  $('#customColor').addEventListener('input', updateDot);
  updateDot();

  // ----- undo / redo / clear -----
  const emitDraw = (ev) => state.isDrawer && state.socket && state.socket.emit(ev);
  $('#btnUndo').addEventListener('click', () => emitDraw('draw:undo'));
  $('#btnRedo').addEventListener('click', () => emitDraw('draw:redo'));
  $('#btnClear').addEventListener('click', async () => {
    if (await confirmDialog('Clear the canvas?', 'Everything you drew will be erased (you can still undo it).', 'Clear')) emitDraw('draw:clear');
  });
  document.addEventListener('keydown', (e) => {
    if (!state.isDrawer || !(e.ctrlKey || e.metaKey) || /input|textarea/i.test(document.activeElement.tagName)) return;
    if (e.key.toLowerCase() === 'z') { e.preventDefault(); emitDraw(e.shiftKey ? 'draw:redo' : 'draw:undo'); }
    if (e.key.toLowerCase() === 'y') { e.preventDefault(); emitDraw('draw:redo'); }
  });

  // ----- word choice (event delegation: the cards are created dynamically) -----
  $('#chooseCards').addEventListener('click', (e) => {
    const card = e.target.closest('.choose-card');
    if (!card || !state.socket) return;
    sfx.click();
    state.socket.emit('turn:choose', { index: Number(card.dataset.index) });
    $('#ovChoose').classList.add('hidden');
  });

  // ----- chat / guess form -----
  $('#chatForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $('#chatInput');
    const text = input.value.trim();
    if (!text || !state.socket) return;
    if (state.isDrawer && state.room && state.room.state === 'drawing') return toast("You're the drawer – you can't guess!", 'warn');
    input.value = '';
    const res = await ask('chat:send', { text });
    if (res.error) {
      toast(res.error, 'error');
      sfx.error();
    }
  });

  // ----- waiting room buttons -----
  $('#btnReady').addEventListener('click', () => {
    const me = state.room.players.find((p) => p.id === myId());
    sfx.click();
    state.socket.emit('player:ready', { ready: !me.ready });
  });
  $('#btnStart').addEventListener('click', async () => {
    const res = await ask('game:start');
    if (res.error) { toast(res.error, 'error'); sfx.error(); }
  });
  ['#setRounds', '#setTime', '#setDiff'].forEach((id) =>
    $(id).addEventListener('change', async () => {
      const res = await ask('room:settings', { rounds: $('#setRounds').value, drawTime: $('#setTime').value, difficulty: $('#setDiff').value });
      if (res.error) toast(res.error, 'error');
    })
  );
  $('#btnLeaveRoom').addEventListener('click', leaveRoom);
  $('#btnCopyCode').addEventListener('click', () => state.room && copyText(state.room.code, 'Room code copied!'));
  $('#btnCopyLink').addEventListener('click', () => state.room && copyText(`${location.origin}/?room=${state.room.code}`, 'Invite link copied!'));

  // ----- in-game buttons -----
  $('#btnLeaveGame').addEventListener('click', async () => {
    if (await confirmDialog('Leave this game?', 'You will lose your progress in this match.', 'Leave game')) leaveRoom();
  });
  $('#btnPlayAgain').addEventListener('click', async () => {
    const res = await ask('game:playAgain');
    if (res.error) toast(res.error, 'error');
  });
  $('#btnGameOverLeave').addEventListener('click', leaveRoom);
}
