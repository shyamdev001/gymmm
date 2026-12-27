import { useGymInfoStore } from '../store/useGymInfoStore';
import { readFeatures, type Features } from '../config/features';

/** This gym's on/off switches, from the public gym info (all on until it loads) */
export function useFeatures(): Features {
  const gymInfo = useGymInfoStore((s) => s.gymInfo);
  return readFeatures(gymInfo as { features?: Record<string, unknown> } | null);
}

/** Where website "Join" buttons go: the join form, or the contact page when joining online is off */
export function useJoinPath(): '/join' | '/contact' {
  return useFeatures().onlineJoin ? '/join' : '/contact';
}
