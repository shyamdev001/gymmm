import React, { useId, useMemo, useRef, useState } from 'react';
import { toast } from 'react-hot-toast';
import { useQueryClient } from '@tanstack/react-query';
import Pager, { usePagination } from '../Pager';
import { refId, refName } from '../../../utils/refs';
import { uiConfirm } from '../../../store/useDialogStore';
import { useSessionState } from '../../../hooks/useSessionState';
import { adminKeys } from '../../../hooks/useAdminData';
import { createCategory, deleteProduct, Product, ProductCategory } from '../../../utils/storeApi';

interface Props {
  products: Product[];
  categories: ProductCategory[];
  canManage: boolean;
  onEdit: (p: Product) => void;
  /** Refresh store data after a change */
  onChanged: () => void;
  onCategoryAdded: () => Promise<unknown>;
}

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const ACTION = 'inline-flex min-h-11 items-center px-2 text-[13.5px] font-semibold underline-offset-4 hover:underline';
const salePrice = (p: Product) => (p.discount && p.discount > 0 ? p.price - (p.price * p.discount) / 100 : p.price);

const ProductsPanel: React.FC<Props> = ({ products, categories, canManage, onEdit, onChanged, onCategoryAdded }) => {
  const id = useId();
  const queryClient = useQueryClient();
  const [category, setCategory] = useSessionState<string | null>('storeMgmt.category', null);
  const [newCategory, setNewCategory] = useState('');
  const [categoryError, setCategoryError] = useState('');
  const [addingCategory, setAddingCategory] = useState(false);
  const listHeading = useRef<HTMLHeadingElement>(null);

  // A stored filter for a category that no longer exists shows everything
  const activeCategory = category && categories.some((c) => c._id === category) ? category : null;
  const shown = useMemo(() => (activeCategory ? products.filter((p) => refId(p.category as never) === activeCategory) : products), [products, activeCategory]);
  const pages = usePagination(shown, 25, activeCategory);

  const addCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newCategory.trim();
    if (addingCategory) return;
    if (!name) { setCategoryError('Type a name for the category.'); return; }
    if (categories.some((c) => c.name.trim().toLowerCase() === name.toLowerCase())) { setCategoryError(`“${name}” is already a category.`); return; }
    setAddingCategory(true);
    setCategoryError('');
    try {
      await createCategory({ name });
      setNewCategory('');
      await onCategoryAdded();
      toast.success(`Category “${name}” added.`);
    } catch (err) {
      setCategoryError(err instanceof Error && err.message ? err.message : 'Couldn’t add it. Try again.');
    } finally {
      setAddingCategory(false);
    }
  };

  const remove = async (p: Product) => {
    const ok = await uiConfirm({
      title: `Delete “${p.name}”?`,
      message: 'It comes off the store. Past sales keep their records.',
      confirmLabel: 'Delete product',
      tone: 'danger',
    });
    if (!ok) return;
    // Optimistic: remove the row now, restore it if the server refuses
    const key = adminKeys.storeProducts(true);
    const snapshot = queryClient.getQueryData<Product[]>(key);
    queryClient.setQueryData<Product[]>(key, (prev) => prev?.filter((x) => x._id !== p._id));
    listHeading.current?.focus();
    try {
      await deleteProduct(p._id);
      toast.success(`Deleted “${p.name}”.`);
    } catch (err) {
      queryClient.setQueryData(key, snapshot);
      toast.error(err instanceof Error && err.message ? err.message : 'Couldn’t delete it. Try again.');
    } finally {
      onChanged();
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div role="group" aria-label="Show category" className="flex flex-wrap gap-x-5 border-b border-slate-200">
          {[{ _id: '', name: 'All' }, ...categories].map((c) => {
            const on = (c._id || null) === activeCategory;
            return (
              <button key={c._id || 'all'} type="button" aria-pressed={on} onClick={() => setCategory(c._id || null)}
                className={`-mb-px min-h-11 border-b-2 text-[14px] font-semibold ${on ? 'border-foil text-slate-900' : 'border-transparent text-slate-500 hover:text-slate-900'}`}>
                {c.name}
              </button>
            );
          })}
        </div>
        {canManage && (
          <form onSubmit={addCategory} noValidate className="flex flex-col gap-1">
            <label htmlFor={`${id}-cat`} className="text-[13.5px] font-semibold text-slate-800">New category</label>
            <div className="flex gap-2">
              <input id={`${id}-cat`} value={newCategory} maxLength={50} onChange={(e) => { setNewCategory(e.target.value); setCategoryError(''); }}
                aria-invalid={categoryError ? true : undefined} aria-describedby={categoryError ? `${id}-cat-err` : undefined}
                className="input-field min-h-11 w-full sm:w-56" placeholder="Drinks" />
              <button type="submit" aria-disabled={addingCategory} className="btn-outline min-h-11 shrink-0 px-4 aria-disabled:opacity-60">{addingCategory ? 'Adding…' : 'Add category'}</button>
            </div>
            {categoryError && <p id={`${id}-cat-err`} className="text-[13px] text-oxblood">{categoryError}</p>}
          </form>
        )}
      </div>

      <section aria-labelledby={`${id}-h`}>
        <h2 id={`${id}-h`} ref={listHeading} tabIndex={-1} className="sr-only">Products</h2>
        {shown.length === 0 ? (
          <p className="text-[14px] text-slate-500">
            {activeCategory ? 'No products in this category.' : canManage ? 'No products yet. Add your first one to start selling.' : 'No products yet.'}
          </p>
        ) : (
          <>
            <ul className="divide-y divide-slate-200 border-y border-slate-200">
              {pages.pageItems.map((p) => {
                const low = p.stockQuantity <= p.minStockAlert;
                return (
                  <li key={p._id} className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center">
                    <div className="flex min-w-0 flex-1 items-center gap-4">
                      <div className="h-12 w-12 shrink-0 overflow-hidden bg-slate-100">
                        {p.image && <img src={p.image} alt="" loading="lazy" className="h-full w-full object-cover" />}
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-[14.5px] font-semibold text-slate-900">{p.name}</p>
                        <p className="flex flex-wrap gap-x-1.5 text-[13px] text-slate-500">
                          <span>{refName(p.category as never, 'No category')}</span>
                          <span aria-hidden="true">·</span>
                          <span className={p.stockQuantity === 0 ? 'text-oxblood' : ''}>{p.stockQuantity === 0 ? 'Out of stock' : `${p.stockQuantity} left`}</span>
                          {low && p.stockQuantity > 0 && <span className="text-amber-500">running low</span>}
                          {p.status !== 'active' && <><span aria-hidden="true">·</span><span>Hidden from the store</span></>}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-4 pl-16 sm:pl-0">
                      <div className="text-right">
                        <p className="font-mono text-[15px] text-slate-900">{inr(salePrice(p))}</p>
                        {p.discount && p.discount > 0 ? <p className="text-[12.5px] text-slate-500"><s>{inr(p.price)}</s> {p.discount}% off</p> : null}
                      </div>
                      {canManage && (
                        <div className="flex">
                          <button type="button" onClick={() => onEdit(p)} aria-label={`Edit ${p.name}`} className={`${ACTION} text-foil`}>Edit</button>
                          <button type="button" onClick={() => remove(p)} aria-label={`Delete ${p.name}`} className={`${ACTION} text-slate-500 hover:text-oxblood`}>Delete</button>
                        </div>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
            <Pager {...pages} />
          </>
        )}
      </section>
    </div>
  );
};

export default ProductsPanel;
