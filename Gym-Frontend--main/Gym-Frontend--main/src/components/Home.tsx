import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useJoinPath } from '../hooks/useFeatures';
import { ArrowRight, ArrowUpRight, Dumbbell, QrCode, Sparkles, Users } from 'lucide-react';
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
import { getPlanPricing, getActiveOffers } from '../utils/apiClient';
import { applyOfferDiscount, findLiveOfferForPlan } from '../utils/offers';
import { useBrand } from '../hooks/useBrand';

interface HomePlanCard {
    id: string;
    name: string;
    months: number;
    /** Day-pass length; null for month and year plans */
    days: number | null;
    price: number;
    originalPrice?: number;
    offerName?: string;
}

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

export default function Home() {
    const navigate = useNavigate();
    useSEO({ canonicalPath: '/' });

    const brand = useBrand();
    const joinPath = useJoinPath();
    const gymInfo = useGymInfoStore((s) => s.gymInfo);
    const homeMedia = useGalleryStore((s) => s.mediaByFolder['home']);
    const fetchMedia = useGalleryStore((s) => s.fetchMedia);
    const [plans, setPlans] = useState<HomePlanCard[]>(readCachedHomePlans);
    const [loadingPlans, setLoadingPlans] = useState(() => readCachedHomePlans().length === 0);

    useEffect(() => {
        fetchMedia('home');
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

    // Only what the gym itself states: no invented founding year or member counts
    const foundedYear = gymInfo?.foundedYear || null;
    const openingHours = gymInfo?.footer?.openingHours;


    const featuredPlanId = useMemo(() => {
        if (plans.length <= 1) return plans[0]?.id;
        const yearly = plans.find((p) => p.months >= 12);
        return yearly ? yearly.id : plans[plans.length - 1]?.id;
    }, [plans]);

    const scrollToPlans = () => {
        if (plans.length > 0) {
            document.getElementById('membership-plans')?.scrollIntoView({ behavior: 'smooth' });
        } else {
            navigate(joinPath);
        }
    };

    const unitOf = (plan: HomePlanCard) =>
        plan.days !== null ? (plan.days === 1 ? 'day' : 'days') : plan.months === 1 ? 'month' : 'months';
    const joinFor = (plan: HomePlanCard) =>
        navigate(joinPath === '/join' ? `/join?plan=${encodeURIComponent(plan.id)}` : joinPath);
    const hours = openingHours?.morningHours && openingHours?.eveningHours
        ? `${openingHours.morningHours} · ${openingHours.eveningHours}`
        : null;

    const homePhotos = (homeMedia || []).filter((m) => m.type === 'image').slice(0, 6)
        .map((m) => applyCloudinaryTransform(m.url, 'w_900,c_limit,q_auto,f_auto'));
    const heroPhoto = homePhotos[0] || '/images/hero-athlete.jpg';
    const floorPhoto = homePhotos[1] || '/images/showcase-athlete.jpg';
    const facts = [brand.city, foundedYear ? `Since ${foundedYear}` : null, hours ? `${openingHours?.days || 'Open daily'} · ${hours}` : null].filter(Boolean) as string[];
    const mapsUrl = brand.address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${brand.name} ${brand.address}`)}` : null;
    const BTN = 'press-effect inline-flex min-h-12 items-center justify-center gap-2 rounded-[10px] px-6 text-[15.5px] font-semibold transition-colors';
    const PRIMARY = `${BTN} bg-brand-500 text-brand-contrast hover:bg-brand-hover`;
    const QUIET = `${BTN} border border-[rgb(var(--surface-300))] bg-white text-slate-900 hover:border-[rgb(var(--surface-400))] hover:bg-[rgb(var(--surface-50))]`;
    const H2 = 'font-display text-[clamp(34px,4.4vw,64px)] leading-[.98] text-slate-900';

    return (
        <div className="min-h-screen bg-[rgb(var(--paper))] text-slate-900">
            {/* Opening: the gym's own photo bleeds off the left edge; its name sits at eye level beside it */}
            <section className="pt-[64px] sm:pt-[72px]">
                <div className="mx-auto grid max-w-[1440px] gap-8 px-4 pb-14 pt-4 sm:px-6 lg:min-h-[calc(100svh-72px)] lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:items-center lg:gap-16 lg:pb-10 lg:pl-6 lg:pr-14 xl:pr-20">
                    <div className="relative aspect-[4/5] max-h-[62svh] w-full overflow-hidden rounded-[22px] bg-[rgb(var(--surface-100))] sm:aspect-[5/4] lg:aspect-auto lg:h-[calc(100svh-72px-48px)] lg:max-h-[860px]">
                        <img src={heroPhoto} alt={`Training at ${brand.name}`} decoding="async" {...{ fetchpriority: 'high' }}
                            className="absolute inset-0 h-full w-full object-cover object-[50%_42%]" />
                    </div>
                    <div className="px-1 sm:px-4 lg:px-0">
                        <h1 className="hero-rise hero-rise-1 font-display text-[clamp(60px,17vw,96px)] font-[560] leading-[.9] [font-stretch:72%] [overflow-wrap:anywhere] lg:text-[clamp(84px,8.4vw,150px)]">
                            {brand.name}
                        </h1>
                        <p className="hero-rise hero-rise-2 mt-6 max-w-[36ch] text-[clamp(17px,1.35vw,21px)] leading-[1.45] text-slate-600">
                            {brand.tagline || 'A strength gym with a full free-weights floor and coaches who know your name.'}
                        </p>
                        <div className="hero-rise hero-rise-3 mt-8 flex flex-wrap items-center gap-3">
                            <button type="button" onClick={() => navigate(joinPath)} className={PRIMARY}>
                                Join now
                                <ArrowRight size={17} aria-hidden="true" />
                            </button>
                            <button type="button" onClick={scrollToPlans} className={QUIET}>
                                {plans.length > 0 ? 'See plans' : 'Book a visit'}
                            </button>
                        </div>
                        {facts.length > 0 && (
                            <p className="hero-rise hero-rise-3 mt-10 border-t border-[rgb(var(--surface-200))] pt-4 text-[14.5px] tabular-nums text-slate-500">{facts.join('  ·  ')}</p>
                        )}
                    </div>
                </div>
            </section>

            {/* Plans: one row per plan, compared at one scale */}
            {(plans.length > 0 || loadingPlans) && (
                <section id="membership-plans" className="scroll-mt-20 px-5 py-20 sm:px-10 lg:px-14 lg:py-28 xl:px-20">
                    <div className="mx-auto max-w-6xl">
                        <div className="grid gap-4 lg:grid-cols-[5fr_7fr] lg:items-end">
                            <h2 className={H2}>Plans</h2>
                            <p className="max-w-[46ch] text-[17px] leading-relaxed text-slate-600 lg:justify-self-end">
                                Every plan includes the full training floor, floor coaching and the member app. Longer plans cost less per month.
                            </p>
                        </div>
                        <ul className="mt-12 divide-y divide-[rgb(var(--surface-200))] overflow-hidden rounded-[18px] border border-[rgb(var(--surface-200))] bg-white">
                            {loadingPlans && plans.length === 0
                                ? [0, 1, 2, 3].map((n) => (
                                    <li key={n} className="flex items-center gap-6 px-5 py-6 sm:px-8"><div className="h-6 w-28 skeleton" /><div className="ml-auto h-6 w-24 skeleton" /></li>
                                ))
                                : plans.map((plan) => {
                                    const isFeatured = plan.id === featuredPlanId && plans.length > 1;
                                    const perMonth = Math.round(plan.price / Math.max(1, plan.months));
                                    return (
                                        <li key={plan.id} className={`grid grid-cols-[1fr_auto] items-center gap-x-6 gap-y-4 px-5 py-6 sm:grid-cols-[1.2fr_1fr_auto] sm:px-8 ${isFeatured ? 'bg-brand-500/[0.06]' : ''}`}>
                                            <div>
                                                <h3 className="flex flex-wrap items-center gap-2.5 text-[19px] font-semibold text-slate-900">
                                                    {plan.name}
                                                    {isFeatured && <span className="woven-tab is-dye">Best value</span>}
                                                    {plan.offerName && <span className="woven-tab"><Sparkles size={12} aria-hidden="true" />{plan.offerName}</span>}
                                                </h3>
                                                {plan.days !== null && <p className="mt-1 text-[14px] text-slate-500">{`${plan.days} ${unitOf(plan)} of access`}</p>}
                                            </div>
                                            <p className="text-right sm:text-left">
                                                <span className="font-numeral text-[30px] leading-none text-slate-900">₹{plan.price.toLocaleString('en-IN')}</span>
                                                {plan.originalPrice && <span className="ml-2 text-[14px] tabular-nums text-slate-400 line-through">₹{plan.originalPrice.toLocaleString('en-IN')}</span>}
                                                <span className="mt-1 block text-[13.5px] tabular-nums text-slate-500">
                                                    {plan.days === null && plan.months > 1 ? `₹${perMonth.toLocaleString('en-IN')} a month` : '\u00a0'}
                                                </span>
                                            </p>
                                            <button type="button" onClick={() => joinFor(plan)} aria-label={`Join with the ${plan.name} plan`}
                                                className={`col-span-2 sm:col-span-1 ${isFeatured ? PRIMARY : QUIET} !min-h-11 !px-5 !text-[15px]`}>
                                                Choose
                                            </button>
                                        </li>
                                    );
                                })}
                        </ul>
                    </div>
                </section>
            )}

            {/* The floor: one complete photo, all four edges, with what is on it */}
            <section className="bg-white px-5 py-20 sm:px-10 lg:px-14 lg:py-28 xl:px-20">
                <div className={`mx-auto grid max-w-6xl gap-10 lg:grid-cols-[7fr_5fr] lg:gap-16`}>
                    <figure>
                        <img src={floorPhoto} alt={`The training floor at ${brand.name}`} decoding="async" className="aspect-[4/3] w-full rounded-[18px] object-cover" />
                    </figure>
                    <div className="flex flex-col justify-center">
                        <h2 className={H2}>The floor</h2>
                        <p className="mt-5 max-w-[40ch] text-[17px] leading-relaxed text-slate-600">
                            Racks, free weights and conditioning space, with a coach on the floor while you train.
                        </p>
                        <dl className="mt-8 divide-y divide-[rgb(var(--surface-200))] border-y border-[rgb(var(--surface-200))]">
                            {[
                                { Icon: Dumbbell, t: 'Strength', d: 'Racks, plate-loaded machines and a full dumbbell run.' },
                                { Icon: Users, t: 'Coaching', d: 'Trainers on the floor for technique and your plan.' },
                                { Icon: QrCode, t: 'Member app', d: 'Check in with a QR code, see visits, plans and diet charts.' },
                            ].map(({ Icon, t, d }) => (
                                <div key={t} className="flex gap-4 py-4">
                                    <Icon size={20} strokeWidth={1.75} aria-hidden="true" className="mt-0.5 shrink-0 text-brand-600" />
                                    <div><dt className="text-[16px] font-semibold">{t}</dt><dd className="mt-0.5 text-[15px] leading-relaxed text-slate-600">{d}</dd></div>
                                </div>
                            ))}
                        </dl>
                    </div>
                </div>
            </section>

            {/* Joining: what happens, in the order it happens */}
            <section className="px-5 py-20 sm:px-10 lg:px-14 lg:py-28 xl:px-20">
                <div className="mx-auto max-w-6xl">
                    <h2 className={H2}>Joining takes two minutes</h2>
                    <ol className="mt-12 grid gap-px overflow-hidden rounded-[18px] border border-[rgb(var(--surface-200))] bg-[rgb(var(--surface-200))] md:grid-cols-3">
                        {[
                            { t: 'Fill in the form', d: 'Pick a plan and tell us who you are. Add a photo so the desk knows you.' },
                            { t: 'Pay your way', d: 'Pay at the front desk, or online if the gym takes it. The desk confirms your membership.' },
                            { t: 'Check in with your phone', d: 'Open the member app and scan the code at the door. Your visits count themselves.' },
                        ].map((s, i) => (
                            <li key={s.t} className="bg-white p-6 sm:p-8">
                                <span aria-hidden="true" className="font-numeral text-[44px] leading-none text-brand-500">{i + 1}</span>
                                <h3 className="mt-6 text-[19px] font-semibold">{s.t}</h3>
                                <p className="mt-2 text-[15px] leading-relaxed text-slate-600">{s.d}</p>
                            </li>
                        ))}
                    </ol>
                    <button type="button" onClick={() => navigate(joinPath)} className={`${PRIMARY} mt-10`}>
                        Start the form <ArrowRight size={17} aria-hidden="true" />
                    </button>
                </div>
            </section>

            {/* The member app: what a member carries, shown as a sample */}
            <section className="bg-white px-5 py-20 sm:px-10 lg:px-14 lg:py-28 xl:px-20">
                <div className="mx-auto grid max-w-6xl items-center gap-12 lg:grid-cols-2">
                    <div>
                        <h2 className={H2}>Your pass lives on your phone</h2>
                        <p className="mt-5 max-w-[42ch] text-[17px] leading-relaxed text-slate-600">
                            Days left, visits this month and your coach’s plans, all in one app you install from this website. No card to forget.
                        </p>
                        <button type="button" onClick={() => navigate('/member')} className={`${QUIET} mt-8`}>
                            Open the member app <ArrowUpRight size={17} aria-hidden="true" />
                        </button>
                    </div>
                    <figure className="mx-auto w-full max-w-[360px]">
                        <div className="rounded-[24px] border border-[rgb(var(--surface-200))] bg-[rgb(var(--paper))] p-3 shadow-[var(--sh-xl)]">
                            <div className="rounded-[16px] bg-brand-500 p-5 text-brand-contrast">
                                <p className="flex items-center justify-between text-[13px] font-semibold"><span>{brand.name}</span><span className="opacity-80">Active</span></p>
                                <p className="mt-8 text-[20px] font-semibold">Your name</p>
                                <p className="text-[13.5px] opacity-80">3 months</p>
                            </div>
                            <div className="px-3 pb-3 pt-5">
                                <p className="flex items-baseline gap-2"><span className="font-numeral text-[72px] leading-[.85]">87</span><span className="text-[16px] font-semibold text-slate-600">days left</span></p>
                                <p className="mt-5 flex justify-between border-t border-[rgb(var(--surface-200))] pt-3 text-[13.5px]"><span className="text-slate-500">Visits this month</span><span className="font-semibold tabular-nums">14</span></p>
                            </div>
                        </div>
                        <figcaption className="mt-3 text-center text-[13px] text-slate-500">Sample pass</figcaption>
                    </figure>
                </div>
            </section>

            {/* Hours and where */}
            {(hours || brand.address || brand.phone) && (
                <section className="px-5 py-20 sm:px-10 lg:px-14 lg:py-28 xl:px-20">
                    <div className="mx-auto grid max-w-6xl gap-10 lg:grid-cols-[5fr_7fr]">
                        <h2 className={H2}>Hours and where</h2>
                        <dl className={`grid gap-px overflow-hidden rounded-[18px] border border-[rgb(var(--surface-200))] bg-[rgb(var(--surface-200))] ${hours && brand.phone ? 'sm:grid-cols-2' : ''}`}>
                            {hours && (
                                <div className="bg-white p-6"><dt className="text-[14px] text-slate-500">{openingHours?.days || 'Open daily'}</dt><dd className="mt-2 text-[18px] font-semibold tabular-nums">{hours}</dd></div>
                            )}
                            {brand.phone && (
                                <div className="bg-white p-6"><dt className="text-[14px] text-slate-500">Front desk</dt><dd className="mt-2"><a href={`tel:${brand.phone}`} className="text-[18px] font-semibold tabular-nums underline decoration-[rgb(var(--surface-300))] underline-offset-4 hover:decoration-current">{brand.phone}</a></dd></div>
                            )}
                            {brand.address && (
                                <div className="bg-white p-6 sm:col-span-2"><dt className="text-[14px] text-slate-500">Address</dt><dd className="mt-2 whitespace-pre-line text-[17px] leading-relaxed">{brand.address}</dd>
                                    {mapsUrl && <a href={mapsUrl} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center gap-1.5 text-[15px] font-semibold text-brand-600 hover:underline">Open in Maps <ArrowUpRight size={15} aria-hidden="true" /></a>}
                                </div>
                            )}
                        </dl>
                    </div>
                </section>
            )}

            {/* The gym's own photos, when it has some */}
            {homePhotos.length > 2 && (
                <section aria-label={`Photos of ${brand.name}`} className="bg-white py-20 lg:py-28">
                    <div className="flex snap-x snap-mandatory gap-4 overflow-x-auto px-5 pb-2 sm:px-10 lg:px-14 xl:px-20">
                        {homePhotos.slice(2).map((src, i) => (
                            <img key={src} src={src} alt={`${brand.name}, photo ${i + 1}`} loading="lazy" decoding="async" className="aspect-[4/5] w-[72vw] max-w-[380px] shrink-0 snap-start rounded-[18px] object-cover" />
                        ))}
                    </div>
                    <div className="mt-8 px-5 sm:px-10 lg:px-14 xl:px-20">
                        <button type="button" onClick={() => navigate('/gallery')} className={QUIET}>All photos <ArrowUpRight size={17} aria-hidden="true" /></button>
                    </div>
                </section>
            )}

            {/* Visit */}
            <section className="px-5 pb-24 pt-20 sm:px-10 lg:px-14 lg:pb-32 lg:pt-28 xl:px-20">
                <div className={`mx-auto max-w-6xl rounded-[28px] bg-brand-500 px-6 py-14 text-brand-contrast sm:px-12 sm:py-20`}>
                    <h2 className="font-display max-w-[14ch] text-[clamp(40px,6vw,88px)] font-[560] leading-[.95] [font-stretch:75%]">Come and see the floor.</h2>
                    <p className="mt-5 max-w-[44ch] text-[17px] leading-relaxed opacity-90">Join online now, or ask the desk for a walk around first.</p>
                    <div className="mt-9 flex flex-wrap gap-3">
                        <button type="button" onClick={() => navigate(joinPath)} className={`${BTN} bg-white text-slate-900 hover:bg-slate-50`}>Join now <ArrowRight size={17} aria-hidden="true" /></button>
                        <button type="button" onClick={() => navigate('/contact')} className={`${BTN} border border-brand-contrast/40 text-brand-contrast hover:border-brand-contrast`}>Book a visit</button>
                    </div>
                </div>
            </section>

            <OfferDialog />
        </div>
    );
}
