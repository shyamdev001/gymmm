import React, { useEffect, useRef, useState } from 'react';

/** True when the person asked their phone for less motion (always true where it can't be read) */
export const prefersReducedMotion = () => {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return true; }
};

/**
 * A number that, when it changes, counts to its new value over a short moment instead of
 * jumping (first paint shows the real value; off under reduced motion).
 */
export function useTween(value: number, ms = 450): number {
  const [shown, setShown] = useState(value);
  const fromRef = useRef(value);
  useEffect(() => {
    const from = fromRef.current;
    fromRef.current = value;
    if (from === value) return;
    if (prefersReducedMotion() || typeof requestAnimationFrame !== 'function') { setShown(value); return; }
    let raf = 0;
    const start = performance.now();
    const step = (t: number) => {
      const p = Math.min(1, (t - start) / ms);
      const eased = 1 - Math.pow(1 - p, 3);
      setShown(Math.round(from + (value - from) * eased));
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, ms]);
  return shown;
}

export const TweenNumber: React.FC<{ value: number; className?: string }> = ({ value, className = '' }) => {
  const shown = useTween(value);
  return <span className={`m-num ${className}`}>{shown}</span>;
};

/** An image that fades in once loaded instead of popping (img.img-fade in studio.css) */
export const FadeImg: React.FC<React.ImgHTMLAttributes<HTMLImageElement>> = ({ className = '', onLoad, ...rest }) => {
  const [loaded, setLoaded] = useState(false);
  return (
    <img
      {...rest}
      ref={(el) => { if (el?.complete && el.naturalWidth > 0 && !loaded) setLoaded(true); }}
      onLoad={(e) => { setLoaded(true); onLoad?.(e); }}
      className={`img-fade ${loaded ? 'is-loaded' : ''} ${className}`}
    />
  );
};

type Tone = 'warn' | 'bad' | 'ok' | 'info' | 'mute';

/** A state card: icon, a bold line, a line of help, then the next action */
export const Note: React.FC<{
  tone: Tone;
  icon: React.ReactNode;
  title: React.ReactNode;
  children?: React.ReactNode;
  action?: React.ReactNode;
  role?: 'alert' | 'status';
  className?: string;
}> = ({ tone, icon, title, children, action, role, className = '' }) => (
  <div role={role} className={`m-note m-note-${tone} ${className}`}>
    {icon}
    <div className="min-w-0 flex-1">
      <div className="m-note-title">{title}</div>
      {children && <div className="m-note-text">{children}</div>}
      {action && <div className="mt-3 flex flex-wrap gap-2">{action}</div>}
    </div>
  </div>
);

/** Initials for an avatar ("Ravi Kumar" -> "RK") */
export const initials = (name: string) =>
  name.trim().split(/\s+/).slice(0, 2).map((w) => w.charAt(0).toUpperCase()).join('') || '?';

/** A real photo, never the server's grey placeholder */
export const realPhoto = (photo?: string | null) => (photo && !photo.includes('default-avatar') ? photo : null);

export const Avatar: React.FC<{ name: string; photo?: string | null; size?: number; className?: string }> = ({ name, photo, size = 40, className = '' }) => {
  const src = realPhoto(photo);
  return (
    <span aria-hidden="true" className={`avatar ${className}`} style={{ width: size, height: size, fontSize: Math.round(size * 0.36), background: 'rgb(var(--brand-500) / .12)', color: 'rgb(var(--brand-700))' }}>
      {src ? <FadeImg src={src} alt="" /> : initials(name)}
    </span>
  );
};

/** "Good morning" in India time (the gym's clock) */
export const greeting = (now = new Date()) => {
  const h = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hour12: false, timeZone: 'Asia/Kolkata' }).format(now));
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
};

interface PinBoxesProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'className'> {
  value: string;
  onValue: (v: string) => void;
  length?: number;
  invalid?: boolean;
}

/**
 * Six PIN boxes. One real password input lies over them, so typing, paste, password managers,
 * labels and errors all work as with a plain field; the boxes only draw what it holds.
 */
export const PinBoxes = React.forwardRef<HTMLInputElement, PinBoxesProps>(({ value, onValue, length = 6, invalid, ...input }, ref) => (
  <div className={`m-pin ${invalid ? 'is-invalid' : ''}`}>
    {Array.from({ length }, (_, i) => (
      <span key={i} aria-hidden="true" className={`m-pin-box ${i === Math.min(value.length, length - 1) ? 'is-next' : ''} ${i >= value.length ? 'is-empty' : ''}`}>
        {i < value.length && (input.type === 'text' ? <b className="text-[22px] font-semibold tabular-nums">{value[i]}</b> : <i />)}
      </span>
    ))}
    <input
      ref={ref}
      type="password"
      inputMode="numeric"
      pattern="[0-9]*"
      maxLength={length}
      value={value}
      onChange={(e) => onValue(e.target.value.replace(/\D/g, '').slice(0, length))}
      aria-invalid={invalid ? true : undefined}
      className="m-pin-input"
      {...input}
    />
  </div>
));
PinBoxes.displayName = 'PinBoxes';

/** The member-app primary/secondary buttons (44px+, press feedback, spinner keeps the width) */
export const Spinner = () => <span aria-hidden="true" className="btn-spinner" />;
