import React, { useId, useState } from 'react';
import { Loader2, MapPin } from 'lucide-react';
import { FEATURES, readFeatures, type FeatureKey } from '../../config/features';
import { uiConfirm } from '../../store/useDialogStore';

export interface Geofence {
  enabled?: boolean;
  latitude?: number | null;
  longitude?: number | null;
  radiusMeters?: number;
}

type SaveData =
  | { features: Partial<Record<FeatureKey, boolean>> }
  | { geofence: Partial<Geofence> };

interface Props {
  features?: Partial<Record<string, unknown>>;
  geofence?: Geofence;
  onSave: (data: SaveData) => unknown;
  isSaving: boolean;
}

const GROUPS = ['Check-in', 'Members', 'Extras'] as const;
const DISTANCES = [50, 100, 200, 500];
const DEFAULT_DISTANCE = 100;
/** A fix rougher than this would put the gym's pin in the wrong place */
const MAX_SAVE_ACCURACY_M = 100;

/** Engraved on/off switch: square track, knob at the start (off) or end (on) */
const Switch: React.FC<{
  on: boolean; labelledBy: string; describedBy?: string; disabled: boolean; onFlip: () => void;
}> = ({ on, labelledBy, describedBy, disabled, onFlip }) => (
  <button
    type="button"
    role="switch"
    aria-checked={on}
    aria-labelledby={labelledBy}
    aria-describedby={describedBy}
    aria-disabled={disabled}
    onClick={() => { if (!disabled) onFlip(); }}
    className="group flex min-h-11 shrink-0 items-center gap-2.5 aria-disabled:cursor-wait aria-disabled:opacity-60"
  >
    <span className="w-6 text-right text-[12.5px] text-slate-500" aria-hidden="true">{on ? 'On' : 'Off'}</span>
    <span
      aria-hidden="true"
      className={`flex h-6 w-11 shrink-0 items-center rounded-[3px] border p-[3px] transition-colors duration-150 ${on ? 'justify-end border-brand-press bg-brand-500' : 'justify-start border-slate-300 bg-surface-100'}`}
    >
      <span className={`block h-4 w-4 rounded-[2px] ${on ? 'bg-brand-contrast' : 'bg-slate-400'}`} />
    </span>
  </button>
);

const hereNow = (): Promise<{ latitude: number; longitude: number; accuracy: number }> =>
  new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('This device can’t share its location. Try from your phone.'));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy: p.coords.accuracy }),
      (e) => reject(new Error(e.code === e.PERMISSION_DENIED
        ? 'Allow location for this site, then try again.'
        : 'Couldn’t find where you are. Try again near a window.')),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  });

/** Under fingerprint check-in: the gym's spot, and how far from it a member may be */
const GymLocation: React.FC<{ geofence?: Geofence; onSave: Props['onSave']; isSaving: boolean }> = ({ geofence, onSave, isSaving }) => {
  const uid = useId();
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState('');
  const hasSpot = geofence?.latitude != null && geofence?.longitude != null;
  const enabled = Boolean(geofence?.enabled && hasSpot);
  const distance = geofence?.radiusMeters || DEFAULT_DISTANCE;
  const busy = isSaving || locating;

  const saveSpot = async () => {
    if (busy) return;
    if (hasSpot) {
      const ok = await uiConfirm({
        title: 'Move the gym’s spot here?',
        message: 'Fingerprint check-in will only work near where you are standing now. Only do this inside the gym.',
        confirmLabel: 'Move it here',
        tone: 'brand',
        icon: 'question',
      });
      if (!ok) return;
    }
    setError('');
    setLocating(true);
    try {
      const p = await hereNow();
      if (p.accuracy > MAX_SAVE_ACCURACY_M) {
        throw new Error(`That location is rough (within ${Math.round(p.accuracy)} m). Stand inside the gym near a window, or use your phone, and try again.`);
      }
      onSave({ geofence: { enabled: hasSpot ? enabled : true, latitude: Number(p.latitude.toFixed(6)), longitude: Number(p.longitude.toFixed(6)), radiusMeters: distance } });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t save the spot. Please try again.');
    } finally {
      setLocating(false);
    }
  };

  return (
    <div className="mt-3 border-l-2 border-foil/50 pl-4">
      <div className="flex min-h-[60px] items-center justify-between gap-4 py-1">
        <div className="min-w-0">
          <p id={`${uid}-only`} className="text-[14.5px] text-slate-900">Fingerprint check-in only at the gym</p>
          <p id={`${uid}-only-hint`} className="text-[13px] text-slate-500">
            {hasSpot
              ? 'The member’s phone shares where it is when they check in. It stops casual check-ins from home, not someone set on faking it.'
              : 'Stand inside the gym and save its spot. Then fingerprint check-in only works from there.'}
          </p>
        </div>
        {hasSpot && (
          <Switch on={enabled} labelledBy={`${uid}-only`} describedBy={`${uid}-only-hint`} disabled={busy}
            onFlip={() => onSave({ geofence: { enabled: !enabled } })} />
        )}
      </div>

      {hasSpot && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pb-2">
          <label htmlFor={`${uid}-dist`} className="text-[13.5px] text-slate-700">How far from the spot</label>
          <select
            id={`${uid}-dist`}
            value={distance}
            disabled={busy}
            onChange={(e) => onSave({ geofence: { radiusMeters: Number(e.target.value) } })}
            className="min-h-11 rounded-[3px] border border-slate-300 bg-white px-3 text-[14px] text-slate-900"
          >
            {(DISTANCES.includes(distance) ? DISTANCES : [...DISTANCES, distance].sort((a, b) => a - b)).map((d) => (
              <option key={d} value={d}>{d} m</option>
            ))}
          </select>
          <span className="font-mono text-[12.5px] text-slate-500">
            Spot {geofence?.latitude?.toFixed(5)}, {geofence?.longitude?.toFixed(5)}
          </span>
        </div>
      )}

      <button type="button" onClick={saveSpot} aria-disabled={busy}
        className="btn-outline mb-2 inline-flex min-h-11 items-center gap-2 px-4 aria-disabled:opacity-60">
        {locating ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <MapPin size={16} strokeWidth={1.6} aria-hidden="true" />}
        {hasSpot ? 'Save this spot again' : 'Save this spot as the gym'}
      </button>
      <p role="status" className="text-[13px] text-slate-500">{locating ? 'Finding where you are…' : ''}</p>
      {error && <p role="alert" className="mb-2 border-l-2 border-oxblood pl-3 text-[13.5px] text-slate-800">{error}</p>}
    </div>
  );
};

/** Settings › Features: turn off what this gym doesn't offer. Each flip saves on its own. */
const FeaturesSection: React.FC<Props> = ({ features, geofence, onSave, isSaving }) => {
  const uid = useId();
  const on = readFeatures({ features });

  return (
    <section className="panel-card" aria-labelledby={`${uid}-h`}>
      <div className="border-b border-foil/50 px-5 pb-3 pt-5 sm:px-8">
        <h2 id={`${uid}-h`} tabIndex={-1} className="text-[19px] font-semibold text-slate-900 outline-none">Features</h2>
        <p className="mt-0.5 max-w-[70ch] text-[13.5px] text-slate-500">
          Turn off what your gym doesn’t offer. It disappears from your website, the member app and the desk. Nothing already recorded is deleted, and turning it back on brings it all back.
        </p>
      </div>

      <div className="px-5 pb-5 sm:px-8">
        {GROUPS.map((group) => (
          <div key={group} role="group" aria-labelledby={`${uid}-${group}`} className="pt-5">
            <h3 id={`${uid}-${group}`} className="text-[14px] font-semibold text-slate-700">{group}</h3>
            <ul className="mt-1 divide-y divide-slate-200 border-y border-slate-200">
              {FEATURES.filter((f) => f.group === group).map((f) => (
                <li key={f.key} className="py-2.5">
                  <div className="flex min-h-[40px] items-center justify-between gap-4">
                    <div className="min-w-0">
                      <p id={`${uid}-${f.key}`} className="text-[14.5px] text-slate-900">{f.label}</p>
                      <p id={`${uid}-${f.key}-hint`} className="text-[13px] text-slate-500">{f.hint}</p>
                    </div>
                    <Switch on={on[f.key]} labelledBy={`${uid}-${f.key}`} describedBy={`${uid}-${f.key}-hint`} disabled={isSaving}
                      onFlip={() => onSave({ features: { [f.key]: !on[f.key] } })} />
                  </div>
                  {f.key === 'checkinFingerprint' && on.checkinFingerprint && (
                    <GymLocation geofence={geofence} onSave={onSave} isSaving={isSaving} />
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
};

export default FeaturesSection;
