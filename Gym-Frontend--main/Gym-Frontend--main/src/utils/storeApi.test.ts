import { afterEach, describe, expect, test, vi } from 'vitest';
import { mockFetch, json } from '../test/fetchMock';
import { getAllSalesPaged, getSales } from './storeApi';

const sale = (id: string) => ({ _id: id, totalAmount: 100, items: [] });

afterEach(() => vi.unstubAllGlobals());

describe('store sales paging', () => {
  test('the full Orders list is fetched in bounded pages and never lists a sale twice', async () => {
    const calls = mockFetch(
      json({ success: true, data: [sale('a'), sale('b')], pagination: { total: 5, page: 1, limit: 2, pages: 3 } }),
      json({ success: true, data: [sale('b'), sale('c')], pagination: { total: 5, page: 2, limit: 2, pages: 3 } }),
      json({ success: true, data: [sale('d')], pagination: { total: 5, page: 3, limit: 2, pages: 3 } }),
    );
    const rows = await getAllSalesPaged(2026, 2);
    expect(rows.map((r) => r._id)).toEqual(['a', 'b', 'c', 'd']);
    expect(calls).toHaveLength(3);
    calls.forEach((c, i) => {
      expect(c.url).toContain('year=2026');
      expect(c.url).toContain(`page=${i + 1}`);
      expect(c.url).toContain('limit=2');
    });
  });

  test('the revenue view keeps its one unpaged call shape (Reports, Store Revenue)', async () => {
    const calls = mockFetch(json({ success: true, data: [sale('a')], pagination: { total: 1, page: 1, limit: 0, pages: 1 } }));
    const rows = await getSales({ year: 2026, view: 'revenue' });
    expect(rows).toHaveLength(1);
    expect(calls[0].url).toMatch(/\/api\/store\/sales\?year=2026&view=revenue$/);
  });
});
