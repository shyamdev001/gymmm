/**
 * The staff notification chime: two soft notes made in the browser (no file to load), so it
 * plays even offline. Browsers only allow sound after the person has clicked or typed on the
 * page once, so the audio is unlocked on the first interaction.
 */
const KEY = 'gym.notifySound';
let ctx: AudioContext | null = null;

const audio = (): AudioContext | null => {
  if (ctx) return ctx;
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  try { ctx = new Ctx(); } catch { ctx = null; }
  return ctx;
};

let unlockBound = false;
/** Call once at start-up: the first click or key press anywhere lets the chime play later. */
export function unlockNotifySound(): void {
  if (unlockBound || typeof window === 'undefined') return;
  unlockBound = true;
  const unlock = () => {
    const c = audio();
    if (c && c.state === 'suspended') c.resume().catch(() => {});
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);
}

export const notifySoundOn = (): boolean => {
  try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; }
};
export const setNotifySoundOn = (on: boolean): void => {
  try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* private mode */ }
};

/** 'money' (a payment came in) rings a little brighter than the plain 'new' chime. */
export function playNotifySound(kind: 'new' | 'money' = 'new'): void {
  if (!notifySoundOn()) return;
  const c = audio();
  if (!c) return;
  try {
    if (c.state === 'suspended') c.resume().catch(() => {});
    const notes = kind === 'money' ? [880, 1318.5] : [659.25, 987.77];
    const start = c.currentTime + 0.02;
    notes.forEach((freq, i) => {
      const t = start + i * 0.14;
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.22, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
      osc.connect(gain).connect(c.destination);
      osc.start(t);
      osc.stop(t + 0.5);
    });
  } catch { /* sound is a nicety: never break the page */ }
}
