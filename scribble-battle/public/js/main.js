/**
 * main.js - application start-up, navigation, authentication, lobby and profile pages.
 * (The real-time game itself lives in game.js.)
 */
import { state, identity, hasIdentity } from './state.js';
import { api } from './api.js';
import { $, $$, toast, confirmDialog, showLoader, hideLoader, showView, applyTheme, avatarHTML, buildAvatarPicker, escapeHTML } from './ui.js';
import { sfx, isMuted, setMuted } from './sound.js';
import { initGame, createRoom, joinRoom, quickMatch, disconnectSocket } from './game.js';

let signupAvatar;
let guestAvatar;
let profileAvatar;

/* =============================== navigation =============================== */
function go(name) {
  sfx.click();
  if ((name === 'lobby' || name === 'profile') && !hasIdentity()) {
    toast('Log in or play as a guest first.', 'info');
    return openAuth('guest');
  }
  // Returning to "Play" while inside a game/room brings you back to it.
  if (name === 'lobby' && state.room) return showView(state.room.state === 'lobby' ? 'room' : 'game');
  showView(name);
  if (name === 'lobby') renderLobby();
  if (name === 'profile') renderProfile();
}

function openAuth(tab = 'login') {
  showView('auth');
  $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === tab));
  $$('.auth-form').forEach((f) => f.classList.toggle('hidden', f.dataset.form !== tab));
  $$('.form-error').forEach((e) => (e.textContent = ''));
}

// Any element with data-go="viewName" or data-auth="login|signup|guest" becomes a working link.
document.addEventListener('click', (e) => {
  const goEl = e.target.closest('[data-go]');
  if (goEl) { e.preventDefault(); return go(goEl.dataset.go); }
  const authEl = e.target.closest('[data-auth]');
  if (authEl) { e.preventDefault(); openAuth(authEl.dataset.auth); }
});

function renderNav() {
  const box = $('#navAuth');
  if (state.user) {
    box.innerHTML = `<a href="#" class="chip" data-go="profile" title="Open your profile">${avatarHTML(state.user.avatar, 'sm')}<span class="nm">${escapeHTML(state.user.username)}</span></a>
      <button class="btn btn-ghost btn-sm" id="btnLogout" title="Log out">Log out</button>`;
    $('#btnLogout').addEventListener('click', logout);
  } else if (state.guest) {
    box.innerHTML = `<span class="chip" title="Guest mode – stats are not saved">${avatarHTML(state.guest.avatar, 'sm')}<span class="nm">${escapeHTML(state.guest.name)}</span></span>
      <button class="btn btn-primary btn-sm" data-auth="signup">Sign up</button>`;
  } else {
    box.innerHTML = `<button class="btn btn-ghost btn-sm" data-auth="login">Log in</button><button class="btn btn-primary btn-sm" data-auth="signup">Sign up</button>`;
  }
}

async function logout() {
  if (!(await confirmDialog('Log out?', 'You will leave any room you are in.', 'Log out'))) return;
  localStorage.removeItem('sb_token');
  state.token = null;
  state.user = null;
  disconnectSocket();
  renderNav();
  showView('landing');
  toast('You have been logged out. See you soon!', 'success');
}

/* ================================ auth forms ================================ */
function setIdentityAndContinue(welcome) {
  disconnectSocket(); // reconnect later with the new identity
  renderNav();
  toast(welcome, 'success');
  go('lobby');
}

function initAuth() {
  signupAvatar = buildAvatarPicker($('#signAvatars'));
  guestAvatar = buildAvatarPicker($('#guestAvatars'), state.guest && state.guest.avatar);
  if (state.guest) $('#guestName').value = state.guest.name;

  $$('.tab').forEach((t) => t.addEventListener('click', () => { sfx.click(); openAuth(t.dataset.tab); }));

  // ----- login -----
  $('#formLogin').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#loginError');
    err.textContent = '';
    const username = $('#loginUser').value.trim();
    const password = $('#loginPass').value;
    if (!username || !password) return (err.textContent = 'Please enter your username and password.');
    showLoader('Logging in…');
    try {
      const { token, user } = await api.login(username, password);
      saveSession(token, user);
      $('#loginPass').value = '';
      setIdentityAndContinue(`Welcome back, ${user.username}! 🎨`);
    } catch (ex) {
      err.textContent = ex.message;
      sfx.error();
    } finally {
      hideLoader();
    }
  });

  // ----- sign up -----
  $('#formSignup').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#signError');
    err.textContent = '';
    const username = $('#signUser').value.trim();
    const pass = $('#signPass').value;
    if (!/^[a-zA-Z0-9_]{3,16}$/.test(username)) return (err.textContent = 'Username: 3-16 characters, letters, numbers or underscore.');
    if (pass.length < 6) return (err.textContent = 'Password must be at least 6 characters.');
    if (pass !== $('#signPass2').value) return (err.textContent = 'The two passwords do not match.');
    showLoader('Creating your account…');
    try {
      const { token, user } = await api.register(username, pass, signupAvatar.get());
      saveSession(token, user);
      $('#signPass').value = $('#signPass2').value = '';
      setIdentityAndContinue(`Account created! Welcome, ${user.username} 🎉`);
    } catch (ex) {
      err.textContent = ex.message;
      sfx.error();
    } finally {
      hideLoader();
    }
  });

  // ----- guest -----
  $('#formGuest').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('#guestName').value.replace(/[<>&"'`]/g, '').trim();
    if (name.length < 2 || name.length > 16) return ($('#guestError').textContent = 'Please enter a name with 2-16 characters.');
    state.user = null;
    state.token = null;
    localStorage.removeItem('sb_token');
    state.guest = { name, avatar: guestAvatar.get() };
    localStorage.setItem('sb_guest', JSON.stringify(state.guest));
    setIdentityAndContinue(`Playing as ${name}. Have fun!`);
  });
}

function saveSession(token, user) {
  state.token = token;
  state.user = user;
  localStorage.setItem('sb_token', token);
}

/* ================================== lobby ================================== */
async function renderLobby() {
  const who = identity();
  if (!who) return;

  // Came from an invite link before choosing a name? Pre-fill the room code now.
  const invited = sessionStorage.getItem('sb_invite');
  if (invited) {
    $('#joinCode').value = invited;
    sessionStorage.removeItem('sb_invite');
  }
  $('#lobbyIdentity').innerHTML = `${avatarHTML(who.avatar, 'lg')}<div><b>${escapeHTML(who.name)}</b><span class="muted small">${state.user ? 'Registered player' : 'Guest – stats are not saved'}</span></div>`;

  // Top players list
  const list = $('#topPlayers');
  try {
    const { players } = await api.leaderboard();
    list.innerHTML = players.length
      ? players.map((p, i) => `<li><span class="rank">${i + 1}</span>${avatarHTML(p.avatar, 'sm')}<span>${escapeHTML(p.username)}</span><span class="pts">${p.totalPoints} pts</span></li>`).join('')
      : '<li class="empty-line">No ranked players yet. Be the first to finish a game!</li>';
  } catch {
    list.innerHTML = '<li class="empty-line">Could not load the leaderboard.</li>';
  }
}

function initLobby() {
  $('#btnCreate').addEventListener('click', () =>
    createRoom({ rounds: $('#createRounds').value, drawTime: $('#createTime').value, difficulty: $('#createDiff').value })
  );
  const join = () => {
    const code = $('#joinCode').value.trim().toUpperCase();
    if (code.length !== 5) { toast('Room codes have 5 characters, e.g. ABCDE.', 'warn'); return $('#joinCode').focus(); }
    joinRoom(code);
  };
  $('#btnJoin').addEventListener('click', join);
  $('#joinCode').addEventListener('keydown', (e) => e.key === 'Enter' && join());
  $('#joinCode').addEventListener('input', (e) => (e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '')));
  $('#btnQuick').addEventListener('click', quickMatch);
}

/* ================================== profile ================================== */
async function renderProfile() {
  if (!state.user) {
    // Guests have no saved stats
    $('#profileHead').innerHTML = `${avatarHTML(state.guest.avatar, 'xl')}<div><h2>${escapeHTML(state.guest.name)}</h2><p class="muted">You are playing as a guest. Create a free account to save your wins, points and game history.</p></div>
      <button class="btn btn-primary" data-auth="signup">Create account</button>`;
    $('#profileStats').innerHTML = '';
    $('#avatarCard').classList.add('hidden');
    $('#historyTable').classList.add('hidden');
    $('#historyEmpty').classList.remove('hidden');
    return;
  }

  $('#avatarCard').classList.remove('hidden');
  try {
    const { user } = await api.me(); // fresh stats from the server
    state.user = user;
  } catch (ex) {
    if (ex.status === 401) { toast('Your session expired. Please log in again.', 'warn'); localStorage.removeItem('sb_token'); state.user = null; state.token = null; renderNav(); return openAuth('login'); }
  }
  const u = state.user;
  const s = u.stats;
  const joined = new Date(u.createdAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  $('#profileHead').innerHTML = `${avatarHTML(u.avatar, 'xl')}<div><h2>${escapeHTML(u.username)}</h2><p class="muted">Member since ${joined}</p></div>
    <button class="btn btn-danger-ghost" id="btnProfileLogout">Log out</button>`;
  $('#btnProfileLogout').addEventListener('click', logout);

  const winRate = s.gamesPlayed ? Math.round((s.wins / s.gamesPlayed) * 100) : 0;
  const stat = (ico, val, lbl) => `<div class="stat-card"><div class="stat-ico">${ico}</div><div class="stat-val">${val}</div><div class="stat-lbl">${lbl}</div></div>`;
  $('#profileStats').innerHTML = stat('🎮', s.gamesPlayed, 'Games played') + stat('🏆', s.wins, 'Wins') + stat('⭐', s.totalPoints, 'Total points') + stat('🚀', s.bestScore, 'Best score') + stat('📊', winRate + '%', 'Win rate');

  profileAvatar.set(u.avatar);

  const rows = (u.history || []).map((h) => `<tr><td>${new Date(h.date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</td>
    <td><span class="pill ${h.won ? 'win' : 'loss'}">${h.won ? '🏆 Win' : 'Played'}</span></td><td>#${h.rank}</td><td>${h.score}</td><td>${h.players}</td></tr>`);
  $('#historyBody').innerHTML = rows.join('');
  $('#historyTable').classList.toggle('hidden', rows.length === 0);
  $('#historyEmpty').classList.toggle('hidden', rows.length > 0);
}

function initProfile() {
  profileAvatar = buildAvatarPicker($('#profileAvatars'), null, async (avatar) => {
    try {
      const { user } = await api.setAvatar(avatar);
      state.user = user;
      renderNav();
      renderProfile();
      toast('Avatar updated!', 'success');
    } catch (ex) {
      toast(ex.message, 'error');
    }
  });
}

/* ================================ start-up ================================ */
function initChrome() {
  applyTheme(localStorage.getItem('sb_theme') || 'dark');
  $('#btnTheme').addEventListener('click', () => {
    sfx.click();
    applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  });

  const updateSound = () => {
    $('#btnSound').textContent = isMuted() ? '🔇' : '🔊';
    $('#btnSound').title = isMuted() ? 'Sound off – click to unmute' : 'Sound on – click to mute';
  };
  updateSound();
  $('#btnSound').addEventListener('click', () => {
    setMuted(!isMuted());
    updateSound();
    sfx.click();
    toast(isMuted() ? 'Sound muted' : 'Sound on', 'info', 1500);
  });

  $('#navToggle').addEventListener('click', () => $('#navLinks').classList.toggle('open'));
}

async function start() {
  initChrome();
  initAuth();
  initLobby();
  initProfile();
  initGame();

  // Restore a saved login (if the token is still valid).
  if (state.token) {
    try {
      state.user = (await api.me()).user;
    } catch (ex) {
      if (ex.status === 401) { localStorage.removeItem('sb_token'); state.token = null; }
    }
  }
  renderNav();

  // Invite link: /?room=ABCDE
  const invite = new URLSearchParams(location.search).get('room');
  if (invite) {
    history.replaceState(null, '', location.pathname);
    if (hasIdentity()) {
      go('lobby');
      $('#joinCode').value = invite.toUpperCase().slice(0, 5);
      toast('Invite link detected – press "Join room" to enter.', 'info', 5000);
    } else {
      openAuth('guest');
      toast('Choose a name to join your friend\'s room.', 'info', 5000);
      sessionStorage.setItem('sb_invite', invite.toUpperCase().slice(0, 5));
    }
  }
}

start();
