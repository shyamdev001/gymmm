import React, { useEffect, useId, useMemo, useState } from 'react';
import { refId, refName } from '../utils/refs';
import { istParts } from '../utils/helpers';
import { saleReceipts, StoreSale, ProductCategory, Product } from '../utils/storeApi';
import { numberCodec, useSessionState } from '../hooks/useSessionState';
import { useStoreCategories, useStoreProducts, useStoreSalesYear } from '../hooks/useAdminData';
import AdminPageHeader from './Admin/AdminPageHeader';

/**
 * What the store took in during a month. Money counts in the month it was RECEIVED (each
 * payment), so a sale ordered in March and paid off in April counts its April part in April.
 * Unknown money (loading, failed, switching year) is never shown as ₹0.
 */
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const rupees = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const shortDay = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short' }).format(d);
};
const PAGE = 15;

type PeriodSale = StoreSale & { receivedInPeriod: number; receivedOn: string[]; modes: string[] };

const StoreRevenue: React.FC = () => {
  const uid = useId();
  // Kept across refresh / section switches
  const [year, setYear] = useSessionState('storeRevenue.year', () => istParts(new Date()).year, numberCodec);
  const [month, setMonth] = useSessionState('storeRevenue.month', () => istParts(new Date()).month, numberCodec);
  const period = `${MONTHS[month]} ${year}`;
  const [visible, setVisible] = useState(PAGE);
  useEffect(() => { setVisible(PAGE); }, [year, month]);

  const salesQ = useStoreSalesYear(year, { view: 'revenue' });
  const categoriesQ = useStoreCategories();
  const productsQ = useStoreProducts(true);
  // The previous year's sales (kept while the new year loads) aren't this year's
  const known = salesQ.data !== undefined && !salesQ.isPlaceholderData;
  const failed = !known && salesQ.isError;
  const detailsKnown = categoriesQ.data !== undefined && productsQ.data !== undefined;
  const detailsFailed = !detailsKnown && (categoriesQ.isError || productsQ.isError);

  const sales: StoreSale[] = useMemo(() => (known ? salesQ.data ?? [] : []), [known, salesQ.data]);
  const categories: ProductCategory[] = useMemo(() => categoriesQ.data ?? [], [categoriesQ.data]);
  const products: Product[] = useMemo(() => productsQ.data ?? [], [productsQ.data]);

  const { periodSales, total, cash, online, byCategory, best } = useMemo(() => {
    const inPeriod = (date: string) => { const p = istParts(date); return p.year === year && p.month === month; };
    let total = 0, cash = 0, online = 0;
    const periodSales: PeriodSale[] = [];
    for (const sale of sales) {
      let received = 0;
      const days: string[] = [];
      const modes = new Set<string>();
      for (const r of saleReceipts(sale)) {
        if (!inPeriod(r.date)) continue;
        received += r.amount;
        total += r.amount;
        if (r.mode === 'cash') cash += r.amount;
        else if (r.mode === 'online') online += r.amount;
        days.push(r.date);
        modes.add(r.mode === 'online' ? 'Online' : 'Cash');
      }
      if (received > 0) periodSales.push({ ...sale, receivedInPeriod: received, receivedOn: days.sort(), modes: [...modes] });
    }
    // Latest money first
    periodSales.sort((a, b) => (b.receivedOn[b.receivedOn.length - 1] || '').localeCompare(a.receivedOn[a.receivedOn.length - 1] || ''));

    const productById = new Map(products.map((p) => [p._id, p]));
    // Keyed by category id; name kept from the sale snapshot so deleted categories still show
    const revenueByCat = new Map<string, { name: string; revenue: number }>();
    const statsByProduct = new Map<string, { sold: number; revenue: number; name: string; category: string }>();
    for (const sale of periodSales) {
      for (const item of sale.items) {
        const productId = refId(item.product as never);
        const product = productById.get(productId);
        const share = sale.totalAmount > 0 ? (item.priceAtSale * item.quantity) / sale.totalAmount : 0;
        const itemRevenue = sale.receivedInPeriod * share; // this period's money only
        const catId = String(item.categoryId || (product ? refId(product.category as never) : '') || 'uncategorized');
        const catName = item.categoryName || (product ? refName(product.category as never) : '') || 'No category';
        const cur = revenueByCat.get(catId) || { name: catName, revenue: 0 };
        cur.revenue += itemRevenue;
        revenueByCat.set(catId, cur);
        const st = statsByProduct.get(productId) || { sold: 0, revenue: 0, name: product?.name || item.productName || refName(item.product as never, 'Deleted product'), category: catName };
        st.sold += item.quantity;
        st.revenue += itemRevenue;
        statsByProduct.set(productId, st);
      }
    }
    // Categories that earned money this month, plus the rest at ₹0 so nothing looks missing
    const rows = new Map<string, { name: string; revenue: number }>();
    for (const c of categories) rows.set(c._id, { name: c.name, revenue: 0 });
    for (const [id, row] of revenueByCat) rows.set(id, { name: rows.get(id)?.name || row.name, revenue: (rows.get(id)?.revenue || 0) + row.revenue });
    const byCategory = [...rows.entries()].map(([id, r]) => ({ id, ...r })).sort((a, b) => b.revenue - a.revenue);
    const best = [...statsByProduct.entries()].map(([id, st]) => ({ id, ...st })).filter((p) => p.sold > 0).sort((a, b) => b.revenue - a.revenue).slice(0, 5);
    return { periodSales, total, cash, online, byCategory, best };
  }, [sales, categories, products, year, month]);

  const years = useMemo(() => {
    const now = istParts(new Date()).year;
    const list = new Set<number>([year]);
    for (let y = 2024; y <= now; y++) list.add(y);
    return [...list].sort((a, b) => b - a);
  }, [year]);

  const retry = () => {
    if (salesQ.isError) salesQ.refetch();
    if (categoriesQ.isError) categoriesQ.refetch();
    if (productsQ.isError) productsQ.refetch();
  };

  const pending = <span className="text-[15px] font-normal text-slate-500">Working it out…</span>;
  const money = (n: number) => (known ? rupees(n) : failed ? '—' : pending);
  const select = 'input-field min-h-11 w-auto py-0 pr-8';
  const h2 = 'text-[19px] font-semibold text-slate-900';

  return (
    <div className="animate-fadeIn space-y-8 pb-16">
      <AdminPageHeader
        title="Store sales"
        subtitle="What the store took in each month, and how it was paid."
        actions={
          <>
            <label htmlFor={`${uid}-m`} className="sr-only">Month</label>
            <select id={`${uid}-m`} value={month} onChange={(e) => setMonth(Number(e.target.value))} className={select}>
              {MONTHS.map((m, i) => <option key={m} value={i}>{m}</option>)}
            </select>
            <label htmlFor={`${uid}-y`} className="sr-only">Year</label>
            <select id={`${uid}-y`} value={year} onChange={(e) => setYear(Number(e.target.value))} className={select}>
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </>
        }
      />

      <section aria-labelledby={`${uid}-sum`} className="space-y-3">
        <h2 id={`${uid}-sum`} className={h2}>{period}</h2>
        <dl className="grid grid-cols-1 border-y border-foil/50 sm:grid-cols-3 sm:divide-x sm:divide-slate-200">
          <div className="py-4 sm:pr-6">
            <dt className="text-[13.5px] text-slate-500">Took in</dt>
            <dd className="mt-1 font-mono text-[26px] text-slate-900">{money(total)}</dd>
            {known && <dd className="text-[13px] text-slate-500">{periodSales.length} {periodSales.length === 1 ? 'sale' : 'sales'}</dd>}
          </div>
          <div className="border-t border-slate-200 py-4 sm:border-t-0 sm:px-6">
            <dt className="text-[13.5px] text-slate-500">In cash</dt>
            <dd className="mt-1 font-mono text-[26px] text-slate-900">{money(cash)}</dd>
          </div>
          <div className="border-t border-slate-200 py-4 sm:border-t-0 sm:pl-6">
            <dt className="text-[13.5px] text-slate-500">Online</dt>
            <dd className="mt-1 font-mono text-[26px] text-slate-900">{money(online)}</dd>
          </div>
        </dl>
        <p role="status" className="sr-only">
          {known ? `${period}: ${rupees(total)} from ${periodSales.length} ${periodSales.length === 1 ? 'sale' : 'sales'}.` : failed ? '' : 'Loading store sales…'}
        </p>
      </section>

      {failed ? (
        <div role="alert" className="space-y-3 border-l-2 border-oxblood pl-4">
          <p className="text-[14px] text-slate-800">Couldn’t load store sales. Check your connection, then try again.</p>
          <button type="button" onClick={retry} className="btn-outline min-h-11 px-4">Try again</button>
        </div>
      ) : !known ? (
        <div className="space-y-2" aria-hidden="true">
          {[0, 1, 2].map((i) => <div key={i} className="skeleton h-14 w-full" />)}
        </div>
      ) : periodSales.length === 0 ? (
        <p className="text-[14px] text-slate-700">No store payments came in during {period}.</p>
      ) : (
        <>
          {detailsFailed ? (
            <div role="alert" className="space-y-3 border-l-2 border-oxblood pl-4">
              <p className="text-[14px] text-slate-800">Couldn’t load the product list, so sales by category and best sellers aren’t shown.</p>
              <button type="button" onClick={retry} className="btn-outline min-h-11 px-4">Try again</button>
            </div>
          ) : !detailsKnown ? (
            <div className="skeleton h-32 w-full" aria-hidden="true" />
          ) : (
          <div className="grid grid-cols-1 gap-10 lg:grid-cols-2">
            <section aria-labelledby={`${uid}-cat`} className="space-y-3">
              <h2 id={`${uid}-cat`} className={h2}>By category</h2>
              {total > 0 ? (
                <dl className="space-y-2">
                  {byCategory.map((c) => (
                    <div key={c.id} className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)_6rem] items-center gap-3 text-[14px]">
                      <dt className="truncate text-slate-700">{c.name}</dt>
                      <dd aria-hidden="true" className="h-1.5 bg-slate-200">
                        <div className="h-full bg-foil" style={{ width: `${Math.round((c.revenue / total) * 100)}%` }} />
                      </dd>
                      <dd className="text-right font-mono text-slate-900">{rupees(c.revenue)}</dd>
                    </div>
                  ))}
                </dl>
              ) : <p className="text-[14px] text-slate-500">Nothing sold in {period}.</p>}
            </section>

            <section aria-labelledby={`${uid}-best`} className="space-y-3">
              <h2 id={`${uid}-best`} className={h2}>Best sellers</h2>
              {best.length > 0 ? (
                <ol className="divide-y divide-slate-200 border-y border-slate-200">
                  {best.map((p) => (
                    <li key={p.id} className="flex items-baseline justify-between gap-4 py-2.5">
                      <div className="min-w-0">
                        <p className="truncate text-[14.5px] font-semibold text-slate-900">{p.name}</p>
                        <p className="text-[13px] text-slate-500">{p.category} · {p.sold} sold</p>
                      </div>
                      <span className="font-mono text-[15px] text-slate-900">{rupees(p.revenue)}</span>
                    </li>
                  ))}
                </ol>
              ) : <p className="text-[14px] text-slate-500">Nothing sold in {period}.</p>}
            </section>
          </div>
          )}

          <section aria-labelledby={`${uid}-list`} className="space-y-3">
            <h2 id={`${uid}-list`} className={h2}>Money received in {period}</h2>
            {periodSales.length === 0 ? (
              <p className="text-[14px] text-slate-500">No payments came in during {period}.</p>
            ) : (
              <>
                <ul className="divide-y divide-slate-200 border-y border-slate-200">
                  {periodSales.slice(0, visible).map((s) => {
                    const days = s.receivedOn.map(shortDay).filter((v, i, a) => a.indexOf(v) === i).join(', ');
                    return (
                      <li key={s._id} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 py-3 sm:grid-cols-[4.5rem_minmax(0,1fr)_auto]">
                        <span className="hidden font-mono text-[13.5px] text-slate-500 sm:block">{days}</span>
                        <div className="min-w-0">
                          <p className="truncate text-[14.5px] font-semibold text-slate-900">{s.member?.name || s.guestDetails?.name || 'Walk-in'}</p>
                          <p className="truncate text-[13px] text-slate-500">
                            <span className="font-mono sm:hidden">{days} · </span>
                            {s.items.map((i) => `${i.productName || 'Item'}${i.quantity > 1 ? ` × ${i.quantity}` : ''}`).join(', ')} · {s.modes.join(' and ')}
                          </p>
                        </div>
                        <span className="font-mono text-[15px] text-slate-900">{rupees(s.receivedInPeriod)}</span>
                      </li>
                    );
                  })}
                </ul>
                {periodSales.length > visible && (
                  <button type="button" onClick={() => setVisible((v) => v + 25)} className="btn-outline min-h-11 px-4">
                    Show more ({periodSales.length - visible} left)
                  </button>
                )}
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
};

export default StoreRevenue;
