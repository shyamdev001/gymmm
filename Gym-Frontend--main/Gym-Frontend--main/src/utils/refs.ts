/**
 * Null-safe helpers for Mongo refs that may be an id string, a populated object, or null
 * (populate returns null when the referenced category/product was deleted).
 * Note: typeof null === 'object', so a bare `typeof x === 'object' ? x._id : x` crashes on null.
 */
type Ref = string | { _id?: string; name?: string } | null | undefined;

export const refId = (ref: Ref): string =>
  ref && typeof ref === 'object' ? String(ref._id ?? '') : (ref ?? '');

export const refName = (ref: Ref, fallback = ''): string =>
  ref && typeof ref === 'object' && ref.name ? ref.name : fallback;
