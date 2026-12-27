import { Dispatch, SetStateAction, useEffect, useState } from 'react';

/**
 * useState that survives a page refresh and the section unmounting (AdminPanel unmounts a
 * section when you switch away). Stored in sessionStorage: per browser tab, cleared when
 * the tab closes — so filters don't stick around forever or leak across tabs.
 *
 * `codec` converts values that JSON can't round-trip (e.g. Date).
 */
export function useSessionState<T>(
  key: string,
  initial: T | (() => T),
  codec?: { encode: (v: T) => unknown; decode: (raw: unknown) => T | undefined }
): [T, Dispatch<SetStateAction<T>>] {
  const storageKey = `ui:${key}`;
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = sessionStorage.getItem(storageKey);
      if (raw !== null) {
        const parsed = JSON.parse(raw);
        const decoded = codec ? codec.decode(parsed) : (parsed as T);
        if (decoded !== undefined && decoded !== null) return decoded;
      }
    } catch { /* corrupt or unavailable storage → fall back to initial */ }
    return typeof initial === 'function' ? (initial as () => T)() : initial;
  });

  useEffect(() => {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(codec ? codec.encode(value) : value));
    } catch { /* storage full / private mode: state still works in memory */ }
  }, [storageKey, value]); // codec is expected to be stable (module-level)

  return [value, setValue];
}

/** Codec for a month-precision Date (stored as 'YYYY-MM', restored as the 1st of that month). */
export const monthDateCodec = {
  encode: (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`,
  decode: (raw: unknown) => {
    if (typeof raw !== 'string' || !/^\d{4}-\d{2}$/.test(raw)) return undefined;
    const [y, m] = raw.split('-').map(Number);
    return new Date(y, m - 1, 1);
  },
};

/** Validates a stored number (falls back to initial if it isn't one). */
export const numberCodec = {
  encode: (n: number) => n,
  decode: (raw: unknown) => (typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined),
};
