// Sound effects generated with the Web Audio API (no audio files needed).
let ctx = null;
let muted = localStorage.getItem('sb_muted') === '1';

function tone(freq, dur = 0.12, type = 'sine', vol = 0.15, delay = 0) {
  if (muted) return;
  try {
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(vol, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur);
  } catch {
    /* audio is optional - ignore errors */
  }
}

export const sfx = {
  click: () => tone(520, 0.06, 'triangle', 0.1),
  join: () => { tone(440, 0.1, 'sine', 0.12); tone(660, 0.12, 'sine', 0.12, 0.1); },
  tick: () => tone(900, 0.05, 'square', 0.05),
  count: () => tone(600, 0.15, 'triangle', 0.15),
  go: () => { tone(800, 0.3, 'triangle', 0.18); tone(1200, 0.3, 'triangle', 0.15, 0.05); },
  start: () => { tone(392, 0.12, 'triangle'); tone(523, 0.12, 'triangle', 0.15, 0.12); tone(659, 0.2, 'triangle', 0.15, 0.24); },
  correct: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.16, 'sine', 0.16, i * 0.09)),
  wrong: () => tone(180, 0.18, 'sawtooth', 0.06),
  turnEnd: () => { tone(500, 0.15, 'triangle'); tone(350, 0.25, 'triangle', 0.15, 0.15); },
  win: () => [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) => tone(f, 0.2, 'triangle', 0.17, i * 0.12)),
  error: () => tone(160, 0.2, 'square', 0.07),
};

export const isMuted = () => muted;
export function setMuted(value) {
  muted = value;
  localStorage.setItem('sb_muted', value ? '1' : '0');
}
