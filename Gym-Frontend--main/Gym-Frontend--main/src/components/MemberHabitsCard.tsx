import React, { useEffect, useId, useState } from 'react';
import { Plus, Minus } from 'lucide-react';
import { toISTDateString } from '../utils/helpers';

const storageKey = () => `member_habits_${toISTDateString(new Date())}`;

interface HabitState {
  water: number;
  proteinDone: boolean;
}

/** Fired on window when another card changes today's habits in storage */
export const HABITS_CHANGED_EVENT = 'member-habits-changed';

const readHabits = (): HabitState => {
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey()) || 'null');
    if (raw && typeof raw.water === 'number') {
      return { water: Math.max(0, Math.min(16, raw.water)), proteinDone: Boolean(raw.proteinDone) };
    }
  } catch { /* ignore */ }
  return { water: 0, proteinDone: false };
};

interface MemberHabitsCardProps {
  waterTarget?: number;
  proteinGrams?: number;
}

const MemberHabitsCard: React.FC<MemberHabitsCardProps> = ({ waterTarget = 8, proteinGrams }) => {
  const [habits, setHabits] = useState<HabitState>(readHabits);

  useEffect(() => {
    const sync = () => setHabits(readHabits());
    window.addEventListener(HABITS_CHANGED_EVENT, sync);
    return () => window.removeEventListener(HABITS_CHANGED_EVENT, sync);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey(), JSON.stringify(habits));
    } catch { /* ignore */ }
  }, [habits]);

  const pct = Math.min(100, Math.round((habits.water / Math.max(1, waterTarget)) * 100));
  const proteinId = useId();

  return (
    <section aria-labelledby="habits-h">
      <div className="flex items-baseline justify-between gap-3 border-b border-foil/50 pb-2">
        <h2 id="habits-h" className="text-[16px] font-semibold text-slate-900">Today</h2>
        <p className="text-[12.5px] text-slate-500">Starts fresh each morning</p>
      </div>

      <div className="border-b border-slate-200 py-3">
        <div className="flex items-center justify-between gap-3">
          <p className="text-[14px] text-slate-800">
            Water <span className="ml-1 text-[13px] tabular-nums text-slate-500">{habits.water} of {waterTarget} glasses</span>
          </p>
          <div className="flex">
            <button type="button" onClick={() => setHabits((h) => ({ ...h, water: Math.max(0, h.water - 1) }))} aria-label="One glass less"
              className="inline-flex h-11 w-11 items-center justify-center rounded-[3px] text-slate-600 hover:bg-slate-100 hover:text-slate-900">
              <Minus size={16} aria-hidden="true" />
            </button>
            <button type="button" onClick={() => setHabits((h) => ({ ...h, water: Math.min(16, h.water + 1) }))} aria-label="One more glass"
              className="inline-flex h-11 w-11 items-center justify-center rounded-[3px] border border-slate-300 text-slate-900 hover:border-slate-400">
              <Plus size={16} aria-hidden="true" />
            </button>
          </div>
        </div>
        {/* goal bar: a sky field fills a silver track up to today's count */}
        <div className="relative mt-2 h-2 bg-[rgb(var(--paper-lo))]" role="img" aria-label={`${pct}% of today's water`}>
          <div className="h-full bg-brand-500 transition-[width] duration-300 motion-reduce:transition-none" style={{ width: `${pct}%` }} />
        </div>
      </div>

      <label htmlFor={proteinId} className="flex min-h-12 cursor-pointer items-center gap-3 py-2">
        <input id={proteinId} type="checkbox" checked={habits.proteinDone} onChange={() => setHabits((h) => ({ ...h, proteinDone: !h.proteinDone }))}
          className="h-[18px] w-[18px] shrink-0 accent-[rgb(var(--brand-500))]" />
        <span className={`text-[14px] ${habits.proteinDone ? 'text-slate-500 line-through decoration-slate-400' : 'text-slate-800'}`}>
          Hit my protein goal{proteinGrams ? <span className="ml-1 font-mono text-[13px] text-slate-500">{proteinGrams} g</span> : null}
        </span>
      </label>
    </section>
  );
};

export default MemberHabitsCard;
