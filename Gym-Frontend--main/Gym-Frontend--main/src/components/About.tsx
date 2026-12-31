import { useState, useEffect, useMemo, useRef } from 'react';
import SitePhoto from './website/SitePhoto';
import { nameFromPhotoUrl, telHref } from './website/siteData';
import { Link, useNavigate } from 'react-router-dom';
import { useJoinPath } from '../hooks/useFeatures';
import { Play, ArrowRight } from 'lucide-react';
import { useGymInfoStore } from '../store/useGymInfoStore';
import { useGalleryStore } from '../store/useGalleryStore';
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
            className="relative h-full min-h-[320px] w-full overflow-hidden rounded-[16px] border border-slate-200 bg-white"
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
                    <span className="text-[17px] font-semibold">
                        Watch the gym tour
                    </span>
                    <span className="text-xs text-slate-600">
                        {conserve ? 'Paused to save data. Tap to play.' : 'Tap to play'}
                    </span>
                </button>
            )}
        </div>
    );
}

export default function About() {
    const navigate = useNavigate();
    const gymInfo = useGymInfoStore((s) => s.gymInfo);
    const fetchGymInfo = useGymInfoStore((s) => s.fetchGymInfo);
    const ownerMedia = useGalleryStore((s) => s.mediaByFolder['about-owner']);
    const trainerMedia = useGalleryStore((s) => s.mediaByFolder['about-trainer']);
    const homeMedia = useGalleryStore((s) => s.mediaByFolder['home']);
    const galleryMedia = useGalleryStore((s) => s.mediaByFolder['gallery-images']);
    const trainerLoading = useGalleryStore((s) => Boolean(s.loadingByFolder['about-trainer']));
    const fetchMedia = useGalleryStore((s) => s.fetchMedia);
    const [ownerLoaded, setOwnerLoaded] = useState(Boolean(ownerMedia));

    const ownerImage = useMemo(() => {
        const img = ownerMedia?.find((m) => m.type === 'image');
        return img ? applyCloudinaryTransform(img.url, 'w_800,c_limit,q_auto,f_auto') : null;
    }, [ownerMedia]);

    const trainers = useMemo(
        () =>
            (trainerMedia || [])
                .filter((m) => m.type === 'image')
                .map((m) => ({ id: m._id, src: applyCloudinaryTransform(m.url, 'w_600,h_800,c_fill,g_face,q_auto,f_auto'), name: nameFromPhotoUrl(m.url) })),
        [trainerMedia]
    );

    // The gym's own photo of the floor, when it has one (never a stock picture)
    const floorPhoto = useMemo(() => {
        const img = (homeMedia || []).find((m) => m.type === 'image') || (galleryMedia || []).find((m) => m.type === 'image');
        return img ? applyCloudinaryTransform(img.url, 'w_1200,c_limit,q_auto,f_auto') : null;
    }, [homeMedia, galleryMedia]);

    useSEO({ canonicalPath: '/about' });

    useEffect(() => {
        fetchGymInfo();
        fetchMedia('about-owner').finally(() => setOwnerLoaded(true));
        fetchMedia('about-trainer');
        fetchMedia('home');
        fetchMedia('gallery-images');
    }, [fetchGymInfo, fetchMedia]);

    const ownerSrc = ownerImage || (ownerLoaded ? OWNER_PHOTO_FALLBACK || null : null);
    const brand = useBrand();
    const joinPath = useJoinPath();
    const tel = telHref(brand.phone);

    // Only what the gym itself states: no invented founding year, member counts or credentials
    const foundedYear = gymInfo?.foundedYear || null;
    const yearsOpen = foundedYear ? Math.max(1, new Date().getFullYear() - foundedYear) : 0;
    const facts = [
        foundedYear ? { b: `Since ${foundedYear}`, s: `${yearsOpen} ${yearsOpen === 1 ? 'year' : 'years'} open` } : null,
        trainers.length ? { b: `${trainers.length} ${trainers.length === 1 ? 'coach' : 'coaches'}`, s: 'On the floor' } : null,
        brand.city ? { b: brand.city, s: brand.address ? brand.address.split('\n')[0] : 'Where we are' } : null,
    ].filter(Boolean) as { b: string; s: string }[];
    const story = brand.aboutStory || `${brand.name} is a gym${brand.city ? ` in ${brand.city}` : ''}. Come in, look around the floor and ask the desk anything about plans and coaching.`;
    const media = TOUR_VIDEO_URL ? 'video' : floorPhoto ? 'photo' : null;

    return (
        <div className="bg-[rgb(var(--paper))] pb-20 pt-10 text-slate-900 sm:pt-14">
            <div className="site-wrap">
                <header className="max-w-3xl enter">
                    <h1 className="site-h1">About {brand.name}</h1>
                    {foundedYear && <p className="mt-3 text-[16px] text-slate-600">Training people{brand.city ? ` in ${brand.city}` : ''} since {foundedYear}.</p>}
                </header>

                <div className={`mt-8 grid gap-5 ${media ? 'lg:grid-cols-[5fr_7fr]' : 'max-w-3xl'}`}>
                    <div className="site-card flex flex-col justify-between gap-6 p-6 sm:p-8">
                        <div>
                            <h2 className="text-[20px] font-semibold">Our story</h2>
                            <p className="mt-2 whitespace-pre-line text-[16px] leading-relaxed text-slate-600">{story}</p>
                        </div>
                        <div className="flex flex-wrap gap-2.5">
                            <button type="button" onClick={() => navigate(joinPath)} className="site-btn site-btn-primary">
                                {joinPath === '/join' ? 'Join now' : 'Visit us'} <ArrowRight size={16} aria-hidden="true" />
                            </button>
                            {tel ? <a href={tel} className="site-btn site-btn-line">Call the desk</a> : <Link to="/contact" className="site-btn site-btn-line">Contact us</Link>}
                        </div>
                    </div>
                    {media === 'video' && <TourVideo src={TOUR_VIDEO_URL} gymName={brand.fullName} />}
                    {media === 'photo' && floorPhoto && (
                        <figure className="min-h-[300px] overflow-hidden rounded-[16px] bg-slate-200">
                            <SitePhoto src={floorPhoto} alt={`The training floor at ${brand.name}`} width={1200} height={800} priority className="h-full w-full object-cover" />
                        </figure>
                    )}
                </div>

                {facts.length > 1 && (
                    <div className={`site-facts n-${facts.length} mt-5`} style={{ ['--n' as string]: facts.length }}>
                        {facts.map((f) => (
                            <div key={f.b}><b className="block text-[17px] font-semibold">{f.b}</b><span className="text-[13px] text-slate-500">{f.s}</span></div>
                        ))}
                    </div>
                )}

                {(ownerSrc || brand.ownerName) && (
                    <section aria-labelledby="owner-h" className="site-card mt-14 flex flex-col overflow-hidden sm:flex-row">
                        {ownerSrc && (
                            <div className="aspect-[4/3] bg-slate-100 sm:aspect-auto sm:w-[300px] sm:shrink-0">
                                <SitePhoto src={ownerSrc} alt={`${brand.ownerName || 'Owner'}, owner of ${brand.fullName}`} width={800} height={900} className="h-full w-full object-cover object-top" />
                            </div>
                        )}
                        <div className="flex flex-col justify-center p-6 sm:p-8">
                            <h2 id="owner-h" className="text-[24px] font-bold tracking-[-0.02em]">{brand.ownerName || `The owner of ${brand.name}`}</h2>
                            <p className="mt-1 text-[15px] text-slate-500">Owner, {brand.name}</p>
                        </div>
                    </section>
                )}

                {(trainers.length > 0 || trainerLoading) && (
                    <section aria-labelledby="coaches-h" className="mt-14">
                        <h2 id="coaches-h" className="site-h2">Coaches and trainers</h2>
                        <p className="site-sub">The people you will train with at {brand.name}.</p>
                        <div className="mt-8 grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4">
                            {trainers.length === 0
                                ? [0, 1, 2, 3].map((n) => <div key={n} className="skeleton aspect-[3/4] !rounded-[16px]" aria-hidden="true" />)
                                : trainers.map((t, index) => (
                                    <figure key={t.id || index} className="overflow-hidden rounded-[16px] border border-slate-200 bg-white">
                                        <div className="aspect-[3/4] bg-slate-100">
                                            <SitePhoto src={t.src} alt={t.name || `Coach ${index + 1} at ${brand.name}`} width={600} height={800} className="h-full w-full object-cover object-top" />
                                        </div>
                                        {t.name && <figcaption className="truncate px-4 py-3 text-[15px] font-semibold" title={t.name}>{t.name}</figcaption>}
                                    </figure>
                                ))}
                        </div>
                    </section>
                )}
            </div>
        </div>
    );
}
