import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useJoinPath, useFeatures } from '../hooks/useFeatures';
import { ArrowRight, CheckCircle2, ImagePlus, MapPin, MessageCircle, Phone, Tag } from 'lucide-react';
import OfferDialog from './OfferDialog';
import { useGalleryStore } from '../store/useGalleryStore';
import { useGymInfoStore } from '../store/useGymInfoStore';
import { useSEO } from '../hooks/useSEO';
import {
    applyCloudinaryTransform,
    comparePlanKeys,
    getPlanLabel,
    getPlanDays,
    getPlanMonths,
} from '../utils/helpers';
import { getPlanPricing, getActiveOffers, submitContactForm } from '../utils/apiClient';
import { applyOfferDiscount, findLiveOfferForPlan } from '../utils/offers';
import { useBrand } from '../hooks/useBrand';
import { LIMITS, emailError, normalizeEmail, normalizePhone, phoneError, textError } from '../utils/memberValidate';
import SitePhoto from './website/SitePhoto';
import { useSiteHours } from './website/useSiteHours';
import {
    describePlans, lowestMonthly, mapsHref, nameFromPhotoUrl, phoneLabel, rupees, staffSignedIn, telHref, whatsappHref,
    type PlanView, type PricedPlan,
} from './website/siteData';
import { typePhone } from '../utils/helpers';

type HomePlanCard = PricedPlan;

const HOME_PLANS_CACHE_KEY = 'gym_home_plans_v1';

const readCachedHomePlans = (): HomePlanCard[] => {
    try {
        const raw = localStorage.getItem(HOME_PLANS_CACHE_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
};

const photoUrl = (url: string, w: number) => applyCloudinaryTransform(url, `w_${w},c_limit,q_auto,f_auto`);

export default function Home() {
    const navigate = useNavigate();
    const location = useLocation();
    useSEO({ canonicalPath: '/' });

    const brand = useBrand();
    const features = useFeatures();
    const joinPath = useJoinPath();
    const hours = useSiteHours();
    const gymInfo = useGymInfoStore((s) => s.gymInfo);
    const homeMedia = useGalleryStore((s) => s.mediaByFolder['home']);
    const galleryMedia = useGalleryStore((s) => s.mediaByFolder['gallery-images']);
    const trainerMedia = useGalleryStore((s) => s.mediaByFolder['about-trainer']);
    const homeLoading = useGalleryStore((s) => Boolean(s.loadingByFolder['home']));
    const fetchMedia = useGalleryStore((s) => s.fetchMedia);
    const [plans, setPlans] = useState<HomePlanCard[]>(readCachedHomePlans);
    const [loadingPlans, setLoadingPlans] = useState(() => readCachedHomePlans().length === 0);

    useEffect(() => {
        fetchMedia('home');
        fetchMedia('gallery-images');
        fetchMedia('about-trainer');
    }, [fetchMedia]);

    useEffect(() => {
        let cancelled = false;
        Promise.all([getPlanPricing(), getActiveOffers().catch(() => [])])
            .then(([pricing, offers]) => {
                if (cancelled || !pricing) return;
                const built: HomePlanCard[] = [];
                for (const key of Object.keys(pricing)) {
                    const base = Number(pricing[key]);
                    if (!Number.isFinite(base) || base <= 0) continue;
                    const offer = findLiveOfferForPlan(offers, key);
                    const finalPrice = offer ? applyOfferDiscount(base, offer) : base;
                    built.push({
                        id: key,
                        name: getPlanLabel(key),
                        months: getPlanMonths(key) ?? 1,
                        days: getPlanDays(key),
                        price: finalPrice,
                        originalPrice: offer && finalPrice !== base ? base : undefined,
                        offerName: offer?.name,
                    });
                }
                built.sort((a, b) => comparePlanKeys(a.id, b.id));
                setPlans(built);
                try {
                    localStorage.setItem(HOME_PLANS_CACHE_KEY, JSON.stringify(built));
                } catch {
                    /* ignore storage errors */
                }
            })
            .catch(() => {
                // Keep home rendering cleanly even if pricing endpoint is temporarily unavailable
            })
            .finally(() => {
                if (!cancelled) setLoadingPlans(false);
            });
        return () => {
            cancelled = true;
        };
    }, []);

    // A link to /#membership-plans (footer) lands on the plans once they are on the page
    useEffect(() => {
        if (location.hash !== '#membership-plans' || loadingPlans) return;
        document.getElementById('membership-plans')?.scrollIntoView({ block: 'start' });
    }, [location.hash, loadingPlans]);

    const planViews = useMemo(() => describePlans(plans), [plans]);
    const fromMonthly = useMemo(() => lowestMonthly(plans), [plans]);

    const scrollToPlans = () => {
        if (plans.length > 0) {
            document.getElementById('membership-plans')?.scrollIntoView({ behavior: 'smooth' });
        } else {
            navigate(joinPath);
        }
    };
    const joinFor = (plan: HomePlanCard) =>
        navigate(joinPath === '/join' ? `/join?plan=${encodeURIComponent(plan.id)}` : joinPath);

    // The gym's own photos only: nothing stock or invented
    const homeImages = (homeMedia || []).filter((m) => m.type === 'image');
    const heroSrc = homeImages[0] ? photoUrl(homeImages[0].url, 1600) : null;
    const insidePhotos = [...homeImages.slice(1), ...(galleryMedia || []).filter((m) => m.type === 'image')]
        .filter((m, i, all) => all.findIndex((x) => x.url === m.url) === i)
        .slice(0, 5);
    const trainers = (trainerMedia || []).filter((m) => m.type === 'image').slice(0, 6)
        .map((m) => ({ id: m._id, src: applyCloudinaryTransform(m.url, 'w_600,h_760,c_fill,g_face,q_auto,f_auto'), name: nameFromPhotoUrl(m.url) }));

    const foundedYear = gymInfo?.foundedYear || null;
    const maps = mapsHref(brand.name, brand.address);
    const tel = telHref(brand.phone);
    const whatsapp = whatsappHref(brand.social.whatsapp);
    const paymentMethods = (gymInfo?.footer?.paymentMethods || '').split(',').map((m) => m.trim()).filter(Boolean);

    const headline = brand.tagline || `Train at ${brand.name}`;
    const intro = [
        brand.tagline ? `${brand.name}${brand.city ? `, ${brand.city}` : ''}.` : brand.city ? `A gym in ${brand.city}.` : '',
        fromMonthly ? `Memberships from ${rupees(fromMonthly)} a month.` : '',
    ].filter(Boolean).join(' ');

    // Facts bar: only what the gym has filled in
    const facts = [
        hours.summary ? { k: 'hours', b: hours.today && hours.today !== 'Closed' ? hours.today : hours.timesText || hours.summary, s: hours.daysText || 'Opening hours' } : null,
        fromMonthly ? { k: 'price', b: `From ${rupees(fromMonthly)}/month`, s: `${plans.length} plan${plans.length === 1 ? '' : 's'} to choose from` } : null,
        paymentMethods.length ? { k: 'pay', b: paymentMethods.join(' · '), s: features.onlineJoin ? 'Join online or at the desk' : 'Ways to pay' } : null,
        foundedYear ? { k: 'since', b: `Since ${foundedYear}`, s: `${Math.max(1, new Date().getFullYear() - foundedYear)} years in ${brand.city || 'business'}` } : null,
        !foundedYear && brand.city ? { k: 'city', b: brand.city, s: brand.address ? 'See the map below' : 'Visit the front desk' } : null,
    ].filter(Boolean).slice(0, 4) as { k: string; b: string; s: string }[];

    const faqs = [
        {
            q: 'How do I join?',
            a: features.onlineJoin
                ? `Choose a plan and fill in the join form on this website. Pay online by UPI, or pay cash at the front desk. The desk confirms your membership.`
                : `Come to the front desk or send us a message, and we will help you choose a plan.`,
        },
        features.checkinQr ? { q: 'How do I check in?', a: 'Open the member app on your phone and scan the code at the entrance. Your visits are counted for you.' } : null,
        features.memberRenewal ? { q: 'Can I renew online?', a: 'Yes. Renew and pay from the member app when your plan is ending, or renew at the front desk.' } : null,
        hours.summary ? { q: 'What are the timings?', a: hours.summary } : null,
    ].filter(Boolean) as { q: string; a: string }[];

    const showVisit = Boolean(brand.address || hours.summary);
    const showStaffHint = !heroSrc && !homeLoading && staffSignedIn();

    return (
        <div className="bg-[rgb(var(--paper))] text-slate-900">
            {/* Hero: the gym's own photo with the headline, beside a visit request */}
            <section className="pb-4 pt-4 sm:pt-6">
                <div className="site-wrap">
                    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
                        {heroSrc ? (
                            <div className="site-hero-photo enter">
                                <SitePhoto src={heroSrc} alt={`Training at ${brand.name}`} width={1600} height={1000} priority />
                                <div className="absolute inset-x-5 bottom-6 text-white sm:inset-x-8 sm:bottom-8">
                                    <h1 className="site-h1 max-w-[15ch] text-white">{headline}</h1>
                                    {intro && <p className="mt-3 max-w-[460px] text-[16px] leading-relaxed text-[#e4e6ea]">{intro}</p>}
                                    <div className="mt-6 flex flex-wrap gap-2.5">
                                        <button type="button" onClick={scrollToPlans} className="site-btn site-btn-primary">{plans.length > 0 ? 'See plans' : 'Join now'}</button>
                                        {maps ? (
                                            <a href={maps} target="_blank" rel="noopener noreferrer" className="site-btn site-btn-white"><MapPin size={16} aria-hidden="true" />Get directions</a>
                                        ) : tel ? (
                                            <a href={tel} className="site-btn site-btn-white"><Phone size={16} aria-hidden="true" />Call the desk</a>
                                        ) : null}
                                    </div>
                                </div>
                            </div>
                        ) : (
                            <div className="site-hero-blank enter flex flex-col justify-center p-6 sm:p-10 lg:min-h-[520px] lg:px-14">
                                <h1 className="site-h1 max-w-[16ch] text-slate-900">{headline}</h1>
                                {intro && <p className="mt-3 max-w-[480px] text-[16px] leading-relaxed text-slate-600">{intro}</p>}
                                <div className="mt-6 flex flex-wrap gap-2.5">
                                    <button type="button" onClick={scrollToPlans} className="site-btn site-btn-primary">{plans.length > 0 ? 'See plans' : 'Join now'}</button>
                                    {maps ? (
                                        <a href={maps} target="_blank" rel="noopener noreferrer" className="site-btn site-btn-line"><MapPin size={16} aria-hidden="true" />Get directions</a>
                                    ) : tel ? (
                                        <a href={tel} className="site-btn site-btn-line"><Phone size={16} aria-hidden="true" />Call the desk</a>
                                    ) : null}
                                </div>
                                {showStaffHint && (
                                    <Link to="/admin?section=website-assets" className="mt-8 inline-flex items-center gap-2 self-start rounded-[10px] border border-dashed border-slate-300 px-3 py-2 text-[13.5px] text-slate-600 hover:border-slate-400 hover:text-slate-900">
                                        <ImagePlus size={16} aria-hidden="true" />Only staff see this: add a home page photo in Website photos
                                    </Link>
                                )}
                            </div>
                        )}
                        <VisitRequestCard gymName={brand.name} phone={brand.phone} />
                    </div>

                    {facts.length > 1 && (
                        <div className={`site-facts n-${facts.length} mt-5`} style={{ ['--n' as string]: facts.length }}>
                            {facts.map((f) => (
                                <div key={f.k}>
                                    <b className="block text-[16px] font-semibold text-slate-900 tabular-nums sm:text-[17px]" title={f.b}>{f.b}</b>
                                    <span className="text-[13px] text-slate-500">{f.s}</span>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </section>

            {/* Plans: per-month price and the saving against paying monthly, worked out from real prices */}
            {(plans.length > 0 || loadingPlans) && (
                <section id="membership-plans" className="site-section" aria-labelledby="plans-h">
                    <div className="site-wrap">
                        <h2 id="plans-h" className="site-h2">Membership plans</h2>
                        <p className="site-sub">Every plan includes the full gym floor and the member app. Longer plans cost less each month.</p>
                        <div className={`site-plans mt-8 ${planViews.length === 5 ? 'is-5' : ''}`}>
                            {loadingPlans && plans.length === 0
                                ? [0, 1, 2, 3].map((n) => (
                                    <div key={n} className="site-plan" aria-hidden="true">
                                        <div className="skeleton h-5 w-24" />
                                        <div className="skeleton mt-4 h-9 w-32" />
                                        <div className="skeleton mt-2 h-4 w-28" />
                                        <div className="skeleton mt-8 h-11 w-full" />
                                    </div>
                                ))
                                : planViews.map((plan) => <PlanCard key={plan.id} plan={plan} onChoose={() => joinFor(plan)} />)}
                        </div>
                        {!loadingPlans && plans.length > 0 && (
                            <p className="mt-5 text-[14px] leading-relaxed text-slate-500">
                                {features.onlineJoin ? 'Join online and pay by UPI, or pay at the front desk.' : 'Join and pay at the front desk.'}
                                {paymentMethods.length > 0 && ` We accept ${paymentMethods.join(', ')}.`}
                                {planViews.some((p) => p.save) && ' Savings are against paying the 1-month price every month.'}
                            </p>
                        )}
                    </div>
                </section>
            )}

            {/* Inside the gym: the gym's own photos */}
            {insidePhotos.length >= 3 && (
                <section className="site-section site-soft" aria-labelledby="inside-h">
                    <div className="site-wrap">
                        <div className="flex flex-wrap items-end justify-between gap-4">
                            <div>
                                <h2 id="inside-h" className="site-h2">Inside the gym</h2>
                                <p className="site-sub">Photos from {brand.name}.</p>
                            </div>
                            <Link to="/gallery" className="site-btn site-btn-line site-btn-sm">All photos <ArrowRight size={16} aria-hidden="true" /></Link>
                        </div>
                        <div className={`site-gallery is-${Math.min(insidePhotos.length, 5)} mt-8`}>
                            {insidePhotos.map((m, i) => (
                                <Link key={m._id || m.url} to="/gallery" aria-label={`${brand.name}, photo ${i + 1}. Open the gallery`}>
                                    <SitePhoto src={photoUrl(m.url, i === 0 ? 1200 : 700)} alt="" width={i === 0 ? 1200 : 700} height={i === 0 ? 900 : 525} />
                                </Link>
                            ))}
                        </div>
                    </div>
                </section>
            )}

            {/* Trainers, when the gym has added their photos */}
            {trainers.length > 0 && (
                <section className="site-section" aria-labelledby="trainers-h">
                    <div className="site-wrap">
                        <div className="flex flex-wrap items-end justify-between gap-4">
                            <div>
                                <h2 id="trainers-h" className="site-h2">Our trainers</h2>
                                <p className="site-sub">Coaches you will see on the floor at {brand.name}.</p>
                            </div>
                            <Link to="/about" className="site-btn site-btn-line site-btn-sm">About the gym <ArrowRight size={16} aria-hidden="true" /></Link>
                        </div>
                        <div className="mt-8 grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3">
                            {trainers.map((t, i) => (
                                <figure key={t.id || t.src} className="overflow-hidden rounded-[16px] border border-slate-200 bg-white">
                                    <div className="aspect-[4/5] bg-slate-100">
                                        <SitePhoto src={t.src} alt={t.name ? `${t.name}, trainer at ${brand.name}` : `Trainer ${i + 1} at ${brand.name}`} width={600} height={760} className="h-full w-full object-cover object-top" />
                                    </div>
                                    {t.name && <figcaption className="px-4 py-3 text-[15px] font-semibold sm:px-5 sm:py-4 sm:text-[17px]">{t.name}</figcaption>}
                                </figure>
                            ))}
                        </div>
                    </div>
                </section>
            )}

            {/* Visit us: map, address, hours with today marked, call / WhatsApp */}
            {showVisit && (
                <section id="visit" className={`site-section ${trainers.length > 0 ? 'site-soft' : insidePhotos.length >= 3 ? '' : 'site-soft'}`} aria-labelledby="visit-h">
                    <div className="site-wrap">
                        <h2 id="visit-h" className="site-h2">Visit us</h2>
                        <div className={`mt-8 grid gap-5 ${brand.address ? 'lg:grid-cols-2' : ''}`}>
                            {brand.address && (
                                <div className="site-map">
                                    <iframe
                                        title={`Map showing ${brand.fullName}`}
                                        src={`https://maps.google.com/maps?q=${encodeURIComponent(`${brand.name} ${brand.address}`)}&z=15&output=embed`}
                                        loading="lazy"
                                        referrerPolicy="no-referrer-when-downgrade"
                                    />
                                </div>
                            )}
                            <div className="site-card p-6 sm:p-7">
                                {brand.address && (
                                    <>
                                        <h3 className="text-[17px] font-semibold">Address</h3>
                                        <p className="mt-1 whitespace-pre-line leading-relaxed text-slate-600">{brand.address}</p>
                                    </>
                                )}
                                {(maps || tel || whatsapp) && (
                                    <div className="mb-6 mt-4 flex flex-wrap gap-2.5">
                                        {maps && <a className="site-btn site-btn-primary" href={maps} target="_blank" rel="noopener noreferrer"><MapPin size={16} aria-hidden="true" />Get directions</a>}
                                        {tel && <a className={`site-btn ${maps ? 'site-btn-line' : 'site-btn-primary'}`} href={tel}><Phone size={16} aria-hidden="true" />Call {phoneLabel(brand.phone)}</a>}
                                        {whatsapp && <a className="site-btn site-btn-line" href={whatsapp} target="_blank" rel="noopener noreferrer"><MessageCircle size={16} aria-hidden="true" />WhatsApp</a>}
                                    </div>
                                )}
                                {hours.summary && (
                                    <>
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <h3 className="text-[17px] font-semibold">Opening hours</h3>
                                            {hours.status && (
                                                <span className={`chip ${hours.status.open ? 'chip-ok' : 'chip-mute'}`}>
                                                    {hours.status.open && <span className="live-dot !h-1.5 !w-1.5" aria-hidden="true" />}
                                                    {hours.status.label}{hours.status.detail ? ` · ${hours.status.detail}` : ''}
                                                </span>
                                            )}
                                        </div>
                                        {hours.week ? (
                                            <table className="site-hours mt-3">
                                                <caption className="sr-only">Opening hours for each day</caption>
                                                <tbody>
                                                    {hours.week.map((row) => (
                                                        <tr key={row.day} className={`${row.isToday ? 'is-today' : ''} ${row.ranges.length ? '' : 'is-closed'}`} aria-current={row.isToday ? 'date' : undefined}>
                                                            <th scope="row">{row.name}{row.isToday ? ' (today)' : ''}</th>
                                                            <td>{row.text}</td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        ) : (
                                            <p className="mt-2 tabular-nums text-slate-700">{hours.summary}</p>
                                        )}
                                    </>
                                )}
                            </div>
                        </div>
                    </div>
                </section>
            )}

            {/* Questions people ask: answered from how this gym's app actually works */}
            {faqs.length > 0 && (
                <section className="site-section" aria-labelledby="faq-h">
                    <div className="site-wrap max-w-[860px]">
                        <h2 id="faq-h" className="site-h2">Questions people ask</h2>
                        <div className="site-faq mt-6">
                            {faqs.map((f, i) => (
                                <details key={f.q} open={i === 0}>
                                    <summary>{f.q}</summary>
                                    <p>{f.a}</p>
                                </details>
                            ))}
                        </div>
                        <p className="mt-6 text-[15px] text-slate-600">
                            Something else? <Link to="/contact" className="font-semibold text-brand-700 underline-offset-4 hover:underline">Send us a message</Link>
                            {tel && <> or <a href={tel} className="font-semibold text-brand-700 underline-offset-4 hover:underline">call the desk</a></>}.
                        </p>
                    </div>
                </section>
            )}

            <OfferDialog />
        </div>
    );
}

function PlanCard({ plan, onChoose }: { plan: PlanView; onChoose: () => void }) {
    const line = plan.days !== null
        ? `${plan.days} day${plan.days === 1 ? '' : 's'} of access`
        : plan.perMonth ? `${rupees(plan.perMonth)} a month` : 'Pay monthly';
    return (
        <div className={`site-plan enter ${plan.bestValue ? 'is-best' : ''}`}>
            {plan.bestValue && <span className="site-plan-tag">Best value</span>}
            <div className="site-plan-body">
                <h3 className="text-[17px] font-semibold">{plan.name}</h3>
                <p className="mt-2.5 flex flex-wrap items-baseline gap-x-2">
                    <span className="site-plan-price font-numeral text-[32px] leading-tight text-slate-900">{rupees(plan.price)}</span>
                    {plan.originalPrice && <span className="text-[14px] tabular-nums text-slate-400 line-through">{rupees(plan.originalPrice)}</span>}
                </p>
                <p className="text-[13.5px] tabular-nums text-slate-500">{line}</p>
                <div className="site-plan-chips mt-2 flex min-h-[24px] flex-wrap gap-1.5">
                    {plan.save && <span className="site-save">Save {rupees(plan.save)}</span>}
                    {plan.offerName && <span className="chip chip-brand"><Tag size={12} aria-hidden="true" />{plan.offerName}</span>}
                </div>
            </div>
            <button type="button" onClick={onChoose} aria-label={`Join with the ${plan.name} plan`}
                className={`site-btn site-plan-btn ${plan.bestValue ? 'site-btn-primary' : 'site-btn-line'}`}>
                Choose
            </button>
        </div>
    );
}

type VisitField = 'name' | 'phone' | 'email';
const SLOTS = ['Morning', 'Afternoon', 'Evening'] as const;

/** "Book a visit": a real enquiry to the front desk (the website's contact inbox), not a fake form */
function VisitRequestCard({ gymName, phone }: { gymName: string; phone: string }) {
    const [form, setForm] = useState({ name: '', phone: '', email: '' });
    const [slot, setSlot] = useState<typeof SLOTS[number]>('Evening');
    const [errors, setErrors] = useState<Partial<Record<VisitField, string>>>({});
    const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
    const [problem, setProblem] = useState('');
    const tel = telHref(phone);

    const check = (k: VisitField, v = form): string =>
        k === 'name' ? textError(v.name, { label: 'your name', max: LIMITS.contactName, min: 2 })
            : k === 'phone' ? phoneError(v.phone)
                : emailError(v.email);

    const set = (k: VisitField, value: string) => {
        const next = { ...form, [k]: value };
        setForm(next);
        if (errors[k]) setErrors((e) => ({ ...e, [k]: check(k, next) || undefined }));
    };
    const blur = (k: VisitField) => () => {
        let next = form;
        if (k === 'phone') {
            const clean = normalizePhone(form.phone);
            if (/^\d{10}$/.test(clean)) { next = { ...form, phone: clean }; setForm(next); }
        }
        if (!next[k].trim() && !errors[k]) return;
        setErrors((e) => ({ ...e, [k]: check(k, next) || undefined }));
    };

    const submit = async (e: FormEvent) => {
        e.preventDefault();
        if (status === 'sending') return;
        const found: Partial<Record<VisitField, string>> = {};
        (['name', 'phone', 'email'] as const).forEach((k) => { const m = check(k); if (m) found[k] = m; });
        setErrors(found);
        const first = (['name', 'phone', 'email'] as const).find((k) => found[k]);
        if (first) { document.getElementById(`visit-${first}`)?.focus(); return; }
        setStatus('sending');
        setProblem('');
        try {
            await submitContactForm({
                name: form.name.trim(),
                email: normalizeEmail(form.email),
                phone: normalizePhone(form.phone),
                subject: 'Visit request',
                message: `I would like to visit ${gymName} and see the gym. Best time for me: ${slot.toLowerCase()}.`,
            });
            setStatus('sent');
        } catch (err: any) {
            setStatus('error');
            setProblem(err?.message && err.message !== 'undefined' ? err.message : 'We couldn’t send your request. Check your internet and try again.');
        }
    };

    const field = (k: VisitField) => ({
        id: `visit-${k}`,
        value: form[k],
        onChange: (e: React.ChangeEvent<HTMLInputElement>) => set(k, k === 'phone' ? typePhone(e.target.value) : e.target.value),
        onBlur: blur(k),
        'aria-invalid': errors[k] ? (true as const) : undefined,
        'aria-describedby': errors[k] ? `visit-${k}-error` : undefined,
        className: 'site-input',
    });
    const err = (k: VisitField) => errors[k] ? <p id={`visit-${k}-error`} className="site-error">{errors[k]}</p> : null;

    if (status === 'sent') {
        return (
            <div className="site-card flex flex-col items-start p-6" role="status">
                <span className="site-mark"><CheckCircle2 size={26} aria-hidden="true" /></span>
                <h2 className="mt-4 text-[20px] font-semibold">Request sent</h2>
                <p className="mt-1.5 text-[15px] leading-relaxed text-slate-600">
                    Thanks, {form.name.trim().split(/\s+/)[0]}. The front desk will call you on {phoneLabel(normalizePhone(form.phone))} to fix a {slot.toLowerCase()} visit.
                </p>
                <button type="button" onClick={() => { setStatus('idle'); setForm({ name: '', phone: '', email: '' }); }} className="site-btn site-btn-line site-btn-sm mt-5">
                    Send another request
                </button>
            </div>
        );
    }

    return (
        <form onSubmit={submit} noValidate className="site-card flex flex-col p-6" aria-labelledby="visit-h-card">
            <h2 id="visit-h-card" className="text-[20px] font-semibold leading-snug">Book a visit</h2>
            <p className="mt-1 text-[14px] text-slate-500">See the gym and ask about plans. The desk calls you to fix a time.</p>
            {status === 'error' && <p role="alert" className="site-note site-note-bad mt-4">{problem}</p>}
            <div className="mt-4">
                <label htmlFor="visit-name" className="site-label">Your name</label>
                <input {...field('name')} type="text" autoComplete="name" autoCapitalize="words" maxLength={LIMITS.contactName} placeholder="Full name" />
                {err('name')}
            </div>
            <div className="mt-3.5">
                <label htmlFor="visit-phone" className="site-label">Mobile number</label>
                <input {...field('phone')} type="tel" inputMode="numeric" autoComplete="tel" maxLength={LIMITS.phoneInput} placeholder="10-digit number" className="site-input tabular-nums" />
                {err('phone')}
            </div>
            <div className="mt-3.5">
                <label htmlFor="visit-email" className="site-label">Email</label>
                <input {...field('email')} type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} maxLength={LIMITS.email} placeholder="you@example.com" />
                {err('email')}
            </div>
            <div className="mt-3.5">
                <p id="visit-slot" className="site-label">Best time to come</p>
                <div role="group" aria-labelledby="visit-slot" className="grid grid-cols-3 gap-2">
                    {SLOTS.map((s) => (
                        <button key={s} type="button" aria-pressed={slot === s} onClick={() => setSlot(s)} className="site-choice !px-1 !text-[14px]">{s}</button>
                    ))}
                </div>
            </div>
            <button type="submit" disabled={status === 'sending'} className="site-btn site-btn-primary mt-5 w-full">
                {status === 'sending' ? <><span className="btn-spinner" aria-hidden="true" />Sending…</> : 'Request a visit'}
            </button>
            <p className="mt-2.5 text-center text-[12.5px] text-slate-500">
                No payment needed.{tel && <> Or call <a href={tel} className="font-medium text-slate-700 underline underline-offset-2">{phoneLabel(phone)}</a></>}
            </p>
        </form>
    );
}
