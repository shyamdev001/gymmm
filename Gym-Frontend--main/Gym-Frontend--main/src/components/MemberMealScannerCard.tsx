import React, { useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Camera, Loader2, X } from 'lucide-react';
import { apiFetch } from '../utils/apiFetch';
import { API_BASE_URL } from '../config/urls';
import { toISTDateString } from '../utils/helpers';
import { compressImage } from '../utils/imageCompressor';
import { LIMITS, PHOTO_ACCEPT, photoError } from '../utils/memberValidate';
import { HABITS_CHANGED_EVENT } from './MemberHabitsCard';

interface MealScanResult {
  mode: 'gemini' | 'smart-engine';
  mealName: string;
  calories: number;
  proteinGrams: number;
  carbsGrams: number;
  fatGrams: number;
  verdict: string;
  proteinTip: string;
  suggestedSupplement: string | null;
}

interface Props {
  token: string;
  proteinTargetGrams?: number;
  onUnauthorized: () => void;
}

const getTodayProteinKey = () => `member_protein_logged_${toISTDateString(new Date())}`;
const getHabitKey = () => `member_habits_${toISTDateString(new Date())}`;

const readLoggedProtein = (): number => {
  try {
    const v = Number(localStorage.getItem(getTodayProteinKey()) || 0);
    return Number.isFinite(v) && v >= 0 ? v : 0;
  } catch {
    return 0;
  }
};

/** Fitness tab: type or photograph a meal, see its rough numbers, and add its protein to today */
const MemberMealScannerCard: React.FC<Props> = ({ token, proteinTargetGrams = 90, onUnauthorized }) => {
  const [mealText, setMealText] = useState('');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<MealScanResult | null>(null);
  // today's total, tagged with its India date so an app left open overnight starts again at 0
  const [logged, setLogged] = useState(() => ({ day: toISTDateString(new Date()), grams: readLoggedProtein() }));
  const today = toISTDateString(new Date());
  const loggedProtein = logged.day === today ? logged.grams : readLoggedProtein();
  const [announce, setAnnounce] = useState('');
  const photoInputRef = useRef<HTMLInputElement>(null);
  const mealInputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');

  const scanMeal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    if (!mealText.trim() && !photoFile) {
      setError('Type what you ate, or add a photo of it.');
      mealInputRef.current?.focus();
      return;
    }
    setError('');

    try {
      setLoading(true);
      let body: BodyInit;
      const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
      if (photoFile) {
        const fd = new FormData();
        if (mealText.trim()) fd.append('mealText', mealText.trim());
        fd.append('proteinTargetGrams', String(proteinTargetGrams));
        // Phone camera photos are several MB: shrink before upload (send the original if that fails)
        const photo = await compressImage(photoFile, { maxWidth: 1280, maxHeight: 1280, quality: 0.8 })
          .then((c) => c.file)
          .catch(() => photoFile);
        fd.append('photo', photo, photo === photoFile ? photoFile.name : 'meal.jpg');
        body = fd;
      } else {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify({ mealText: mealText.trim(), proteinTargetGrams });
      }

      const res = await apiFetch(`${API_BASE_URL}/api/member/meal-scan`, { method: 'POST', headers, body });
      if (res.status === 401) return onUnauthorized();
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.status !== 'success') throw new Error(json.message || 'Could not read that meal');

      const data = json.data as MealScanResult;
      setResult(data);
      // the larger of what this screen counted and what is stored (another tab may have added some)
      const base = Math.max(loggedProtein, readLoggedProtein());
      const nextProtein = Math.round(base + (Number(data.proteinGrams) || 0));
      setLogged({ day: today, grams: nextProtein });
      setAnnounce(`Logged ${data.mealName}: ${Number(data.proteinGrams) || 0} g protein, ${nextProtein} of ${proteinTargetGrams} g today.`);
      try {
        localStorage.setItem(getTodayProteinKey(), String(nextProtein));
        if (nextProtein >= proteinTargetGrams) {
          const rawHabit = JSON.parse(localStorage.getItem(getHabitKey()) || '{}');
          localStorage.setItem(getHabitKey(), JSON.stringify({ water: Number(rawHabit.water) || 0, proteinDone: true }));
          window.dispatchEvent(new Event(HABITS_CHANGED_EVENT));
          toast.success(`You reached today’s ${proteinTargetGrams} g of protein.`);
        }
      } catch {
        /* storage full or blocked: the total still shows for this visit */
      }
      setMealText('');
      setPhotoFile(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not read that meal');
    } finally {
      setLoading(false);
    }
  };

  const pct = Math.min(100, Math.round((loggedProtein / Math.max(1, proteinTargetGrams)) * 100));

  return (
    <section aria-labelledby="meals-h" className="m-card space-y-4">
      <div className="m-head">
        <h2 id="meals-h">Meals today</h2>
        <p className="tabular-nums text-[13px] text-slate-500">{loggedProtein} of {proteinTargetGrams} g protein today</p>
      </div>

      <div aria-hidden="true" className="m-bar"><i style={{ width: `${pct}%` }} /></div>

      <p className="sr-only" role="status" aria-live="polite">{announce}</p>

      <form onSubmit={scanMeal} noValidate className="space-y-3">
        <div>
          <label htmlFor="meal-text" className="mb-1.5 block text-[13.5px] font-semibold text-slate-800">What did you eat?</label>
          <input id="meal-text" ref={mealInputRef} type="text" value={mealText} onChange={(e) => { setMealText(e.target.value); if (error) setError(''); }} maxLength={LIMITS.mealText} readOnly={loading}
            enterKeyHint="send" aria-invalid={error && !photoFile ? true : undefined}
            aria-describedby={error ? 'meal-text-error meal-text-hint' : 'meal-text-hint'} className="input-field min-h-12 text-[16px]" />
          <p id="meal-text-hint" className="mt-1 text-[12.5px] text-slate-500">For example: 3 roti and paneer, or 2 besan chilla with dahi.</p>
          {error && <p id="meal-text-error" role="alert" className="mt-1 text-[13px] text-oxblood">{error}</p>}
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => { if (!loading) photoInputRef.current?.click(); }} className="btn-outline press min-h-11 min-w-0 flex-1 px-3">
            <Camera size={16} aria-hidden="true" className="shrink-0" /> <span className="truncate">{photoFile ? photoFile.name : 'Add a photo'}</span>
          </button>
          {photoFile && (
            <button type="button" onClick={() => setPhotoFile(null)} aria-label="Remove the meal photo"
              className="m-icon-btn press">
              <X size={16} aria-hidden="true" />
            </button>
          )}
          <button type="submit" aria-disabled={loading} className="btn-primary press min-h-11 shrink-0 px-5 aria-disabled:opacity-70">
            {loading && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
            {loading ? 'Reading…' : 'Log meal'}
          </button>
          <input ref={photoInputRef} type="file" accept={PHOTO_ACCEPT} className="hidden" tabIndex={-1} aria-hidden="true"
            onChange={(e) => {
              const file = e.target.files?.[0] || null;
              e.target.value = '';
              const problem = photoError(file);
              setError(problem);
              if (!problem) setPhotoFile(file);
            }} />
        </div>
      </form>

      {result && (
        <section aria-labelledby="meal-result-h" className="m-quiet enter space-y-3">
          <div>
            <h3 id="meal-result-h" className="text-[15px] font-semibold text-slate-900">{result.mealName}</h3>
            {result.verdict && <p className="text-[13.5px] text-slate-600">{result.verdict}</p>}
          </div>
          <dl className="grid grid-cols-4 gap-2">
            {([
              ['Calories', result.calories, ''],
              ['Protein', result.proteinGrams, 'g'],
              ['Carbs', result.carbsGrams, 'g'],
              ['Fat', result.fatGrams, 'g'],
            ] as const).map(([k, v, unit]) => (
              <div key={k}>
                <dt className="text-[12.5px] text-slate-500">{k}</dt>
                <dd className="font-numeral text-[17px] text-slate-900">{v}{unit && <span className="text-[12px] text-slate-500">{unit}</span>}</dd>
              </div>
            ))}
          </dl>
          {result.proteinTip && <p className="text-[13.5px] text-slate-700">{result.proteinTip}</p>}
          {result.suggestedSupplement && (
            <p className="text-[13.5px] text-slate-700">At the front desk: <span className="text-slate-900">{result.suggestedSupplement}</span></p>
          )}
          <p className="text-[12px] text-slate-500">Rough numbers to guide you, not exact.</p>
        </section>
      )}
    </section>
  );
};

export default MemberMealScannerCard;
