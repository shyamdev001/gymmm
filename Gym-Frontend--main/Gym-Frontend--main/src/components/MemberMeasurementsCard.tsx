import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Camera, Loader2, Trash2 } from 'lucide-react';
import { apiFetch } from '../utils/apiFetch';
import { API_BASE_URL } from '../config/urls';
import { formatDateDMY } from '../utils/helpers';
import { compressImage } from '../utils/imageCompressor';
import SheetDialog from './Admin/SheetDialog';
import { LIMITS, MEASUREMENT_RANGES, PHOTO_ACCEPT, focusFirstError, measurementError, photoError, type FieldErrors } from '../utils/memberValidate';

interface BodyMetric {
  _id: string;
  recordedAt: string;
  weightKg: number | null;
  bodyFatPct: number | null;
  waistCm: number | null;
  neckCm?: number | null;
  hipCm?: number | null;
  chestCm: number | null;
  armsCm: number | null;
  photoUrl?: string;
  notes?: string;
}

interface Props {
  token: string;
  onUnauthorized: () => void;
  onMetricsUpdated?: (latest: BodyMetric | null) => void;
}

const EMPTY_FORM = { weightKg: '', bodyFatPct: '', waistCm: '', neckCm: '', hipCm: '', chestCm: '', armsCm: '', notes: '' };
type FormKey = keyof typeof EMPTY_FORM;

type MeasureKey = Exclude<FormKey, 'notes'>;
const FIELDS: Array<{ key: MeasureKey; label: string; hint?: string }> = [
  { key: 'weightKg', label: 'Weight (kg)' },
  { key: 'bodyFatPct', label: 'Body fat (%)' },
  { key: 'waistCm', label: 'Waist (cm)' },
  { key: 'neckCm', label: 'Neck (cm)', hint: 'helps estimate body fat' },
  { key: 'hipCm', label: 'Hip (cm)' },
  { key: 'chestCm', label: 'Chest (cm)' },
  { key: 'armsCm', label: 'Arms (cm)' },
];

const summary = (m: BodyMetric) => [
  m.weightKg != null ? `${m.weightKg} kg` : null,
  m.bodyFatPct != null ? `${m.bodyFatPct}% fat` : null,
  m.waistCm != null ? `waist ${m.waistCm}` : null,
  m.chestCm != null ? `chest ${m.chestCm}` : null,
  m.armsCm != null ? `arms ${m.armsCm}` : null,
  m.neckCm != null ? `neck ${m.neckCm}` : null,
  m.hipCm != null ? `hip ${m.hipCm}` : null,
].filter(Boolean).join(' · ');

/** The newest known value of each measurement (an entry may hold only some of them) */
const latestKnown = (items: BodyMetric[]): BodyMetric | null => {
  if (!items.length) return null;
  const pick = <K extends keyof BodyMetric>(k: K) => items.find((m) => m[k] != null && m[k] !== '')?.[k] ?? null;
  return { ...items[0], weightKg: pick('weightKg') as number | null, bodyFatPct: pick('bodyFatPct') as number | null, waistCm: pick('waistCm') as number | null,
    neckCm: pick('neckCm') as number | null, hipCm: pick('hipCm') as number | null, chestCm: pick('chestCm') as number | null, armsCm: pick('armsCm') as number | null };
};

/** Fitness tab: the member's own weight and measurements over time */
const MemberMeasurementsCard: React.FC<Props> = ({ token, onUnauthorized, onMetricsUpdated }) => {
  const [items, setItems] = useState<BodyMetric[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [errors, setErrors] = useState<FieldErrors<MeasureKey | 'photo' | 'form'>>({});
  const [toDelete, setToDelete] = useState<BodyMetric | null>(null);
  const [deleting, setDeleting] = useState(false);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const logButtonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const firstFieldRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch(`${API_BASE_URL}/api/member/measurements`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) return onUnauthorized();
      const json = await res.json();
      if (res.ok && json.status === 'success' && Array.isArray(json.data)) {
        setItems(json.data);
        setLoadFailed(false);
      } else setLoadFailed(true);
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }, [token, onUnauthorized]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!loading) onMetricsUpdated?.(latestKnown(items));
  }, [items, loading, onMetricsUpdated]);

  const weightPoints = useMemo(
    () => items.filter((i) => typeof i.weightKg === 'number').slice(0, 12).reverse(),
    [items],
  );

  const line = useMemo(() => {
    if (weightPoints.length < 2) return null;
    const vals = weightPoints.map((p) => p.weightKg as number);
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const span = max - min || 1;
    const W = 300;
    const H = 64;
    const xy = vals.map((v, idx) => [
      (idx / (vals.length - 1)) * (W - 8) + 4,
      H - 6 - ((v - min) / span) * (H - 12),
    ]);
    return { pts: xy.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' '), last: xy[xy.length - 1], first: vals[0], latest: vals[vals.length - 1], min, max, W, H };
  }, [weightPoints]);

  // what was typed stays until it is saved, so a stray tap outside the sheet loses nothing
  const openLog = () => setOpen(true);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const found: FieldErrors<MeasureKey> = {};
    FIELDS.forEach((f) => { const m = measurementError(f.key, form[f.key]); if (m) found[f.key] = m; });
    const hasValue = FIELDS.some((f) => form[f.key].trim()) || photoFile;
    if (!hasValue) {
      setErrors({ form: 'Fill in at least one measurement, or add a photo.' });
      firstFieldRef.current?.focus();
      return;
    }
    setErrors(found);
    if (focusFirstError(FIELDS.map((f) => f.key), found, (k) => `progress-${k}`)) return;
    try {
      setSaving(true);
      let body: BodyInit;
      const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
      if (photoFile) {
        const fd = new FormData();
        Object.entries(form).forEach(([k, v]) => { if (v) fd.append(k, v); });
        // Phone camera photos are several MB: shrink before upload (send the original if that fails)
        const photo = await compressImage(photoFile, { maxWidth: 1280, maxHeight: 1280, quality: 0.8 })
          .then((c) => c.file)
          .catch(() => photoFile);
        fd.append('photo', photo, photo === photoFile ? photoFile.name : 'progress.jpg');
        body = fd;
      } else {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify({ ...form, notes: form.notes.trim() });
      }
      const res = await apiFetch(`${API_BASE_URL}/api/member/measurements`, { method: 'POST', headers, body });
      if (res.status === 401) return onUnauthorized();
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.status !== 'success') throw new Error(json.message || 'Could not save');
      toast.success('Progress saved');
      setForm(EMPTY_FORM);
      setPhotoFile(null);
      setErrors({});
      setSaving(false);
      setOpen(false);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!toDelete || deleting) return;
    try {
      setDeleting(true);
      const res = await apiFetch(`${API_BASE_URL}/api/member/measurements/${toDelete._id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) return onUnauthorized();
      if (!res.ok) throw new Error('Could not delete');
      const id = toDelete._id;
      const index = items.findIndex((x) => x._id === id);
      setItems((prev) => prev.filter((x) => x._id !== id));
      setToDelete(null);
      // the row (and its button) is gone: move focus to the next row, or to Log progress
      window.setTimeout(() => {
        const buttons = listRef.current?.querySelectorAll<HTMLButtonElement>('button');
        const next = buttons && buttons.length ? buttons[Math.min(index, buttons.length - 1)] : null;
        (next || logButtonRef.current)?.focus();
      }, 0);
      toast.success('Entry deleted');
    } catch {
      toast.error('Could not delete the entry. Check your connection.');
    } finally {
      setDeleting(false);
    }
  };

  const latest = items[0] || null;
  const photos = items.filter((i) => !!i.photoUrl);
  const beforePhoto = photos.length >= 2 ? photos[photos.length - 1] : null;
  const afterPhoto = photos.length >= 2 ? photos[0] : null;

  return (
    <section aria-labelledby="progress-h" className="m-card space-y-4">
      <div className="m-head">
        <h2 id="progress-h">Progress</h2>
        <button ref={logButtonRef} type="button" onClick={openLog} className="btn-outline press -my-1 min-h-11 px-4">Log progress</button>
      </div>

      {loading ? (
        <div role="status" className="space-y-2">
          <span className="sr-only">Loading your progress…</span>
          <div className="skeleton h-16" aria-hidden="true" />
        </div>
      ) : loadFailed && items.length === 0 ? (
        <div role="alert" className="flex items-center justify-between gap-3">
          <p className="text-[14px] text-slate-700">Couldn’t load your progress.</p>
          <button type="button" onClick={() => { setLoading(true); load(); }} className="btn-outline press min-h-11 shrink-0 px-4">Try again</button>
        </div>
      ) : !latest ? (
        <p className="text-[14px] text-slate-500">No entries yet. Log your weight and a few measurements, and you’ll see them change here over the weeks.</p>
      ) : (
        <>
          <dl className="grid grid-cols-3 gap-2">
            {([
              ['Weight', latest.weightKg, 'kg'],
              ['Body fat', latest.bodyFatPct, '%'],
              ['Waist', latest.waistCm, 'cm'],
            ] as const).map(([k, v, unit]) => (
              <div key={k} className="m-quiet !px-3 !py-2.5">
                <dt className="text-[12.5px] text-slate-500">{k}</dt>
                <dd className="font-numeral text-[20px] text-slate-900">
                  {v != null ? <>{v}<span className="ml-0.5 text-[13px] font-normal text-slate-500">{unit}</span></> : '—'}
                </dd>
              </div>
            ))}
          </dl>

          {line && (
            <figure>
              <svg viewBox={`0 0 ${line.W} ${line.H}`} className="h-16 w-full" role="img"
                aria-label={`Weight over your last ${weightPoints.length} entries: from ${line.first} kg to ${line.latest} kg`}>
                <line x1="0" x2={line.W} y1={line.H - 1} y2={line.H - 1} className="stroke-slate-200" strokeWidth="1" />
                <polyline fill="none" className="stroke-brand-500" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" points={line.pts} />
                <circle cx={line.last[0]} cy={line.last[1]} r="3.5" className="fill-brand-500" />
              </svg>
              <figcaption className="mt-1 flex justify-between tabular-nums text-[12px] text-slate-500">
                <span>Weight, last {weightPoints.length} entries</span>
                <span>{line.min}–{line.max} kg</span>
              </figcaption>
            </figure>
          )}

          {beforePhoto && afterPhoto && (
            <div className="grid grid-cols-2 gap-3">
              {([[beforePhoto, 'First photo'], [afterPhoto, 'Latest photo']] as const).map(([p, label]) => (
                <figure key={p._id}>
                  <img src={p.photoUrl} alt={`${label}, ${formatDateDMY(p.recordedAt)}`} className="aspect-[3/4] w-full rounded-[12px] border border-[rgb(var(--surface-200))] object-cover" loading="lazy" />
                  <figcaption className="mt-1 text-[12.5px] text-slate-500">{label} · <span className="tabular-nums">{formatDateDMY(p.recordedAt)}</span></figcaption>
                </figure>
              ))}
            </div>
          )}

          <ul ref={listRef} aria-label="Your entries" className="m-rows -mx-4 border-t border-[rgb(var(--surface-200))]">
            {items.slice(0, 8).map((m) => (
              <li key={m._id} className="flex items-center justify-between gap-3 py-1.5 pl-4 pr-2">
                <div className="min-w-0">
                  <p className="tabular-nums text-[12.5px] text-slate-500">{formatDateDMY(m.recordedAt)}</p>
                  <p className="truncate text-[14px] text-slate-900">{summary(m) || (m.photoUrl ? 'Photo only' : '—')}</p>
                </div>
                <button type="button" onClick={() => setToDelete(m)} aria-label={`Delete the entry from ${formatDateDMY(m.recordedAt)}`}
                  className="m-icon-btn press hover:!text-oxblood">
                  <Trash2 size={16} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      {open && (
        <SheetDialog
          title="Log your progress"
          subtitle="Fill in what you measured today. Everything is optional."
          onRequestClose={() => { if (!saving) setOpen(false); }}
          initialFocusRef={firstFieldRef}
          footer={
            <button type="submit" form="progress-form" aria-disabled={saving} className="btn-primary press min-h-12 w-full aria-disabled:opacity-70">
              {saving && <Loader2 size={16} className="animate-spin" aria-hidden="true" />} {saving ? 'Saving…' : 'Save'}
            </button>
          }
        >
          <form id="progress-form" onSubmit={submit} noValidate className="space-y-4">
            {errors.form && <p id="progress-form-error" role="alert" className="text-[13.5px] text-oxblood">{errors.form}</p>}
            <div className="grid grid-cols-2 gap-x-3 gap-y-4">
              {FIELDS.map((f, i) => {
                const range = MEASUREMENT_RANGES[f.key];
                const err = errors[f.key];
                const describedBy = [err ? `progress-${f.key}-error` : '', f.hint ? `progress-${f.key}-hint` : '', i === 0 && errors.form ? 'progress-form-error' : ''].filter(Boolean).join(' ');
                return (
                  <div key={f.key}>
                    <label htmlFor={`progress-${f.key}`} className="mb-1.5 block text-[13.5px] font-semibold text-slate-800">{f.label}</label>
                    <input id={`progress-${f.key}`} ref={i === 0 ? firstFieldRef : undefined} type="number" inputMode="decimal" step="0.1" min={range.min} max={range.max}
                      placeholder={`${range.min}–${range.max}`}
                      value={form[f.key]}
                      onChange={(e) => {
                        const v = e.target.value;
                        setForm((prev) => ({ ...prev, [f.key]: v }));
                        if (err || errors.form) setErrors((prev) => ({ ...prev, form: undefined, [f.key]: err ? (measurementError(f.key, v) || undefined) : undefined }));
                      }}
                      onBlur={(e) => setErrors((prev) => ({ ...prev, [f.key]: measurementError(f.key, e.target.value) || undefined }))}
                      readOnly={saving}
                      aria-invalid={err ? true : undefined}
                      aria-describedby={describedBy || undefined} className="input-field min-h-12 tabular-nums" />
                    {f.hint && <p id={`progress-${f.key}-hint`} className="mt-1 text-[12px] text-slate-500">{f.hint}</p>}
                    {err && <p id={`progress-${f.key}-error`} className="mt-1 text-[12.5px] text-oxblood">{err}</p>}
                  </div>
                );
              })}
            </div>
            <div>
              <label htmlFor="progress-notes" className="mb-1.5 block text-[13.5px] font-semibold text-slate-800">Note</label>
              <input id="progress-notes" type="text" maxLength={LIMITS.measurementNote} value={form.notes} onChange={(e) => setForm((prev) => ({ ...prev, notes: e.target.value }))} readOnly={saving} className="input-field min-h-11" />
            </div>
            <div className="flex items-center gap-3">
              <button type="button" onClick={() => { if (!saving) photoInputRef.current?.click(); }} className="btn-outline min-h-11 shrink-0 px-4">
                <Camera size={16} aria-hidden="true" /> {photoFile ? 'Change photo' : 'Add a photo'}
              </button>
              <p className={`min-w-0 text-[13px] leading-snug text-slate-500 ${photoFile ? 'truncate' : ''}`}>{photoFile ? photoFile.name : 'Only you and your trainer can see it.'}</p>
              <input ref={photoInputRef} type="file" accept={PHOTO_ACCEPT} className="hidden" tabIndex={-1} aria-hidden="true"
                onChange={(e) => {
                  const file = e.target.files?.[0] || null;
                  e.target.value = '';
                  const problem = photoError(file);
                  setErrors((prev) => ({ ...prev, photo: problem || undefined, form: undefined }));
                  if (!problem) setPhotoFile(file);
                }} />
            </div>
            {errors.photo && <p role="alert" className="text-[13px] text-oxblood">{errors.photo}</p>}
          </form>
        </SheetDialog>
      )}

      {toDelete && (
        <SheetDialog
          title="Delete this entry?"
          subtitle={`${formatDateDMY(toDelete.recordedAt)}${summary(toDelete) ? ` · ${summary(toDelete)}` : ''}. This can’t be undone.`}
          onRequestClose={() => { if (!deleting) setToDelete(null); }}
          footer={
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => { if (!deleting) setToDelete(null); }} className="btn-outline min-h-11 px-4">Keep it</button>
              <button type="button" onClick={confirmDelete} aria-disabled={deleting} className="btn-primary min-h-11 px-5 aria-disabled:opacity-60">{deleting ? 'Deleting…' : 'Delete'}</button>
            </div>
          }
        >
          <p className="text-[14px] text-slate-600">The numbers and any photo from that day are removed from your progress.</p>
        </SheetDialog>
      )}
    </section>
  );
};

export default MemberMeasurementsCard;
