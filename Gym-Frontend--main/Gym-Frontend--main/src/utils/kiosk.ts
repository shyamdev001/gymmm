/**
 * The check-in kiosk's key. Staff pair the gym's tablet once with a 6-digit code from the
 * staff app; the server then only accepts check-ins from a screen holding this key, so
 * nobody can check a member in by typing digits on the website from home.
 */
const KEY = 'gym.kioskToken';

export const getKioskToken = (): string | null => {
  try { return window.localStorage.getItem(KEY); } catch { return null; }
};

export const setKioskToken = (token: string) => {
  try { window.localStorage.setItem(KEY, token); } catch { /* private mode: pairing lasts this visit */ }
};

export const clearKioskToken = () => {
  try { window.localStorage.removeItem(KEY); } catch { /* nothing stored */ }
};

export const kioskHeaders = (): Record<string, string> => {
  const t = getKioskToken();
  return t ? { 'X-Kiosk-Token': t } : {};
};

/** The server said this screen isn't (or is no longer) a paired kiosk */
export const isKioskUnpaired = (status: number, body: unknown) =>
  status === 401 && Boolean(body && typeof body === 'object' && (body as { code?: string }).code === 'KIOSK_NOT_PAIRED');

/** A phone that scanned the kiosk's live code with its camera lands on /check-in?door=… */
export const doorParam = (search: string = window.location.search): string | null => {
  try { return new URLSearchParams(search).get('door'); } catch { return null; }
};
