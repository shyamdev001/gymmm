/** Reason sent when staff pause a membership from the admin panel. */
export const STAFF_FREEZE_REASON = 'Paused by staff';

// Reasons older versions of the panel stored automatically. They mean nothing to a reader.
const INTERNAL_REASONS = [/^admin paused via /i];

/** The freeze reason to show people, or null when there is nothing useful to say. */
export const freezeReasonText = (reason?: string | null): string | null => {
  const r = (reason || '').trim();
  if (!r || INTERNAL_REASONS.some((re) => re.test(r))) return null;
  return r;
};
