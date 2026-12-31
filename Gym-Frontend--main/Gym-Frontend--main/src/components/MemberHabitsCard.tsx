import React, { useEffect, useId, useState } from 'react';
import { GlassWater, Plus, Minus } from 'lucide-react';
import { TweenNumber } from './member/parts';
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
    <section aria-labelledby="habits-h" className="m-card">
      <div className="m-head">
        <h2 id="habits-h">Today</h2>
        <p className="m-sub">Starts fresh each morning</p>
      </div>

      <div className="mt-3 flex items-center gap-3">
        <span className="m-ico is-brand"><GlassWater size={18} aria-hidden="true" /></span>
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-medium text-slate-900">Water</p>
          <p className="text-[12.5px] tabular-nums text-slate-500"><TweenNumber value={habits.water} /> of {waterTarget} glasses</p>
        </div>
        <div className="flex gap-1.5">
          <button type="button" onClick={() => setHabits((h) => ({ ...h, water: Math.max(0, h.water - 1) }))} aria-label="One glass less" className="m-icon-btn press">
            <Minus size={16} aria-hidden="true" />
          </button>
          <button type="button" onClick={() => setHabits((h) => ({ ...h, water: Math.min(16, h.water + 1) }))} aria-label="One more glass" className="m-icon-btn is-outline press">
            <Plus size={16} aria-hidden="true" />
          </button>
        </div>
      </div>
      <div className="m-bar mt-3" role="img" aria-label={`${pct}% of today's water`}>
        <i style={{ width: `${pct}%` }} />
      </div>

      <label htmlFor={proteinId} className="mt-3 flex min-h-12 cursor-pointer items-center gap-3 border-t border-[rgb(var(--surface-200))] pt-3">
        <input id={proteinId} type="checkbox" checked={habits.proteinDone} onChange={() => setHabits((h) => ({ ...h, proteinDone: !h.proteinDone }))}
          className="h-5 w-5 shrink-0 accent-[rgb(var(--brand-500))]" />
        <span className={`text-[14px] ${habits.proteinDone ? 'text-slate-500 line-through decoration-slate-400' : 'text-slate-800'}`}>
          Hit my protein goal{proteinGrams ? <span className="ml-1 tabular-nums text-[13px] text-slate-500">{proteinGrams} g</span> : null}
        </span>
      </label>
    </section>
  );
};

export default MemberHabitsCard;
