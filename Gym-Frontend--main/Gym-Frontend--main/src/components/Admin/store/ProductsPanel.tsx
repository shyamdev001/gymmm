import React, { useId, useMemo, useRef, useState } from 'react';
import { toast } from 'react-hot-toast';
import { useQueryClient } from '@tanstack/react-query';
import Pager, { usePagination } from '../Pager';
import { refId, refName } from '../../../utils/refs';
import { uiConfirm } from '../../../store/useDialogStore';
import { useSessionState } from '../../../hooks/useSessionState';
import { adminKeys } from '../../../hooks/useAdminData';
import { createCategory, deleteProduct, Product, ProductCategory } from '../../../utils/storeApi';
import ProductImage from '../../ProductImage';

interface Props {
  products: Product[];
  categories: ProductCategory[];
  canManage: boolean;
  onEdit: (p: Product) => void;
  /** Opens the add-product dialog from the empty state. */
  onAdd?: () => void;
  /** Refresh store data after a change */
  onChanged: () => void;
  onCategoryAdded: () => Promise<unknown>;
}

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const ACTION = 'inline-flex min-h-10 items-center rounded-[8px] px-3 text-[13.5px] font-semibold transition-colors hover:bg-slate-100';
const salePrice = (p: Product) => (p.discount && p.discount > 0 ? p.price - (p.price * p.discount) / 100 : p.price);

const ProductsPanel: React.FC<Props> = ({ products, categories, canManage, onEdit, onAdd, onChanged, onCategoryAdded }) => {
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
    const focusInput = () => document.getElementById(`${id}-cat`)?.focus();
    if (!name) { setCategoryError('Type a name for the category.'); focusInput(); return; }
    if (categories.some((c) => c.name.trim().toLowerCase() === name.toLowerCase())) { setCategoryError(`“${name}” is already a category.`); focusInput(); return; }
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
    <div className="space-y-4">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div role="group" aria-label="Show category" className="segmented flex-wrap self-start">
          {[{ _id: '', name: 'All' }, ...categories].map((c) => {
            const on = (c._id || null) === activeCategory;
            return (
              <button key={c._id || 'all'} type="button" aria-pressed={on} onClick={() => setCategory(c._id || null)}
                >
                {c.name}
              </button>
            );
          })}
        </div>
        {canManage && (
          <form onSubmit={addCategory} noValidate className="flex flex-col gap-1">
            <label htmlFor={`${id}-cat`} className="desk-label">New category</label>
            <div className="flex gap-2">
              <input id={`${id}-cat`} value={newCategory} maxLength={50} onChange={(e) => { setNewCategory(e.target.value); setCategoryError(''); }}
                aria-invalid={categoryError ? true : undefined} aria-describedby={categoryError ? `${id}-cat-err` : undefined}
                className="input-field min-h-10 w-full px-3 sm:w-56" placeholder="Drinks" />
              <button type="submit" aria-disabled={addingCategory} className="btn-outline press inline-flex !min-h-10 shrink-0 items-center gap-2 px-4 aria-disabled:opacity-60">{addingCategory && <span className="btn-spinner" aria-hidden="true" />}{addingCategory ? 'Adding…' : 'Add category'}</button>
            </div>
            {categoryError && <p id={`${id}-cat-err`} className="desk-error">{categoryError}</p>}
          </form>
        )}
      </div>

      <section aria-labelledby={`${id}-h`} className="desk-card overflow-hidden">
        <h2 id={`${id}-h`} ref={listHeading} tabIndex={-1} className="sr-only">Products</h2>
        {shown.length === 0 ? (
          <div className="empty">
            <p className="text-[15px] font-semibold text-slate-900">
              {activeCategory ? 'No products in this category.' : canManage ? 'No products yet. Add your first one to start selling.' : 'No products yet.'}
            </p>
            {!activeCategory && canManage && (
              <p className="mx-auto mt-1 max-w-sm text-[13px] text-slate-500">Members see what you add in the app’s store. Water, shakes and supplements are a good start.</p>
            )}
            {!activeCategory && canManage && onAdd && (
              <button type="button" onClick={onAdd} className="btn-outline press mt-3 min-h-11 px-4 text-[14px]">Add the first product</button>
            )}
          </div>
        ) : (
          <>
            <ul className="divide-y divide-slate-100">
              {pages.pageItems.map((p) => {
                const low = p.stockQuantity <= p.minStockAlert;
                return (
                  <li key={p._id} className="flex flex-col gap-3 px-4 py-3 transition-colors hover:bg-slate-50 sm:flex-row sm:items-center sm:px-5">
                    <div className="flex min-w-0 flex-1 items-center gap-4">
                      <div className="h-12 w-12 shrink-0 overflow-hidden rounded-[10px] bg-slate-100 ring-1 ring-slate-200">
                        <ProductImage src={p.image} alt="" loading="lazy" className="h-full w-full object-cover" />
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-[14.5px] font-semibold text-slate-900">{p.name}</p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px] text-slate-500">
                          <span>{refName(p.category as never, 'No category')}</span>
                          <span aria-hidden="true">·</span>
                          <span className={p.stockQuantity === 0 ? 'chip chip-bad' : ''}>{p.stockQuantity === 0 ? 'Out of stock' : `${p.stockQuantity} left`}</span>
                          {low && p.stockQuantity > 0 && <span className="chip chip-warn">running low</span>}
                          {p.status !== 'active' && <span className="chip chip-mute">Hidden from the store</span>}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-4 pl-16 sm:pl-0">
                      <div className="text-right">
                        <p className="font-numeral text-[15px] font-semibold tabular-nums text-slate-900">{inr(salePrice(p))}</p>
                        {p.discount && p.discount > 0 ? <p className="text-[12.5px] text-slate-500"><s>{inr(p.price)}</s> {p.discount}% off</p> : null}
                      </div>
                      {canManage && (
                        <div className="flex gap-1">
                          <button type="button" onClick={() => onEdit(p)} aria-label={`Edit ${p.name}`} className={`${ACTION} text-brand-700`}>Edit</button>
                          <button type="button" onClick={() => remove(p)} aria-label={`Delete ${p.name}`} className={`${ACTION} text-slate-500 hover:bg-rose-50 hover:text-rose-600`}>Delete</button>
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
