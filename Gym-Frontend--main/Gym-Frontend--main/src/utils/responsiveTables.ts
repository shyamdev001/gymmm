// Copies each column header onto its cells as data-label, so tables marked
// `responsive-table` can render as stacked cards on phones (see index.css).
const labelTable = (table: HTMLTableElement) => {
  const headers = Array.from(table.querySelectorAll('thead th')).map(th => th.textContent?.trim() || '');
  table.querySelectorAll('tbody tr').forEach(tr => {
    Array.from(tr.children).forEach((cell, i) => {
      const label = headers[i] || '';
      if (cell.getAttribute('data-label') !== label) cell.setAttribute('data-label', label);
    });
  });
};

// Only the admin panel uses these tables, so AdminPanel starts this on mount and stops it on
// unmount (it used to watch every DOM change on public and member pages too).
// Returns a cleanup function.
export const initResponsiveTables = (root: HTMLElement = document.body) => {
  const run = () => document.querySelectorAll<HTMLTableElement>('table.responsive-table').forEach(labelTable);
  let queued = false;
  // Rows are rendered/updated by React, so re-label whenever the DOM changes (batched per frame)
  const observer = new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; run(); });
  });
  observer.observe(root, { childList: true, subtree: true });
  run();
  return () => observer.disconnect();
};
