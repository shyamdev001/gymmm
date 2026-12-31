import { useEffect, useMemo, useState } from 'react';
import { useGymInfoStore } from '../../store/useGymInfoStore';
import { readGymHours, type GymHours } from './siteData';

/** India wall-clock time as a Date whose local day/hours read as IST, so a visitor abroad sees the gym's real state */
const gymNow = (): Date => {
  try { return new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata' })); } catch { return new Date(); }
};

/** The gym's opening hours with an "open now" state that stays right while the page is open. */
export function useSiteHours(): GymHours {
  const gymInfo = useGymInfoStore((s) => s.gymInfo);
  const [now, setNow] = useState(gymNow);
  useEffect(() => {
    const t = window.setInterval(() => setNow(gymNow()), 60_000);
    return () => window.clearInterval(t);
  }, []);
  const minute = Math.floor(now.getTime() / 60_000);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => readGymHours(gymInfo, now), [gymInfo, minute]);
}
