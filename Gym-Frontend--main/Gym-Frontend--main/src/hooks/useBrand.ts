import { useEffect } from 'react';
import { useGymInfoStore } from '../store/useGymInfoStore';
import { AppTheme, DEFAULT_THEME, sanitizeTheme } from '../utils/theme';

/**
 * Per-gym branding for every screen (white-label).
 * Source: Admin → Settings → Gym Info (cached in useGymInfoStore).
 * Before the first fetch, falls back to VITE_GYM_NAME / VITE_GYM_CITY set per deployment.
 */
export interface Brand {
  name: string;          // "Ironside Fitness"
  shortName: string;     // "IRONSIDE" (navbar, slips)
  fullName: string;      // "Ironside Fitness Pune" (name + city, for titles/alt text)
  tagline: string;
  city: string;
  address: string;
  phone: string;
  email: string;
  logoUrl: string;
  theme: AppTheme;
  ownerName: string;
  aboutStory: string;
  social: { instagram: string; facebook: string; youtube: string; whatsapp: string };
}

const ENV_NAME = (import.meta.env.VITE_GYM_NAME as string | undefined)?.trim() || 'Gym';
const ENV_CITY = (import.meta.env.VITE_GYM_CITY as string | undefined)?.trim() || '';

const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

export function useBrand(): Brand {
  const gymInfo = useGymInfoStore((st) => st.gymInfo);
  const fetchGymInfo = useGymInfoStore((st) => st.fetchGymInfo);

  useEffect(() => {
    fetchGymInfo();
  }, [fetchGymInfo]);

  // "My Gym" is the backend's placeholder until the gym saves its own name
  const savedName = s(gymInfo?.name);
  const name = (savedName.toLowerCase() === 'my gym' ? '' : savedName) || ENV_NAME;
  const city = s(gymInfo?.city) || ENV_CITY;
  const social = gymInfo?.socialLinks || {};
  return {
    name,
    shortName: (s(gymInfo?.shortName) || name).toUpperCase(),
    fullName: city && !name.toLowerCase().includes(city.toLowerCase()) ? `${name} ${city}` : name,
    tagline: s(gymInfo?.tagline),
    city,
    address: s(gymInfo?.address),
    phone: s(gymInfo?.phone) || s(gymInfo?.footer?.contactPhone),
    email: s(gymInfo?.email) || s(gymInfo?.footer?.contactEmail),
    logoUrl: s(gymInfo?.logoUrl),
    theme: gymInfo?.theme ? sanitizeTheme(gymInfo.theme) : DEFAULT_THEME,
    ownerName: s(gymInfo?.ownerName),
    aboutStory: s(gymInfo?.aboutStory),
    social: {
      instagram: s(social.instagram),
      facebook: s(social.facebook),
      youtube: s(social.youtube),
      whatsapp: s(social.whatsapp),
    },
  };
}

/** Split "IRONSIDE FITNESS" → ["IRONSIDE", "FITNESS"] for the two-tone logo text used in navbars. */
export const splitBrandWords = (shortName: string): [string, string] => {
  const parts = shortName.trim().split(/\s+/);
  if (parts.length === 1) return [parts[0], ''];
  return [parts[0], parts.slice(1).join(' ')];
};
