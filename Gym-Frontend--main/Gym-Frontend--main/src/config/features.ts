/**
 * Per-gym switches (mirrors the server's utils/features.js). Each gym turns off what it
 * doesn't offer. Anything unset counts as on, so gyms saved before switches existed lose nothing.
 * The server refuses a switched-off feature too; hiding it here is so nobody is offered it.
 */
export type FeatureKey =
  | 'checkinKiosk' | 'checkinQr' | 'checkinFingerprint'
  | 'store' | 'personalTraining' | 'plans'
  | 'memberRenewal' | 'onlineJoin' | 'aiCoach';

export type Features = Record<FeatureKey, boolean>;

export const FEATURES: Array<{ key: FeatureKey; label: string; hint: string; group: 'Check-in' | 'Members' | 'Extras' }> = [
  { key: 'checkinKiosk', group: 'Check-in', label: 'Front-desk check-in', hint: 'The tablet at the door where members type their number.' },
  { key: 'checkinQr', group: 'Check-in', label: 'QR check-in', hint: 'Members scan the live code on the check-in screen with the member app.' },
  { key: 'checkinFingerprint', group: 'Check-in', label: 'Fingerprint check-in', hint: "Members check in with their phone's fingerprint or face unlock." },
  { key: 'onlineJoin', group: 'Members', label: 'Joining online', hint: 'The join form on your website.' },
  { key: 'memberRenewal', group: 'Members', label: 'Renewing from the member app', hint: 'Members renew and pay from their phone. Off means they renew at the desk.' },
  { key: 'plans', group: 'Members', label: 'Diet and workout plans', hint: 'Plans you give members, shown in their app.' },
  { key: 'personalTraining', group: 'Extras', label: 'Personal training', hint: 'Selling and punching PT sessions. Use up or refund sessions people have left before turning it off.' },
  { key: 'store', group: 'Extras', label: 'The shop', hint: 'Products on your website and members’ orders. Finish orders waiting at the counter before turning it off.' },
  { key: 'aiCoach', group: 'Extras', label: 'The AI coach', hint: 'The coach and meal photo check in the member app.' },
];

export const FEATURE_KEYS = FEATURES.map((f) => f.key);

export function readFeatures(gymInfo: { features?: Partial<Record<string, unknown>> } | null | undefined): Features {
  const saved = gymInfo?.features || {};
  return Object.fromEntries(FEATURE_KEYS.map((k) => [k, saved[k] !== false])) as Features;
}

/** Staff pages that belong to one switch */
const SECTION_FEATURE: Record<string, FeatureKey> = {
  store: 'store',
  'store-revenue': 'store',
  pt: 'personalTraining',
  plans: 'plans',
};

export function sectionAllowed(sectionId: string, features: Features): boolean {
  const key = SECTION_FEATURE[sectionId];
  return key ? features[key] : true;
}

/** True when a server answer says the feature was switched off */
export function isFeatureOff(status: number, body: unknown): boolean {
  return status === 403 && typeof body === 'object' && body !== null && (body as { code?: unknown }).code === 'FEATURE_OFF';
}
