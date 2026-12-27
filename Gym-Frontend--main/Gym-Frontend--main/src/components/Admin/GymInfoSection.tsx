import { useUnsavedChanges } from '../../store/leaveGuard';
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { Settings as SettingsType, uploadMedia } from '../../utils/apiClient';
import { formatDateDMY } from '../../utils/helpers';
import {
  AppTheme,
  DEFAULT_THEME,
  SURFACE_DARK_HEX,
  SurfacePreset,
  THEME_PRESETS,
  applyThemeToDom,
  INK_PAPER_HEX,
  contrastRatio,
  extractColorsFromLogo,
  getColourNotes,
  generateBrandRamp,
  generateInkBrandRamp,
  normalizeHex,
  sanitizeTheme,
  setThemePreview,
} from '../../utils/theme';

type GymInfo = SettingsType['gymInfo'];
type PaySettings = NonNullable<SettingsType['paymentSettings']>;

interface GymInfoSectionProps {
  gymInfo: GymInfo;
  onSave: (data: GymInfo) => void;
  paymentSettings?: SettingsType['paymentSettings'];
  onSavePayment?: (data: PaySettings) => void;
  isSaving: boolean;
}

const UPI_RE = /^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z][a-zA-Z0-9]{1,64}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ABOUT_MAX = 1500;

const INPUT = 'input-field h-10 w-full min-w-0 px-3 text-base sm:text-[14px] aria-[invalid=true]:border-oxblood';
const LABEL = 'mb-1 block text-[13px] text-slate-600';
const HINT = 'mt-1 text-[12.5px] text-slate-500';
const LINK = 'font-semibold text-foil underline decoration-1 underline-offset-4 hover:text-slate-900 disabled:opacity-40';
const CHOICE = 'relative flex min-h-11 items-center gap-3 rounded-[3px] border px-3 py-2 text-left text-[13.5px] transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-foil';
const choiceTone = (on: boolean) => (on ? 'border-foil bg-slate-200 text-slate-900' : 'border-slate-300 text-slate-600 hover:bg-slate-200');

const SURFACE_OPTIONS: Array<{ id: SurfacePreset; label: string; darkHex: string }> = [
  { id: 'slate', label: 'Cool slate', darkHex: '#020617' },
  { id: 'zinc', label: 'Neutral graphite', darkHex: '#09090b' },
  { id: 'stone', label: 'Warm stone', darkHex: '#0c0a09' },
];
const POSTERS = [
  { href: '/qr-member.html', label: 'Member app poster', size: 'A4' },
  { href: '/qr-attendance.html', label: 'Check-in card for the desk', size: '' },
  { href: '/qr-website.html', label: 'Website and join poster', size: 'A4' },
  { href: '/qr-member-card.html', label: 'Member wall cards', size: 'A4 / A5' },
  { href: '/qr-poster.html', label: 'Two-code poster: app and check-in', size: '' },
];

type FieldKey = 'name' | 'email' | 'footerEmail' | 'website' | 'instagram' | 'facebook' | 'youtube' | 'whatsapp' | 'upiVpa';

/** Comparable snapshot: what Save would send, with the theme cleaned the same way. */
// The feature switches and the gym's check-in spot live on Settings › Features and save on their
// own: leave them out here, or a flip would reset unsaved gym details, and saving details could undo it.
const withoutSwitches = (g: GymInfo): GymInfo => {
  const { features: _switches, geofence: _spot, ...rest } = g;
  void _switches; void _spot;
  return rest as GymInfo;
};
const snapshot = (g: GymInfo) => JSON.stringify({ ...withoutSwitches(g), theme: sanitizeTheme(g.theme) });

/** "instagram.com/x" → "https://instagram.com/x"; leaves empty and full URLs alone. */
const withScheme = (v: string) => {
  const t = v.trim();
  return !t || /^https?:\/\//i.test(t) ? t : `https://${t}`;
};
const isUrl = (v: string) => {
  try {
    const u = new URL(v);
    return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname.includes('.') && !u.username;
  } catch { return false; }
};

/** Every string trimmed, nested objects included. */
const trimDeep = <T,>(v: T): T => {
  if (typeof v === 'string') return v.trim() as T;
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, trimDeep(x)])) as T;
  }
  return v;
};

/** A settings group: title and what it's for on the left, fields on the right. */
const Group = ({ title, note, children, id }: { title: string; note?: React.ReactNode; children: React.ReactNode; id: string }) => (
  <section aria-labelledby={id} className="grid grid-cols-1 gap-x-10 gap-y-4 border-t border-slate-300 py-8 first:border-t-0 first:pt-2 lg:grid-cols-[15rem_minmax(0,1fr)]">
    <div>
      <h3 id={id} className="text-[16px] font-semibold text-slate-900">{title}</h3>
      {note && <p className="mt-1 max-w-[34ch] text-[13px] leading-relaxed text-slate-500">{note}</p>}
    </div>
    <div className="min-w-0 space-y-4">{children}</div>
  </section>
);

const GymInfoSection: React.FC<GymInfoSectionProps> = ({ gymInfo, onSave, paymentSettings, onSavePayment, isSaving }) => {
  const uid = useId();
  const id = (k: string) => `${uid}-${k}`;

  const [info, setInfo] = useState<GymInfo>(gymInfo);
  const [errors, setErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [extractingLogo, setExtractingLogo] = useState(false);
  const [logoSwatches, setLogoSwatches] = useState<string[]>([]);
  const [hexDraft, setHexDraft] = useState<string | null>(null); // null: show the current colour
  const [savingWhat, setSavingWhat] = useState<'info' | 'pay' | null>(null);
  const upiSaveRef = useRef<HTMLButtonElement>(null);
  const upiBackRef = useRef<HTMLButtonElement>(null);
  const savedThemeRef = useRef<AppTheme>(sanitizeTheme(gymInfo.theme));

  const payFrom = (p?: SettingsType['paymentSettings']) => ({ upiVpa: p?.upiVpa || '', upiPayeeName: p?.upiPayeeName || '' });
  const [pay, setPay] = useState(() => payFrom(paymentSettings));
  const [confirmUpi, setConfirmUpi] = useState(false);

  // Take in fresh server data only when it really changed. Saving UPI refetches every setting;
  // re-seeding from that used to wipe gym-detail edits nobody had saved yet (and the reverse).
  const syncedInfoRef = useRef(snapshot(gymInfo));
  useEffect(() => {
    const next = snapshot(gymInfo);
    if (next === syncedInfoRef.current) return;
    syncedInfoRef.current = next;
    const clean = sanitizeTheme(gymInfo.theme);
    savedThemeRef.current = clean;
    setInfo(gymInfo);
    setHexDraft(null);
    setErrors({});
  }, [gymInfo]);
  const syncedPayRef = useRef(JSON.stringify(payFrom(paymentSettings)));
  useEffect(() => {
    const next = JSON.stringify(payFrom(paymentSettings));
    if (next === syncedPayRef.current) return;
    syncedPayRef.current = next;
    setPay(payFrom(paymentSettings));
    setConfirmUpi(false);
  }, [paymentSettings]);
  useEffect(() => { if (!isSaving) setSavingWhat(null); }, [isSaving]);

  const activeTheme = useMemo(() => sanitizeTheme(info.theme), [info.theme]);
  const savedTheme = useMemo(() => sanitizeTheme(gymInfo.theme), [gymInfo.theme]);
  const isDirty = snapshot(info) !== snapshot(gymInfo);
  const themeDirty = JSON.stringify(activeTheme) !== JSON.stringify(savedTheme);
  const payDirty = JSON.stringify({ upiVpa: pay.upiVpa.trim(), upiPayeeName: pay.upiPayeeName.trim() }) !== JSON.stringify(payFrom(paymentSettings));

  // Preview the draft colours across the app while editing; put the saved ones back on the way out
  useEffect(() => {
    setThemePreview(themeDirty ? activeTheme : null);
    applyThemeToDom(activeTheme, false);
  }, [activeTheme, themeDirty]);
  useEffect(() => () => { setThemePreview(null); applyThemeToDom(savedThemeRef.current, false); }, []);

  // Leaving the page with unsaved details asks first
  useUnsavedChanges(isDirty || payDirty, 'Gym details');

  const clearError = (k: FieldKey) => setErrors((p) => (p[k] ? { ...p, [k]: undefined } : p));
  const setField = <K extends keyof GymInfo>(key: K, value: GymInfo[K], errKey?: FieldKey) => {
    setInfo((prev) => ({ ...prev, [key]: value }));
    if (errKey) clearError(errKey);
  };
  const setSocial = (field: 'instagram' | 'facebook' | 'youtube' | 'whatsapp', value: string) => {
    setInfo((prev) => ({ ...prev, socialLinks: { ...(prev.socialLinks || {}), [field]: value } }));
    clearError(field);
  };
  const setFooter = (patch: Partial<GymInfo['footer']>) =>
    setInfo((prev) => ({ ...prev, footer: { ...prev.footer, ...patch } }));
  const setHours = (field: keyof GymInfo['footer']['openingHours'], value: string) =>
    setInfo((prev) => ({ ...prev, footer: { ...prev.footer, openingHours: { ...prev.footer?.openingHours, [field]: value } } }));

  const updateTheme = (patch: Partial<AppTheme>) => {
    setInfo((prev) => ({ ...prev, theme: sanitizeTheme({ ...(prev.theme || DEFAULT_THEME), ...patch }) }));
    setHexDraft(null);
  };

  const handleExtractLogoColors = async () => {
    if (!info.logoUrl) return;
    try {
      setExtractingLogo(true);
      const colors = await extractColorsFromLogo(info.logoUrl);
      setLogoSwatches(colors);
      if (!colors.length) toast.error('The logo is mostly black, white or grey. Pick a colour below instead.');
      else updateTheme({ primaryHex: colors[0], source: 'logo' });
    } catch {
      toast.error('Couldn’t read colours from this logo. Pick one below instead.');
    } finally {
      setExtractingLogo(false);
    }
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) { toast.error('Choose an image file (PNG or JPG).'); return; }
    if (file.size > 2 * 1024 * 1024) { toast.error('The logo must be under 2 MB.'); return; }
    const localPreviewUrl = URL.createObjectURL(file);
    try {
      setUploadingLogo(true);
      const [item, swatches] = await Promise.all([
        uploadMedia(file, 'gym-logo'),
        extractColorsFromLogo(localPreviewUrl).catch(() => [] as string[]),
      ]);
      setInfo((prev) => ({ ...prev, logoUrl: item.url }));
      setLogoSwatches(swatches);
    } catch (err) {
      toast.error((err as Error)?.message || 'The logo didn’t upload. Try again.');
    } finally {
      URL.revokeObjectURL(localPreviewUrl);
      setUploadingLogo(false);
    }
  };

  const handleSave = () => {
    if (isSaving || uploadingLogo) return;
    // Bare addresses ("instagram.com/x") get https:// so the links work
    const social = info.socialLinks || {};
    const next: GymInfo = trimDeep({
      ...withoutSwitches(info),
      website: withScheme(info.website || ''),
      socialLinks: {
        ...social,
        instagram: withScheme(social.instagram || ''),
        facebook: withScheme(social.facebook || ''),
        youtube: withScheme(social.youtube || ''),
        whatsapp: (social.whatsapp || '').trim(),
      },
      theme: sanitizeTheme(info.theme),
    });
    const errs: Partial<Record<FieldKey, string>> = {};
    if (!next.name?.trim()) errs.name = 'The gym needs a name.';
    if (next.email?.trim() && !EMAIL_RE.test(next.email.trim())) errs.email = 'This doesn’t look like an email address.';
    if (next.footer?.contactEmail?.trim() && !EMAIL_RE.test(next.footer.contactEmail.trim())) errs.footerEmail = 'This doesn’t look like an email address.';
    if (next.website && !isUrl(next.website)) errs.website = 'This doesn’t look like a web address.';
    (['instagram', 'facebook', 'youtube'] as const).forEach((k) => {
      const v = next.socialLinks?.[k];
      if (v && !isUrl(v)) errs[k] = 'This doesn’t look like a link.';
    });
    const wa = (next.socialLinks?.whatsapp || '').replace(/\D/g, '');
    if (next.socialLinks?.whatsapp && wa.length !== 10 && !(wa.length === 12 && wa.startsWith('91'))) errs.whatsapp = 'Use the 10-digit WhatsApp number.';
    setErrors(errs);
    setInfo(next);
    const firstBad = (['name', 'email', 'website', 'footerEmail', 'instagram', 'facebook', 'youtube', 'whatsapp'] as FieldKey[]).find((k) => errs[k]);
    if (firstBad) {
      document.getElementById(id(firstBad))?.focus();
      return;
    }
    setSavingWhat('info');
    onSave(next);
  };

  const handleSavePayment = () => {
    const upiVpa = pay.upiVpa.trim();
    if (upiVpa && !UPI_RE.test(upiVpa)) {
      setErrors((p) => ({ ...p, upiVpa: 'A UPI ID looks like name@bank.' }));
      document.getElementById(id('upiVpa'))?.focus();
      return;
    }
    // Money will go to this ID: show it back once before saving
    if (!confirmUpi) {
      setConfirmUpi(true);
      requestAnimationFrame(() => upiBackRef.current?.focus()); // the safe choice has focus
      return;
    }
    setConfirmUpi(false);
    setSavingWhat('pay');
    onSavePayment?.({ upiVpa, upiPayeeName: pay.upiPayeeName.trim() });
    requestAnimationFrame(() => upiSaveRef.current?.focus());
  };

  const fieldProps = (k: FieldKey) => ({
    id: id(k),
    'aria-invalid': errors[k] ? true : undefined,
    'aria-describedby': errors[k] ? id(`${k}-err`) : undefined,
  });
  const fieldError = (k: FieldKey) =>
    errors[k] ? <p id={id(`${k}-err`)} className="mt-1 text-[12.5px] text-oxblood">{errors[k]}</p> : null;

  // Colour checks for the preview
  // Dark colours are lifted on the dark website automatically; what's left to point out is a clash
  // with the gold foil, or a colour too pale for white backgrounds
  const colourNotes = getColourNotes(activeTheme.primaryHex);
  // The website prints the gym colour lifted until it reads on its dark pages
  const siteInk = `rgb(${generateBrandRamp(activeTheme.primaryHex)['500']})`;
  // The member app is always printed on the dark paper; the gym colour becomes its button ink
  const memberInk = generateInkBrandRamp(activeTheme.primaryHex);
  const pwaAccent = `rgb(${memberInk['500']})`;
  const pwaOnAccent = `rgb(${memberInk.contrast})`;
  // What the readout reports is the member app's button, as previewed beside it
  const toHex = (rgb: string) => '#' + rgb.split(' ').map((n) => Number(n).toString(16).padStart(2, '0')).join('');
  const btnRatio = contrastRatio(toHex(memberInk['500']), toHex(memberInk.contrast));
  const btnTextIsDark = memberInk.contrast === '11 17 20';
  const memberBarHex = INK_PAPER_HEX.toUpperCase();
  const displayName = info.shortName || info.name || 'Your gym';
  const aboutLen = (info.aboutStory || '').length;
  const footerPhonePlaceholder = info.phone ? `Uses ${info.phone}` : undefined;
  const footerEmailPlaceholder = info.email ? `Uses ${info.email}` : undefined;

  return (
    <div className="panel-card">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-foil/50 px-5 pb-3 pt-5 sm:px-8">
        <div>
          <h2 className="text-[19px] font-semibold text-slate-900">Gym details</h2>
          <p className="mt-0.5 text-[13.5px] text-slate-500">What people see on your website and in the member app.</p>
        </div>
        {info.gymFoundedDate && (
          <p className="text-[13px] text-slate-500">Using this system since <span className="font-mono text-slate-700">{formatDateDMY(info.gymFoundedDate)}</span></p>
        )}
      </div>

      <fieldset disabled={isSaving} className="contents">
      <div className="px-5 sm:px-8">
        <Group id={id('h-name')} title="Name and logo" note="The short name fits small places: the app header, receipts and slips.">
          <div className="flex items-center gap-4">
            <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-[3px] border border-slate-300 bg-slate-100">
              {info.logoUrl
                ? <img src={info.logoUrl} alt={`${displayName} logo`} className="h-full w-full object-contain" />
                : <span className="font-numeral text-[28px] text-slate-500" aria-hidden="true">{displayName.slice(0, 1).toUpperCase()}</span>}
            </div>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[13.5px]">
              <label className={`${LINK} relative inline-flex min-h-10 cursor-pointer items-center gap-2 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-foil`}>
                {uploadingLogo && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                {uploadingLogo ? 'Uploading…' : info.logoUrl ? 'Replace logo' : 'Upload logo'}
                <input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" className="sr-only" onChange={handleLogoUpload} disabled={uploadingLogo} />
              </label>
              {info.logoUrl && (
                <button type="button" onClick={() => { setField('logoUrl', ''); setLogoSwatches([]); }} className="min-h-10 text-slate-500 underline decoration-1 underline-offset-4 hover:text-slate-900">
                  Remove
                </button>
              )}
              <p className="basis-full text-[12.5px] text-slate-500">PNG with a clear background works best. Under 2 MB.</p>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="min-w-0">
              <label htmlFor={id('name')} className={LABEL}>Gym name</label>
              <input type="text" value={info.name || ''} onChange={(e) => setField('name', e.target.value, 'name')} className={INPUT} {...fieldProps('name')} />
              {fieldError('name')}
            </div>
            <div className="min-w-0">
              <label htmlFor={id('shortName')} className={LABEL}>Short name</label>
              <input id={id('shortName')} type="text" value={info.shortName || ''} onChange={(e) => setField('shortName', e.target.value)} className={INPUT} />
            </div>
            <div className="min-w-0">
              <label htmlFor={id('tagline')} className={LABEL}>Tagline <span className="text-slate-500">(optional)</span></label>
              <input id={id('tagline')} type="text" value={info.tagline || ''} onChange={(e) => setField('tagline', e.target.value)} className={INPUT} />
            </div>
            <div className="min-w-0">
              <label htmlFor={id('ownerName')} className={LABEL}>Owner’s name</label>
              <input id={id('ownerName')} type="text" value={info.ownerName || ''} onChange={(e) => setField('ownerName', e.target.value)} className={INPUT} />
            </div>
            <div className="min-w-0">
              <label htmlFor={id('foundedYear')} className={LABEL}>Year the gym opened</label>
              <input id={id('foundedYear')} type="text" inputMode="numeric" maxLength={4} placeholder="Leave empty to not show it"
                value={info.foundedYear ? String(info.foundedYear) : ''}
                onChange={(e) => { const v = e.target.value.replace(/\D/g, '').slice(0, 4); setField('foundedYear', v ? Number(v) : null); }}
                className={`${INPUT} font-mono`} />
            </div>
          </div>
        </Group>

        <Group id={id('h-contact')} title="Address and contact" note="Shown on the website and on every receipt.">
          <div className="min-w-0">
            <label htmlFor={id('address')} className={LABEL}>Address</label>
            <textarea id={id('address')} rows={2} value={info.address || ''} onChange={(e) => setField('address', e.target.value)}
              className="input-field w-full min-w-0 resize-y px-3 py-2 text-base sm:text-[14px]" />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="min-w-0">
              <label htmlFor={id('city')} className={LABEL}>City</label>
              <input id={id('city')} type="text" value={info.city || ''} onChange={(e) => setField('city', e.target.value)} className={INPUT} />
            </div>
            <div className="min-w-0">
              <label htmlFor={id('phone')} className={LABEL}>Phone</label>
              <input id={id('phone')} type="tel" value={info.phone || ''} onChange={(e) => setField('phone', e.target.value)} className={`${INPUT} font-mono`} />
            </div>
            <div className="min-w-0">
              <label htmlFor={id('email')} className={LABEL}>Email</label>
              <input type="email" value={info.email || ''} onChange={(e) => setField('email', e.target.value, 'email')} className={INPUT} {...fieldProps('email')} />
              {fieldError('email')}
            </div>
            <div className="min-w-0">
              <label htmlFor={id('website')} className={LABEL}>Website</label>
              <input type="url" inputMode="url" value={info.website || ''} onChange={(e) => setField('website', e.target.value, 'website')}
                onBlur={(e) => setField('website', withScheme(e.target.value))} className={INPUT} {...fieldProps('website')} />
              {fieldError('website')}
            </div>
          </div>
        </Group>

        <Group id={id('h-hours')} title="Opening hours" note="The short line appears on posters and the app; the detail goes in the website footer.">
          <div className="min-w-0">
            <label htmlFor={id('businessHours')} className={LABEL}>In one line</label>
            <input id={id('businessHours')} type="text" placeholder="6:00 AM – 10:00 PM" value={info.businessHours || ''} onChange={(e) => setField('businessHours', e.target.value)} className={INPUT} />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="min-w-0">
              <label htmlFor={id('days')} className={LABEL}>Days open</label>
              <input id={id('days')} type="text" placeholder="Mon – Sat" value={info.footer?.openingHours?.days || ''} onChange={(e) => setHours('days', e.target.value)} className={INPUT} />
            </div>
            <div className="min-w-0">
              <label htmlFor={id('morning')} className={LABEL}>Morning</label>
              <input id={id('morning')} type="text" placeholder="6 – 11 AM" value={info.footer?.openingHours?.morningHours || ''} onChange={(e) => setHours('morningHours', e.target.value)} className={INPUT} />
            </div>
            <div className="min-w-0">
              <label htmlFor={id('evening')} className={LABEL}>Evening</label>
              <input id={id('evening')} type="text" placeholder="4 – 9 PM" value={info.footer?.openingHours?.eveningHours || ''} onChange={(e) => setHours('eveningHours', e.target.value)} className={INPUT} />
            </div>
          </div>
        </Group>

        <Group id={id('h-footer')} title="Website footer" note="Leave the phone and email empty to use the ones above.">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="min-w-0">
              <label htmlFor={id('footerPhone')} className={LABEL}>Phone shown</label>
              <input id={id('footerPhone')} type="tel" placeholder={footerPhonePlaceholder} value={info.footer?.contactPhone || ''} onChange={(e) => setFooter({ contactPhone: e.target.value })} className={`${INPUT} font-mono`} />
            </div>
            <div className="min-w-0">
              <label htmlFor={id('footerEmail')} className={LABEL}>Email shown</label>
              <input type="email" placeholder={footerEmailPlaceholder} value={info.footer?.contactEmail || ''}
                onChange={(e) => { setFooter({ contactEmail: e.target.value }); clearError('footerEmail'); }} className={INPUT} {...fieldProps('footerEmail')} />
              {fieldError('footerEmail')}
            </div>
            <div className="min-w-0 sm:col-span-2">
              <label htmlFor={id('payMethods')} className={LABEL}>Ways to pay</label>
              <input id={id('payMethods')} type="text" placeholder="Cash, UPI, card" value={info.footer?.paymentMethods || ''} onChange={(e) => setFooter({ paymentMethods: e.target.value })} className={INPUT} />
            </div>
          </div>
        </Group>

        <Group id={id('h-social')} title="Social and about" note="Links appear as icons in the website footer. Empty ones are hidden.">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {([['instagram', 'Instagram'], ['facebook', 'Facebook'], ['youtube', 'YouTube']] as const).map(([k, label]) => (
              <div key={k} className="min-w-0">
                <label htmlFor={id(k)} className={LABEL}>{label}</label>
                <input type="url" inputMode="url" value={info.socialLinks?.[k] || ''} onChange={(e) => setSocial(k, e.target.value)}
                  onBlur={(e) => setSocial(k, withScheme(e.target.value))} className={INPUT} {...fieldProps(k)} />
                {fieldError(k)}
              </div>
            ))}
            <div className="min-w-0">
              <label htmlFor={id('whatsapp')} className={LABEL}>WhatsApp number</label>
              <input type="tel" inputMode="numeric" value={info.socialLinks?.whatsapp || ''} onChange={(e) => setSocial('whatsapp', e.target.value)}
                className={`${INPUT} font-mono`} {...fieldProps('whatsapp')} />
              {fieldError('whatsapp')}
            </div>
          </div>
          <div className="min-w-0">
            <div className="flex items-baseline justify-between gap-3">
              <label htmlFor={id('about')} className={LABEL}>About the gym</label>
              <span className={`font-mono text-[12px] ${aboutLen > ABOUT_MAX - 100 ? 'text-amber-500' : 'text-slate-500'}`}>
                {aboutLen > ABOUT_MAX - 100 ? `${ABOUT_MAX - aboutLen} left` : ''}
              </span>
            </div>
            <textarea id={id('about')} rows={4} maxLength={ABOUT_MAX} value={info.aboutStory || ''} onChange={(e) => setField('aboutStory', e.target.value)}
              className="input-field w-full min-w-0 resize-y px-3 py-2 text-base leading-relaxed sm:text-[14px]" />
            <p className={HINT}>A few lines for the website’s About page.</p>
          </div>
        </Group>

        <Group id={id('h-colour')} title="Brand colour"
          note={<>Used on your website, the member app, the check-in kiosk and the app icon. The staff screens keep their dark look; your colour shows on their main buttons.</>}>
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_16rem]">
            <div className="min-w-0 space-y-5">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                <button type="button" onClick={handleExtractLogoColors} disabled={!info.logoUrl || extractingLogo} className={`${LINK} inline-flex min-h-10 items-center gap-2`}>
                  {extractingLogo && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                  {extractingLogo ? 'Reading the logo…' : 'Take the colour from my logo'}
                </button>
                {!info.logoUrl && <span className="text-[12.5px] text-slate-500">Upload a logo first.</span>}
              </div>
              {logoSwatches.length > 0 && (
                <fieldset>
                  <legend className={LABEL}>Colours in your logo</legend>
                  <div className="flex flex-wrap gap-2">
                    {logoSwatches.map((hex) => {
                      const on = activeTheme.primaryHex.toLowerCase() === hex.toLowerCase();
                      return (
                        <label key={hex} className={`${CHOICE} ${choiceTone(on)} font-mono`}>
                          <input type="radio" name={id('swatch')} className="sr-only" checked={on} onChange={() => updateTheme({ primaryHex: hex, source: 'logo' })} />
                          <span className="h-5 w-5 shrink-0 rounded-full border border-black/20" style={{ backgroundColor: hex }} aria-hidden="true" />
                          {hex.toUpperCase()}
                          {on && <Check className="ml-auto h-4 w-4 text-foil" aria-hidden="true" />}
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              )}
              <fieldset>
                <legend className={LABEL}>Ready-made colours</legend>
                <div className="grid grid-cols-2 gap-2 2xl:grid-cols-4">
                  {THEME_PRESETS.map((preset) => {
                    const on = activeTheme.primaryHex.toLowerCase() === preset.hex.toLowerCase();
                    return (
                      <label key={preset.name} className={`${CHOICE} ${choiceTone(on)}`}>
                        <input type="radio" name={id('preset')} className="sr-only" checked={on}
                          onChange={() => updateTheme({ primaryHex: preset.hex, surface: preset.surface || activeTheme.surface, source: 'preset' })} />
                        <span className="h-4 w-4 shrink-0 rounded-full border border-black/20" style={{ backgroundColor: preset.hex }} aria-hidden="true" />
                        <span className="min-w-0 flex-1 truncate">{preset.name}</span>
                        {on && <Check className="h-4 w-4 shrink-0 text-foil" aria-hidden="true" />}
                      </label>
                    );
                  })}
                </div>
              </fieldset>
              <div className="flex flex-wrap items-end gap-3">
                <label className="relative inline-flex h-10 w-10 shrink-0 cursor-pointer rounded-[3px] border border-slate-300 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-foil"
                  style={{ backgroundColor: activeTheme.primaryHex }}>
                  <span className="sr-only">Pick any colour</span>
                  <input type="color" value={activeTheme.primaryHex} onChange={(e) => updateTheme({ primaryHex: e.target.value, source: 'custom' })} className="sr-only" />
                </label>
                <div>
                  <label htmlFor={id('hex')} className={LABEL}>Or a colour code</label>
                  <input id={id('hex')} type="text" value={hexDraft ?? activeTheme.primaryHex} maxLength={7} spellCheck={false}
                    onChange={(e) => {
                      const v = e.target.value;
                      // Apply only full six-digit codes while typing: "#f59" would otherwise jump to #ff5599
                      if (/^#?[0-9a-f]{6}$/i.test(v.trim())) {
                        setInfo((prev) => ({ ...prev, theme: sanitizeTheme({ ...(prev.theme || DEFAULT_THEME), primaryHex: normalizeHex(v) || activeTheme.primaryHex, source: 'custom' }) }));
                      }
                      setHexDraft(v);
                    }}
                    onBlur={() => {
                      const norm = hexDraft ? normalizeHex(hexDraft) : null; // a short code counts once they leave the box
                      if (norm) updateTheme({ primaryHex: norm, source: 'custom' });
                      else setHexDraft(null);
                    }}
                    className="input-field h-10 w-32 px-3 font-mono text-base uppercase sm:text-[14px]" />
                </div>
              </div>
              {colourNotes.map((note) => <p key={note} className="border-l-2 border-foil pl-3 text-[13px] text-slate-700">{note}</p>)}

              <fieldset>
                <legend className={LABEL}>Website, dark tone</legend>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {SURFACE_OPTIONS.map((opt) => (
                    <label key={opt.id} className={`${CHOICE} ${choiceTone(activeTheme.surface === opt.id)}`}>
                      <input type="radio" name={id('surface')} className="sr-only" checked={activeTheme.surface === opt.id} onChange={() => updateTheme({ surface: opt.id })} />
                      <span className="h-4 w-4 shrink-0 rounded-full border border-white/25" style={{ backgroundColor: opt.darkHex }} aria-hidden="true" />
                      <span className="min-w-0 flex-1">{opt.label}</span>
                      {activeTheme.surface === opt.id && <Check className="h-4 w-4 shrink-0 text-foil" aria-hidden="true" />}
                    </label>
                  ))}
                </div>
              </fieldset>
              {(activeTheme.primaryHex !== DEFAULT_THEME.primaryHex || activeTheme.surface !== DEFAULT_THEME.surface) && (
                <button type="button" onClick={() => updateTheme({ ...DEFAULT_THEME })} className="min-h-10 text-[13px] text-slate-500 underline decoration-1 underline-offset-4 hover:text-slate-900">
                  Back to the standard colours
                </button>
              )}
            </div>

            <figure className="min-w-0 space-y-3" aria-label="Preview of the member app">
              <figcaption className="text-[13px] text-slate-500">Member app preview</figcaption>
              <div className="space-y-3 rounded-[10px] border border-white/10 p-4" style={{ backgroundColor: INK_PAPER_HEX, color: '#edf0ea' }}>
                <div className="flex items-center gap-2">
                  {info.logoUrl
                    ? <img src={info.logoUrl} alt="" className="h-7 w-7 shrink-0 rounded object-contain" />
                    : <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-[12px] font-bold" style={{ backgroundColor: pwaAccent, color: pwaOnAccent }}>{displayName.slice(0, 1).toUpperCase()}</span>}
                  <span className="truncate text-[13px] font-semibold">{displayName}</span>
                </div>
                <p className="text-[12px] opacity-70">Membership ends 22 Mar</p>
                <div className="rounded-md py-2 text-center text-[13px] font-semibold" style={{ backgroundColor: pwaAccent, color: pwaOnAccent }}>Check in</div>
              </div>
              <dl className="space-y-1.5 text-[12.5px]">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-500">Button text</dt>
                  <dd className="font-mono text-slate-700">{btnTextIsDark ? 'dark' : 'light'} · {btnRatio.toFixed(1)}:1</dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-500">App icon</dt>
                  <dd className="flex items-center gap-2">
                    <span className="flex h-7 w-7 items-center justify-center overflow-hidden rounded-[7px] border border-black/20 p-0.5" style={{ backgroundColor: SURFACE_DARK_HEX[activeTheme.surface] }}>
                      {info.logoUrl ? <img src={info.logoUrl} alt="" className="h-full w-full object-contain" /> : <span className="text-[10px] font-bold" style={{ color: siteInk }}>{displayName.slice(0, 2).toUpperCase()}</span>}
                    </span>
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-500">Phone top bar</dt>
                  <dd className="flex items-center gap-1.5 font-mono text-slate-700">
                    <span className="h-3 w-3 rounded-full border border-white/20" style={{ backgroundColor: memberBarHex }} aria-hidden="true" />{memberBarHex}
                  </dd>
                </div>
              </dl>
            </figure>
          </div>
        </Group>

        {onSavePayment && (
          <Group id={id('h-upi')} title="Where online payments go"
            note="Money from online joins, renewals and store orders is paid to this UPI ID. It saves on its own.">
            <form onSubmit={(e) => { e.preventDefault(); handleSavePayment(); }} className="space-y-4" noValidate>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="min-w-0">
                <label htmlFor={id('upiVpa')} className={LABEL}>UPI ID</label>
                <input type="text" autoComplete="off" spellCheck={false} placeholder="yourgym@okicici" value={pay.upiVpa}
                  onChange={(e) => { setPay({ ...pay, upiVpa: e.target.value }); setConfirmUpi(false); clearError('upiVpa'); }}
                  className={`${INPUT} font-mono`} {...fieldProps('upiVpa')} />
                {fieldError('upiVpa')}
              </div>
              <div className="min-w-0">
                <label htmlFor={id('upiName')} className={LABEL}>Name shown in UPI apps</label>
                <input id={id('upiName')} type="text" value={pay.upiPayeeName}
                  onChange={(e) => { setPay({ ...pay, upiPayeeName: e.target.value }); setConfirmUpi(false); }} className={INPUT} />
              </div>
            </div>
            {!pay.upiVpa.trim() && <p className={HINT}>Empty means the UPI ID set on the server is used.</p>}
            {confirmUpi ? (
              <div className="space-y-3 border-l-2 border-amber-500 pl-3" role="alert">
                <p className="text-[13.5px] text-slate-700">
                  {pay.upiVpa.trim()
                    ? <>Online payments will go to <span className="font-mono text-slate-900">{pay.upiVpa.trim()}</span>{pay.upiPayeeName.trim() && <> ({pay.upiPayeeName.trim()})</>}. Is that right?</>
                    : <>Online payments will go to the UPI ID set on the server. Is that right?</>}
                </p>
                <div className="flex flex-wrap gap-2">
                  <button type="submit" disabled={isSaving} className="btn-primary !min-h-11 px-4">Yes, save</button>
                  <button ref={upiBackRef} type="button" onClick={() => { setConfirmUpi(false); requestAnimationFrame(() => upiSaveRef.current?.focus()); }} className="btn-outline !min-h-11 px-4">Go back</button>
                </div>
              </div>
            ) : (
              <button ref={upiSaveRef} type="submit" disabled={isSaving || !payDirty} className="btn-outline !min-h-11 px-4 disabled:opacity-50">
                {savingWhat === 'pay' ? 'Saving…' : 'Save UPI details'}
              </button>
            )}
            </form>
          </Group>
        )}

        <Group id={id('h-posters')} title="Printable posters" note="They fill in your name, hours and contact details. Open one, then print or save as PDF.">
          <ul className="divide-y divide-slate-200 border-y border-slate-200">
            {POSTERS.map((p) => (
              <li key={p.href}>
                <a href={p.href} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center justify-between gap-3 py-2 text-[14px] text-slate-800 hover:text-foil">
                  <span>{p.label}</span>
                  <span className="shrink-0 text-[12.5px] text-slate-500">{p.size}{p.size && ' · '}opens in a new tab</span>
                </a>
              </li>
            ))}
          </ul>
        </Group>
      </div>

      </fieldset>

      {/* Save bar: stays in view while there's something to save */}
      <div className={`sticky bottom-0 z-10 flex flex-wrap items-center justify-end gap-x-4 gap-y-2 border-t px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-8 ${isDirty ? 'border-foil/50 bg-white' : 'border-slate-200 bg-white'}`}>
        <p className="mr-auto text-[13px] text-slate-500" aria-live="polite">
          {isDirty
            ? (themeDirty ? 'Unsaved changes. The new colours are only a preview until you save.' : 'Unsaved changes')
            : payDirty ? 'Gym details saved.' : 'All saved'}
          {payDirty && ' '}
          {payDirty && (
            <button type="button" onClick={() => { const el = document.getElementById(id('upiVpa')); el?.scrollIntoView({ block: 'center' }); el?.focus({ preventScroll: true }); }}
              className="font-semibold text-amber-500 underline decoration-1 underline-offset-4 hover:text-slate-900">
              {isDirty ? 'UPI details aren’t saved either.' : 'UPI details aren’t saved yet.'}
            </button>
          )}
        </p>
        {isDirty && (
          <button type="button" disabled={isSaving}
            onClick={() => { setInfo(gymInfo); setHexDraft(null); setErrors({}); setLogoSwatches([]); }}
            className="min-h-11 text-[13.5px] text-slate-600 underline decoration-1 underline-offset-4 hover:text-slate-900 disabled:opacity-40">
            Undo changes
          </button>
        )}
        <button type="button" onClick={handleSave} disabled={isSaving || uploadingLogo || !isDirty} className="btn-primary !min-h-11 px-5 disabled:opacity-50">
          {savingWhat === 'info' && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          {savingWhat === 'info' ? 'Saving…' : uploadingLogo ? 'Logo uploading…' : 'Save gym details'}
        </button>
      </div>
    </div>
  );
};

export default GymInfoSection;
