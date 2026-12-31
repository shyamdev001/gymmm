import React, { useMemo, useState } from 'react';
import { Product, ProductCategory, StoreSale, saleReceipts } from '../utils/storeApi';
import { useAdminInvalidate, useStoreCategories, useStoreProducts, useStoreSalesYear } from '../hooks/useAdminData';
import { useSessionState } from '../hooks/useSessionState';
import { useHasAction } from '../store/useAuthStore';
import { istParts } from '../utils/helpers';
import AdminPageHeader from './Admin/AdminPageHeader';
import ProductsPanel from './Admin/store/ProductsPanel';
import OrdersPanel from './Admin/store/OrdersPanel';
import ProductDialog from './Admin/store/ProductDialog';

/**
 * Admin → Store: the products the gym sells (stock, prices, categories) and the orders
 * members and walk-ins place. Money totals live on Store sales and Reports.
 */
type Tab = 'inventory' | 'sales';
const storeTabCodec = {
  encode: (t: Tab) => t,
  decode: (raw: unknown): Tab | undefined => (raw === 'inventory' || raw === 'sales' ? raw : undefined),
};
const inr = (n: number) => `₹${(Math.round(n * 100) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const NO_PRODUCTS: Product[] = [];
const NO_CATEGORIES: ProductCategory[] = [];
const NO_SALES: StoreSale[] = [];

const StoreManagement: React.FC = () => {
  const canManage = useHasAction('manageStoreProducts');
  const [tab, setTab] = useSessionState<Tab>('storeMgmt.tab', 'inventory', storeTabCodec);
  const [editing, setEditing] = useState<Product | null | 'new'>(null);

  const year = istParts(new Date()).year;
  // Staff see hidden products too, so they can switch them back on
  const productsQ = useStoreProducts(true);
  const categoriesQ = useStoreCategories();
  // Header numbers: the revenue view carries each payment's date, so "Taken today" counts money
  // received today (also on older orders), not today's orders. Same list as Store sales.
  const revenueSalesQ = useStoreSalesYear(year, { view: 'revenue' });
  const fullSalesQ = useStoreSalesYear(year, { view: 'full', enabled: tab === 'sales' });
  const invalidate = useAdminInvalidate();
  const refresh = () => { invalidate.store(); };

  const products = productsQ.data ?? NO_PRODUCTS;
  const categories = categoriesQ.data ?? NO_CATEGORIES;
  const sales = fullSalesQ.data ?? NO_SALES;
  const statsSales = fullSalesQ.data ?? revenueSalesQ.data;
  const paidSales = revenueSalesQ.data;

  const catalogueLoading = productsQ.isPending || categoriesQ.isPending;
  const catalogueFailed = (productsQ.isError && !productsQ.data) || (categoriesQ.isError && !categoriesQ.data);

  const numbers = useMemo(() => {
    const t = istParts(new Date());
    const isToday = (iso: string) => { const p = istParts(iso); return p.year === t.year && p.month === t.month && p.day === t.day; };
    return {
      takenToday: paidSales?.flatMap(saleReceipts).filter((r) => isToday(r.date)).reduce((sum, r) => sum + r.amount, 0),
      waiting: statsSales?.filter((s) => s.orderStatus === 'pending').length,
      low: products.filter((p) => p.status === 'active' && p.stockQuantity <= p.minStockAlert).length,
      hidden: products.filter((p) => p.status !== 'active').length,
    };
  }, [statsSales, paidSales, products]);
  const salesFailed = revenueSalesQ.isError && !paidSales;
  const unknown = (failed: boolean) => (failed ? '—' : 'Working it out…');

  const ordersState: 'loading' | 'error' | 'ready' = fullSalesQ.data ? 'ready' : fullSalesQ.isError ? 'error' : 'loading';

  return (
    <div className="enter space-y-5 pb-16">
      <AdminPageHeader
        title="Store"
        subtitle="What you sell, how much is left, and orders waiting for you."
        actions={canManage && tab === 'inventory' && !catalogueLoading && !catalogueFailed
          ? <button type="button" onClick={() => setEditing('new')} className="btn-primary press inline-flex min-h-11 items-center px-4">Add a product</button>
          : undefined}
      />

      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="desk-card desk-kpi">
          <dt className="k">Products</dt>
          <dd className="v">{catalogueLoading || catalogueFailed ? unknown(catalogueFailed) : products.length}</dd>
          {!catalogueLoading && !catalogueFailed && <dd className="s">{numbers.hidden > 0 ? `${numbers.hidden} hidden from members` : 'On sale in the member app'}</dd>}
        </div>
        <div className="desk-card desk-kpi">
          <dt className="k">Taken today</dt>
          <dd className="v">{numbers.takenToday === undefined ? unknown(salesFailed) : inr(numbers.takenToday)}</dd>
          {numbers.takenToday !== undefined && <dd className="s">Paid store orders</dd>}
        </div>
        <div className="desk-card desk-kpi">
          <dt className="k">Waiting for approval {numbers.waiting ? <span className="chip chip-warn">Action</span> : null}</dt>
          <dd className="v">{numbers.waiting === undefined ? unknown(salesFailed) : numbers.waiting}</dd>
          {numbers.waiting !== undefined && <dd className="s">{numbers.waiting ? 'Check the payment, then approve in Orders' : 'Nothing to approve'}</dd>}
        </div>
        <div className="desk-card desk-kpi">
          <dt className="k">Running low {numbers.low ? <span className="chip chip-warn">Restock</span> : null}</dt>
          <dd className="v">{catalogueLoading || catalogueFailed ? unknown(catalogueFailed) : numbers.low}</dd>
          {!catalogueLoading && !catalogueFailed && <dd className="s">{numbers.low ? 'Products with little stock left' : 'Stock looks fine'}</dd>}
        </div>
      </dl>

      <div role="group" aria-label="Store view" className="desk-tabs">
        {([['inventory', 'Products'], ['sales', 'Orders']] as const).map(([k, label]) => (
          <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)}
            className={`-mb-px min-h-11 border-b-2 text-[15px] font-semibold ${tab === k ? 'border-brand-500 text-slate-900' : 'border-transparent text-slate-500 hover:text-slate-900'}`}>
            {label}
            {k === 'sales' && numbers.waiting ? <span className="chip chip-warn">{numbers.waiting} waiting</span> : null}
          </button>
        ))}
      </div>

      {tab === 'inventory' ? (
        catalogueLoading ? (
          <div role="status" className="space-y-2">
            <span className="sr-only">Loading products…</span>
            {[0, 1, 2].map((i) => <div key={i} className="skeleton h-16 w-full" aria-hidden="true" />)}
          </div>
        ) : catalogueFailed ? (
          <div role="alert" className="space-y-3 desk-note is-bad">
            <p className="text-[14px] text-slate-800">Couldn’t load your products. Check your connection, then try again.</p>
            <button type="button" onClick={() => { productsQ.refetch(); categoriesQ.refetch(); }} className="btn-outline min-h-11 px-4">Try again</button>
          </div>
        ) : (
          <ProductsPanel
            products={products}
            categories={categories}
            canManage={canManage}
            onEdit={(p) => setEditing(p)}
            onAdd={() => setEditing('new')}
            onChanged={refresh}
            onCategoryAdded={() => categoriesQ.refetch()}
          />
        )
      ) : (
        <OrdersPanel sales={sales} state={ordersState} onRetry={() => fullSalesQ.refetch()} year={year} onChanged={refresh} />
      )}

      {editing !== null && (
        <ProductDialog
          product={editing === 'new' ? null : editing}
          categories={categories}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); refresh(); }}
        />
      )}
    </div>
  );
};

export default StoreManagement;
