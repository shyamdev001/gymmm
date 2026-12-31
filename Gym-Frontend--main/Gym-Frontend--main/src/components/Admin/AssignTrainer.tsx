import React, { useEffect, useState } from 'react';
import { toast } from 'react-hot-toast';
import { listTrainers, assignTrainer } from '../../utils/apiClient';

/** Member profile: pick which trainer this member belongs to (owner / receptionist). */
const AssignTrainer: React.FC<{ userId: string; current?: string | null; onChanged?: () => void }> = ({ userId, current, onChanged }) => {
  const [trainers, setTrainers] = useState<{ id: string; name: string }[] | null>(null);
  const [value, setValue] = useState(current || '');
  const [saving, setSaving] = useState(false);

  useEffect(() => { setValue(current || ''); }, [current]);
  useEffect(() => {
    listTrainers().then((r) => setTrainers(r.data)).catch(() => setTrainers([]));
  }, []);

  if (!trainers || trainers.length === 0) return null; // no trainer accounts yet: nothing to show

  const change = async (v: string) => {
    const prev = value;
    setValue(v); setSaving(true);
    try {
      await assignTrainer(userId, v || null);
      toast.success(v ? 'Trainer assigned' : 'Trainer removed');
      onChanged?.();
    } catch (e) {
      setValue(prev);
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section aria-labelledby="trainerH" className="flex flex-wrap items-center justify-between gap-3 border-y border-slate-300 py-3">
      <label id="trainerH" htmlFor={`trainer-${userId}`} className="text-[15px] font-semibold text-slate-900">Personal trainer</label>
      <select id={`trainer-${userId}`} value={value} disabled={saving} onChange={(e) => change(e.target.value)}
        className="h-10 min-w-[12rem] rounded-[10px] border border-slate-300 bg-transparent px-3 text-[14px] text-slate-900 focus:border-brand-600 focus:outline-none disabled:opacity-50">
        <option value="">None</option>
        {trainers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      </select>
    </section>
  );
};

export default AssignTrainer;
