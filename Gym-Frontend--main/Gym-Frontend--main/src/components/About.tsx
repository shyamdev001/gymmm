import { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useJoinPath } from '../hooks/useFeatures';
import { User as UserIcon, Play, ArrowRight } from 'lucide-react';
import { useGymInfoStore } from '../store/useGymInfoStore';
import { useGalleryStore } from '../store/useGalleryStore';
import { useScrollReveal } from '../hooks/useScrollReveal';
import { useSEO } from '../hooks/useSEO';
import { applyCloudinaryTransform } from '../utils/helpers';
import { useBrand } from '../hooks/useBrand';

// The tour video is ~16 MB: only load it once it's near the screen, and never auto-load it
// for visitors who asked to save data or reduce motion (they can still press play).
// Per-gym media. Unset → legacy local files; set to "" in .env to hide for a new gym.
const TOUR_VIDEO_URL = (import.meta.env.VITE_TOUR_VIDEO_URL as string | undefined) ?? ''; // each gym sets its own; none by default
const OWNER_PHOTO_FALLBACK = (import.meta.env.VITE_OWNER_PHOTO_URL as string | undefined) ?? ''; // each gym sets its own; none by default

function TourVideo({ src, gymName }: { src: string; gymName: string }) {
    const containerRef = useRef<HTMLDivElement>(null);
    const [load, setLoad] = useState(false);
    const conn = typeof navigator !== 'undefined' ? (navigator as any).connection : undefined;
    const conserve =
        Boolean(conn?.saveData) ||
        (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

    useEffect(() => {
        const el = containerRef.current;
        if (!el || conserve || load) return;
        const io = new IntersectionObserver(
            (entries) => {
                if (entries.some((e) => e.isIntersecting)) {
                    setLoad(true);
                    io.disconnect();
                }
            },
            { rootMargin: '200px' }
        );
        io.observe(el);
        return () => io.disconnect();
    }, [conserve, load]);

    return (
        <div
            ref={containerRef}
            className="relative rounded-xl border border-slate-200 w-full overflow-hidden h-[380px] sm:h-[420px] bg-white"
        >
            {load ? (
                <video
                    src={src}
                    className="w-full h-full object-cover"
                    autoPlay
                    muted
                    loop
                    playsInline
                    controls
                    preload="metadata"
                    title={`${gymName} facility tour and workout sessions`}
                />
            ) : (
                <button
                    type="button"
                    onClick={() => setLoad(true)}
                    aria-label={`Play ${gymName} facility tour video`}
                    className="w-full h-full flex flex-col items-center justify-center gap-3 bg-white hover:bg-slate-50 text-slate-900 transition-colors cursor-pointer focus:outline-none focus:ring-2 focus:ring-brand-500"
                >
                    <span className="w-14 h-14 rounded-full bg-brand-500 text-brand-contrast flex items-center justify-center">
                        <Play className="w-6 h-6 ml-0.5 fill-current" aria-hidden="true" />
                    </span>
                    <span className="font-display text-lg font-medium ">
                        Facility Walkthrough
                    </span>
                    <span className="text-xs text-slate-600">
                        {conserve ? 'Paused for data saver or reduced motion — click to play' : 'Click to load tour video'}
                    </span>
                </button>
            )}
        </div>
    );
}

function AnimatedStatValue({ target, suffix = '', active }: { target: number; suffix?: string; active: boolean }) {
    const [count, setCount] = useState(0);

    useEffect(() => {
        if (!active) return;
        const reduceMotion =
            typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        if (reduceMotion) {
            setCount(target);
            return;
        }
        let rafId = 0;
        const start = performance.now();
        const duration = 1100;
        const step = (now: number) => {
            const p = Math.min(1, (now - start) / duration);
            const eased = 1 - Math.pow(1 - p, 3);
            setCount(Math.round(target * eased));
            if (p < 1) {
                rafId = requestAnimationFrame(step);
            }
        };
        rafId = requestAnimationFrame(step);
        return () => cancelAnimationFrame(rafId);
    }, [active, target]);

    return (
        <>
            {count}
            {suffix}
        </>
    );
}

export default function About() {
    const navigate = useNavigate();
    const gymInfo = useGymInfoStore((s) => s.gymInfo);
    const fetchGymInfo = useGymInfoStore((s) => s.fetchGymInfo);
    const ownerMedia = useGalleryStore((s) => s.mediaByFolder['about-owner']);
    const trainerMedia = useGalleryStore((s) => s.mediaByFolder['about-trainer']);
    const fetchMedia = useGalleryStore((s) => s.fetchMedia);
    const [ownerLoaded, setOwnerLoaded] = useState(Boolean(ownerMedia));

    const ownerImage = useMemo(() => {
        const img = ownerMedia?.find((m) => m.type === 'image');
        return img ? applyCloudinaryTransform(img.url, 'w_800,c_limit,q_auto,f_auto') : null;
    }, [ownerMedia]);

    const trainerImages = useMemo(
        () =>
            (trainerMedia || [])
                .filter((m) => m.type === 'image')
                .map((m) => applyCloudinaryTransform(m.url, 'w_600,h_800,c_fill,q_auto,f_auto')),
        [trainerMedia]
    );

    const { ref: headerRef, isVisible: headerVisible } = useScrollReveal({ threshold: 0.2 });
    const { ref: contentRef, isVisible: contentVisible } = useScrollReveal();
    const { ref: teamRef, isVisible: teamVisible } = useScrollReveal();
    const { ref: statsRef, isVisible: statsVisible } = useScrollReveal({ threshold: 0.3 });

    useSEO({ canonicalPath: '/about' });

    useEffect(() => {
        fetchGymInfo();
        fetchMedia('about-owner').finally(() => setOwnerLoaded(true));
        fetchMedia('about-trainer');
    }, [fetchGymInfo, fetchMedia]);

    const ownerSrc = ownerImage || (ownerLoaded ? OWNER_PHOTO_FALLBACK || null : null);
    const brand = useBrand();
    const joinPath = useJoinPath();

    // Only what the gym itself states: no invented founding year, member counts or credentials
    const foundedYear = gymInfo?.foundedYear || null;
    const yearsExperience = foundedYear ? Math.max(1, new Date().getFullYear() - foundedYear) : 0;
    const clubStats = [
        ...(yearsExperience ? [{ target: yearsExperience, suffix: '+', label: yearsExperience === 1 ? 'Year open' : 'Years open' }] : []),
        ...(trainerImages.length ? [{ target: trainerImages.length, suffix: '', label: trainerImages.length === 1 ? 'Coach' : 'Coaches' }] : []),
    ];

    return (
        <div className="min-h-screen bg-[rgb(var(--paper))] text-slate-900 pt-28 pb-20">
            <div className="container mx-auto px-4 sm:px-6 max-w-7xl space-y-20">
                {/* Editorial Club Header */}
                <div
                    ref={headerRef}
                    className={`flex flex-col lg:flex-row lg:items-end justify-between gap-8 pb-12 border-b border-slate-200 reveal ${
                        headerVisible ? 'is-visible' : ''
                    }`}
                >
                    <div className="max-w-3xl">
                        <h1 className="font-display font-[850] [font-stretch:78%] tracking-[-0.03em] leading-[0.9] text-[2.75rem] sm:text-[4rem] lg:text-[4.6rem] text-slate-900">
                            Built around real
                            <span className="block">discipline and coaching.</span>
                        </h1>
                    </div>

                    <div className="max-w-sm space-y-4">
                        <p className="text-sm text-slate-600 leading-relaxed">
                            {foundedYear ? `Since ${foundedYear}, ` : ''}{foundedYear ? brand.name : `At ${brand.name}`}{foundedYear ? ' has focused' : ' the focus is'} on calibrated commercial equipment, clean floor spaces, and consistent coaching for measurable progress.
                        </p>
                        <button
                            type="button"
                            onClick={() => navigate(joinPath)}
                            className="press-effect bg-brand-500 hover:bg-brand-hover text-brand-contrast px-6 py-3 rounded-lg font-bold text-xs transition inline-flex items-center gap-2"
                        >
                            <span>Join the Club</span>
                            <ArrowRight size={15} />
                        </button>
                    </div>
                </div>

                {/* Story, Standard & Facility Tour Video */}
                <div ref={contentRef} className="grid lg:grid-cols-12 gap-6 items-stretch">
                    <div className="lg:col-span-5 flex flex-col gap-5">
                        <div
                            className={`leaf stitch flex-1 rounded-[6px] p-6 sm:p-7 flex flex-col justify-between reveal reveal-left ${
                                contentVisible ? 'is-visible' : ''
                            } reveal-delay-1`}
                        >
                            <div>
                                <h2 className="font-display text-2xl font-medium text-slate-900 mb-2 ">
                                    Our Story
                                </h2>
                                <p className="text-sm text-slate-600 leading-relaxed">
                                    {brand.aboutStory ||
                                        `Built for lifters and beginners who wanted an organized, well-maintained training space. ${brand.name} pairs pro-grade equipment with accountable coaching so progress stays measurable.`}
                                </p>
                            </div>
                        </div>

                        <div
                            className={`leaf stitch flex-1 rounded-[6px] p-6 sm:p-7 flex flex-col justify-between reveal reveal-left ${
                                contentVisible ? 'is-visible' : ''
                            } reveal-delay-2`}
                        >
                            <div>
                                <h2 className="font-display text-2xl font-medium text-slate-900 mb-2 ">
                                    Our Standard
                                </h2>
                                <p className="text-sm text-slate-600 leading-relaxed">
                                    Calibrated weights, hygienic recovery areas, and floor coaches ready to guide form and training structure every session.
                                </p>
                            </div>
                        </div>
                    </div>

                    <div
                        className={`lg:col-span-7 reveal reveal-right ${
                            contentVisible ? 'is-visible' : ''
                        } reveal-delay-1`}
                    >
                        {TOUR_VIDEO_URL ? <TourVideo src={TOUR_VIDEO_URL} gymName={brand.fullName} /> : (
                            <figure className="stitch h-full rounded-[6px] bg-[rgb(var(--heather))] p-2.5" style={{ ['--stitch-inset' as string]: '5px' }}>
                                <img src="/images/showcase-athlete.jpg" alt={`The training floor at ${brand.name}`} decoding="async" className="h-full min-h-[320px] w-full rounded-[3px] object-cover" />
                            </figure>
                        )}
                    </div>
                </div>

                {/* Leadership & Floor Coaches */}
                <div ref={teamRef} className="space-y-12">
                    <div
                        className={`flex flex-col md:flex-row md:items-end justify-between gap-4 reveal ${
                            teamVisible ? 'is-visible' : ''
                        }`}
                    >
                        <div>
                            <h2 className="font-display text-3xl sm:text-5xl font-[820] [font-stretch:78%] tracking-[-0.03em] leading-none text-slate-900">
                                Train with experienced coaches.
                            </h2>
                        </div>
                        <p className="text-sm text-slate-600 max-w-sm">
                            Dedicated leadership and floor trainers guiding technique, programming, and consistency.
                        </p>
                    </div>

                    {/* Founder Split Panel */}
                    <div
                        className={`rounded-xl bg-white border border-slate-200 overflow-hidden group flex flex-col md:flex-row items-stretch reveal ${
                            teamVisible ? 'is-visible' : ''
                        } reveal-delay-1`}
                    >
                        <div className="md:w-2/5 relative aspect-[784/1263] md:aspect-auto md:min-h-[340px] overflow-hidden bg-slate-50">
                            {ownerSrc ? (
                                <img
                                    src={ownerSrc}
                                    alt={`${brand.ownerName || 'Owner'}, owner of ${brand.fullName}`}
                                    loading="lazy"
                                    decoding="async"
                                    className="w-full h-full object-cover object-top transition-transform duration-700 ease-out group-hover:scale-[1.03]"
                                />
                            ) : (
                                <div className="w-full h-full bg-slate-100" aria-hidden="true" />
                            )}
                            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-white/75 via-transparent to-transparent md:bg-gradient-to-r md:from-transparent md:to-white/45" />
                        </div>
                        <div className="p-8 md:p-12 flex flex-col justify-center flex-1">
                            {brand.ownerName && (
                                <h3 className="font-display text-3xl sm:text-4xl font-medium tracking-[-0.03em] text-slate-900">
                                    {brand.ownerName}
                                </h3>
                            )}
                            <p className="mt-1 text-[15px] text-slate-600">Owner</p>
                        </div>
                    </div>

                    {/* Coaches Portrait Grid */}
                    <div>
                        <h3
                            className={`font-display text-2xl font-bold text-slate-900 mb-6 flex items-center gap-3 reveal ${
                                teamVisible ? 'is-visible' : ''
                            } reveal-delay-2`}
                        >
                            Floor Coaches &amp; Trainers
                        </h3>

                        {trainerImages.length > 0 ? (
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                                {trainerImages.map((imgUrl, index) => {
                                    let rawName = '';
                                    try {
                                        rawName = decodeURIComponent(imgUrl.split('/').pop()?.split('.')[0] || '');
                                    } catch {
                                        /* bad escape */
                                    }
                                    const words = rawName.replace(/[-_]+/g, ' ').trim();
                                    const looksLikeName =
                                        /^[a-z]+( [a-z]+){0,3}$/i.test(words) &&
                                        words.length <= 30 &&
                                        (words.includes(' ') || !/[bcdfghjklmnpqrstvwxz]{4,}/i.test(words));
                                    const formattedName = looksLikeName ? words : `Coach ${index + 1}`;

                                    return (
                                        <div
                                            key={index}
                                            className={`rounded-xl bg-white border border-slate-200 overflow-hidden group reveal ${
                                                teamVisible ? 'is-visible' : ''
                                            }`}
                                        >
                                            <div className="aspect-[3/4] overflow-hidden relative bg-slate-50">
                                                <img
                                                    src={imgUrl}
                                                    alt={formattedName}
                                                    className="w-full h-full object-cover object-top transition-transform duration-700 ease-out group-hover:scale-[1.03]"
                                                    loading="lazy"
                                                />
                                                <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-white via-white/25 to-transparent" />
                                                <div className="absolute bottom-0 inset-x-0 p-5">
                                                    <h4
                                                        className="font-display text-xl font-medium text-slate-900 truncate "
                                                        title={formattedName}
                                                    >
                                                        {formattedName}
                                                    </h4>
                                                    <p className="text-brand-400 text-[11px] font-semibold mt-0.5">
                                                        Strength &amp; Conditioning Coach
                                                    </p>
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        ) : (
                            <div className="rounded-xl bg-white border border-slate-200 p-10 text-center">
                                <UserIcon size={36} className="mx-auto mb-3 text-slate-500" />
                                <h4 className="font-display text-xl font-medium text-slate-700 ">
                                    Coaching Roster
                                </h4>
                                <p className="text-sm text-slate-500 mt-1">Ask at the front desk to meet the coaches.</p>
                            </div>
                        )}
                    </div>
                </div>

                {/* Club Figures Bar */}
                {clubStats.length > 0 && (
                <div
                    ref={statsRef}
                    className={`rounded-xl bg-white border border-slate-200 overflow-hidden reveal ${
                        statsVisible ? 'is-visible' : ''
                    }`}
                >
                    <div className="grid grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-200 text-center">
                        {clubStats.map((stat, i) => (
                            <div
                                key={i}
                                className={`p-7 sm:p-8 reveal ${statsVisible ? 'is-visible' : ''}`}
                                style={{ transitionDelay: `${i * 0.08}s` }}
                            >
                                <div className="font-display text-4xl sm:text-5xl font-medium text-brand-400 tabular-nums mb-1.5 ">
                                    <AnimatedStatValue target={stat.target} suffix={stat.suffix} active={statsVisible} />
                                </div>
                                <div className="text-xs font-semibold text-slate-600">
                                    {stat.label}
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
                )}
            </div>
        </div>
    );
}
