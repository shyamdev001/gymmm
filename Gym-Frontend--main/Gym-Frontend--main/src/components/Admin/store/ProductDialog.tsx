import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { toast } from 'react-hot-toast';
import SheetDialog from '../SheetDialog';
import { refId } from '../../../utils/refs';
import { uiConfirm } from '../../../store/useDialogStore';
import { createProduct, updateProduct, Product, ProductCategory } from '../../../utils/storeApi';
import { FieldError, fileError } from '../../../utils/validate';

interface Props {
  /** null = add a new product */
  product: Product | null;
  categories: ProductCategory[];
  onClose: () => void;
  onSaved: () => void;
}

type Form = { name: string; category: string; price: string; discount: string; stockQuantity: string; minStockAlert: string; description: string; status: 'active' | 'inactive' };
type Errors = Partial<Record<keyof Form, string>>;

const LABEL = 'desk-label';
const ERR = 'desk-error';
const MONEY = /^\d+(\.\d{1,2})?$/;
const WHOLE = /^\d+$/;

const validate = (f: Form): Errors => {
  const e: Errors = {};
  if (!f.name.trim()) e.name = 'Give the product a name.';
  if (!f.category) e.category = 'Pick a category.';
  if (!f.price.trim()) e.price = 'Enter the price.';
  else if (!MONEY.test(f.price.trim()) || Number(f.price) <= 0) e.price = 'Enter a price above ₹0, like 1200 or 1200.50.';
  else if (Number(f.price) > 1000000) e.price = 'That’s more than ₹10,00,000. Check the number.';
  if (f.discount.trim() && (!MONEY.test(f.discount.trim()) || Number(f.discount) > 100)) e.discount = 'Enter a discount from 0 to 100.';
  if (!f.stockQuantity.trim()) e.stockQuantity = 'Enter how many are in stock.';
  else if (!WHOLE.test(f.stockQuantity.trim())) e.stockQuantity = 'Enter a whole number, like 12.';
  else if (Number(f.stockQuantity) > 100000) e.stockQuantity = 'Stock can be at most 100,000.';
  if (f.minStockAlert.trim() && !WHOLE.test(f.minStockAlert.trim())) e.minStockAlert = 'Enter a whole number, like 5.';
  else if (Number(f.minStockAlert) > 100000) e.minStockAlert = 'Use 100,000 or less.';
  return e;
};

const ProductDialog: React.FC<Props> = ({ product, categories, onClose, onSaved }) => {
  const id = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const initial = useMemo<Form>(() => product
    ? {
        name: product.name, category: refId(product.category as never), price: String(product.price), discount: String(product.discount || 0),
        stockQuantity: String(product.stockQuantity), minStockAlert: String(product.minStockAlert ?? 5), description: product.description || '', status: product.status,
      }
    : { name: '', category: categories[0]?._id ?? '', price: '', discount: '0', stockQuantity: '', minStockAlert: '5', description: '', status: 'active' },
  // Only the product decides the starting values; categories arriving later must not reset typing
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [product]);
  const [form, setForm] = useState<Form>(initial);
  const [errors, setErrors] = useState<Errors>({});
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [preview, setPreview] = useState(product?.image || '');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  // Free the preview made from a picked file
  useEffect(() => () => { if (preview.startsWith('blob:')) URL.revokeObjectURL(preview); }, [preview]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    if (errors[k]) setErrors((e) => ({ ...e, [k]: undefined }));
  };
  const dirty = imageFile !== null || JSON.stringify(form) !== JSON.stringify(initial);

  const close = async () => {
    if (saving) return;
    if (dirty && !(await uiConfirm({ title: 'Close without saving?', message: 'What you entered for this product will be lost.', confirmLabel: 'Close without saving', tone: 'danger' }))) return;
    onClose();
  };

  const pickImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    // Same as the server (routes/storeRoutes.js): JPG, PNG or WebP, up to 5 MB
    const bad = fileError(file, { types: ['image/jpeg', 'image/png', 'image/webp'], maxBytes: 5 * 1024 * 1024, typeMessage: 'Pick a JPG, PNG or WebP photo.' });
    if (bad) { setSaveError(bad); return; }
    setSaveError('');
    setImageFile(file);
    setPreview(URL.createObjectURL(file));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const found = validate(form);
    setErrors(found);
    const first = (Object.keys(found) as (keyof Form)[])[0];
    if (first) { document.getElementById(`${id}-${first}`)?.focus(); return; }
    setSaving(true);
    setSaveError('');
    const numbers = {
      name: form.name.trim(), category: form.category, price: Number(form.price), discount: Number(form.discount || 0),
      stockQuantity: Number(form.stockQuantity), minStockAlert: Number(form.minStockAlert || 0), description: form.description.trim(), status: form.status,
      // The count this form loaded: the server applies only the difference, so items sold
      // while the form was open are not written back
      ...(product ? { previousStockQuantity: product.stockQuantity } : {}),
    };
    let payload: FormData | typeof numbers = numbers;
    if (imageFile) {
      const fd = new FormData();
      Object.entries(numbers).forEach(([k, v]) => fd.append(k, String(v)));
      fd.append('image', imageFile);
      payload = fd;
    }
    try {
      if (product) await updateProduct(product._id, payload as never);
      else await createProduct(payload as never);
      toast.success(product ? 'Product saved.' : `“${numbers.name}” added.`);
      onSaved();
    } catch (err) {
      const field = err instanceof FieldError ? err.field as keyof Form | undefined : undefined;
      if (field && field in form) {
        setErrors({ [field]: (err as Error).message });
        document.getElementById(`${id}-${field}`)?.focus();
      } else {
        setSaveError(err instanceof Error && err.message ? err.message : 'Couldn’t save the product. Try again.');
      }
      setSaving(false);
    }
  };

  const field = (k: keyof Form) => ({
    id: `${id}-${k}`,
    'aria-invalid': errors[k] ? true : undefined,
    'aria-describedby': errors[k] ? `${id}-${k}-err` : undefined,
  });
  const err = (k: keyof Form) => errors[k] && <p id={`${id}-${k}-err`} className={ERR}>{errors[k]}</p>;
  const finalPrice = Number(form.price) > 0 && Number(form.discount) > 0 && Number(form.discount) <= 100
    ? Math.round(Number(form.price) * (1 - Number(form.discount) / 100)) : null;

  return (
    <SheetDialog
      title={product ? `Edit ${product.name}` : 'Add a product'}
      onRequestClose={close}
      initialFocusRef={nameRef}
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" onClick={close} aria-disabled={saving} className="btn-outline min-h-11 px-4 aria-disabled:opacity-60">Cancel</button>
          <button type="submit" form={`${id}-form`} aria-disabled={saving} className="btn-primary min-h-11 px-5 aria-disabled:opacity-60">
            {saving && <span className="btn-spinner" aria-hidden="true" />} {saving ? 'Saving…' : product ? 'Save product' : 'Add product'}
          </button>
        </div>
      }
    >
      <form id={`${id}-form`} onSubmit={submit} noValidate className="space-y-5">
        {saveError && <p role="alert" className="desk-note is-bad text-[14px] text-slate-800">{saveError}</p>}
        <div>
          <label htmlFor={`${id}-name`} className={LABEL}>Name</label>
          <input ref={nameRef} {...field('name')} className="input-field min-h-11" maxLength={100} value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="Whey protein 1 kg" />
          {err('name')}
        </div>
        <div>
          <label htmlFor={`${id}-category`} className={LABEL}>Category</label>
          {categories.length === 0 ? (
            <p id={`${id}-category`} tabIndex={-1} className="text-[14px] text-slate-500">Add a category on the Products list first, then come back.</p>
          ) : (
            <select {...field('category')} className="input-field min-h-11" value={form.category} onChange={(e) => set('category', e.target.value)}>
              {!form.category && <option value="">Pick a category</option>}
              {categories.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
            </select>
          )}
          {err('category')}
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label htmlFor={`${id}-price`} className={LABEL}>Price (₹)</label>
            <input {...field('price')} inputMode="decimal" className="input-field min-h-11 font-numeral tabular-nums" value={form.price} onChange={(e) => set('price', e.target.value)} placeholder="1200" />
            {err('price')}
          </div>
          <div>
            <label htmlFor={`${id}-discount`} className={LABEL}>Discount (%)</label>
            <input {...field('discount')} inputMode="decimal" className="input-field min-h-11 font-numeral tabular-nums" value={form.discount} onChange={(e) => set('discount', e.target.value)} placeholder="0" />
            {err('discount') || (finalPrice !== null && <p className="mt-1 text-[13px] text-slate-500">Sells for ₹{finalPrice.toLocaleString('en-IN')}</p>)}
          </div>
          <div>
            <label htmlFor={`${id}-stockQuantity`} className={LABEL}>How many in stock</label>
            <input {...field('stockQuantity')} inputMode="numeric" className="input-field min-h-11 font-numeral tabular-nums" value={form.stockQuantity} onChange={(e) => set('stockQuantity', e.target.value)} placeholder="12" />
            {err('stockQuantity')}
          </div>
          <div>
            <label htmlFor={`${id}-minStockAlert`} className={LABEL}>Warn me at</label>
            <input {...field('minStockAlert')} inputMode="numeric" className="input-field min-h-11 font-numeral tabular-nums" value={form.minStockAlert} onChange={(e) => set('minStockAlert', e.target.value)} placeholder="5" />
            {err('minStockAlert') || <p className="mt-1 text-[13px] text-slate-500">Marked “running low” at or below this.</p>}
          </div>
        </div>
        <div>
          <label htmlFor={`${id}-description`} className={LABEL}>Description <span className="font-normal text-slate-500">(optional)</span></label>
          <textarea id={`${id}-description`} rows={3} maxLength={1000} className="input-field resize-none" value={form.description} onChange={(e) => set('description', e.target.value)} />
        </div>
        <div>
          <p className={LABEL}>Photo <span className="font-normal text-slate-500">(optional)</span></p>
          <div className="flex items-center gap-4">
            <div className="h-20 w-20 shrink-0 overflow-hidden bg-slate-100">
              {preview && <img src={preview} alt="" className="h-full w-full object-cover" />}
            </div>
            <button type="button" onClick={() => fileRef.current?.click()} className="btn-outline min-h-11 px-4">{preview ? 'Change photo' : 'Choose a photo'}</button>
            <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" tabIndex={-1} aria-hidden="true" onChange={pickImage} />
          </div>
        </div>
        <label className="flex min-h-11 items-center gap-3 text-[14px] text-slate-800">
          <input type="checkbox" className="h-5 w-5" checked={form.status === 'active'} onChange={(e) => set('status', e.target.checked ? 'active' : 'inactive')} />
          Show in the store
        </label>
      </form>
    </SheetDialog>
  );
};

export default ProductDialog;
