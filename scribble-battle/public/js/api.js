// Small wrapper around fetch() for the REST API (register / login / profile).
import { state } from './state.js';

async function request(method, url, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (state.token) headers.Authorization = 'Bearer ' + state.token;
  let res;
  try {
    res = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  } catch {
    throw new Error('Cannot reach the server. Is it running?');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || 'Something went wrong.');
    err.status = res.status;
    throw err;
  }
  return data;
}

export const api = {
  register: (username, password, avatar) => request('POST', '/api/register', { username, password, avatar }),
  login: (username, password) => request('POST', '/api/login', { username, password }),
  me: () => request('GET', '/api/me'),
  setAvatar: (avatar) => request('PUT', '/api/me/avatar', { avatar }),
  leaderboard: () => request('GET', '/api/leaderboard'),
};
