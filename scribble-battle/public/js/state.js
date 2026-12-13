// Shared application state (one object imported by every module).
export const state = {
  token: localStorage.getItem('sb_token') || null, // JWT for logged-in users
  user: null,        // logged-in user { id, username, avatar, stats, history }
  guest: null,       // guest identity { name, avatar }
  socket: null,      // Socket.IO connection
  room: null,        // latest public room state sent by the server
  phase: null,       // 'room' | 'game' | null  (which screen the room is on)
  isDrawer: false,
};

try {
  state.guest = JSON.parse(localStorage.getItem('sb_guest') || 'null');
} catch {
  state.guest = null;
}

/** The name/avatar this player uses in games. */
export const identity = () =>
  state.user ? { name: state.user.username, avatar: state.user.avatar } : state.guest;

export const hasIdentity = () => !!identity();
