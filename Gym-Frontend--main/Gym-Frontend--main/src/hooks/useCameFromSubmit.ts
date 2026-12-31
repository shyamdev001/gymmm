import { useLocation } from 'react-router-dom';

/**
 * True when this page was reached from inside the app (after a form or payment),
 * false when its address was opened directly: a typed link, a bookmark or a new tab.
 * The router gives a page opened directly the key "default"; in-app moves get their own key,
 * which also survives a refresh.
 */
export function useCameFromSubmit(): boolean {
  const location = useLocation();
  const state = location.state as { submitted?: boolean } | null;
  return Boolean(state?.submitted) || location.key !== 'default';
}
