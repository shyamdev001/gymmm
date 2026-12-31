import { useState, useEffect } from 'react';
import { NavLink, Link, useNavigate, useLocation } from 'react-router-dom';
import { Gift, Menu, X, Phone, MapPin, ChevronRight } from 'lucide-react';
import { useUIStore } from '../store/useUIStore';
import { useBrand } from '../hooks/useBrand';
import { useFeatures } from '../hooks/useFeatures';
import { useSiteHours } from './website/useSiteHours';
import { initialsOf, mapsHref, phoneLabel, telHref } from './website/siteData';

const prefetchedRoutes = new Set<string>();

const prefetchRouteChunk = (path: string) => {
    if (prefetchedRoutes.has(path)) return;
    prefetchedRoutes.add(path);
    switch (path) {
        case '/':
            void import('./Home');
            break;
        case '/about':
            void import('./About');
            break;
        case '/gallery':
            void import('./Gallery');
            break;
        case '/store':
            void import('./StorePage');
            break;
        case '/contact':
            void import('./Contact');
            break;
        case '/join':
            void import('./RegistrationForm');
            break;
    }
};

/** Pages where phones get the sticky Call / Join bar (not on forms, payment or the store's own cart) */
const CTA_PAGES = new Set(['/', '/about', '/gallery', '/contact']);

export default function WebsiteNavbar() {
    const [isOpen, setIsOpen] = useState(false);
    const navigate = useNavigate();
    const location = useLocation();

    const hasSeenOffer = useUIStore((state) => state.hasSeenOffer);
    const setHasSeenOffer = useUIStore((state) => state.setHasSeenOffer);
    const requestOfferOpen = useUIStore((state) => state.requestOfferOpen);

    const brand = useBrand();
    const features = useFeatures();
    const hours = useSiteHours();
    const joinPath = features.onlineJoin ? '/join' : '/contact';
    const joinLabel = features.onlineJoin ? 'Join now' : 'Visit us';
    const tel = telHref(brand.phone);
    const showCta = CTA_PAGES.has(location.pathname);

    // Warm primary public route chunks after initial mount so transitions run immediately
    useEffect(() => {
        const timer = window.setTimeout(() => {
            ['/', '/about', '/gallery', '/store', '/contact', '/join'].forEach(prefetchRouteChunk);
        }, 1200);
        return () => window.clearTimeout(timer);
    }, []);

    // The menu closes when the page changes, and with Escape
    useEffect(() => { setIsOpen(false); }, [location.pathname]);
    useEffect(() => {
        if (!isOpen) return;
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setIsOpen(false); };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [isOpen]);

    // Room at the bottom of the page for the phone's sticky bar
    useEffect(() => {
        document.body.classList.toggle('has-site-cta', showCta);
        return () => document.body.classList.remove('has-site-cta');
    }, [showCta]);

    const navLinks = [
        { name: 'Home', path: '/' },
        { name: 'About', path: '/about' },
        { name: 'Gallery', path: '/gallery' },
        ...(features.store ? [{ name: 'Store', path: '/store' }] : []),
        { name: 'Contact', path: '/contact' },
    ];

    const place = brand.address ? brand.address.split('\n')[0] : brand.city;
    const maps = mapsHref(brand.name, brand.address);
    const showTopbar = Boolean(place || hours.status || hours.summary || brand.phone);

    return (
        <>
            {showTopbar && (
                <div className="site-topbar">
                    <div className="site-wrap flex h-9 items-center justify-between gap-4">
                        <span className="hidden min-w-0 items-center gap-1.5 sm:inline-flex">
                            {place && (
                                maps
                                    ? <a href={maps} target="_blank" rel="noopener noreferrer" className="inline-flex min-w-0 items-center gap-1.5"><MapPin size={13} aria-hidden="true" className="shrink-0" /><span className="truncate">{place}</span></a>
                                    : <><MapPin size={13} aria-hidden="true" className="shrink-0" /><span className="truncate">{place}</span></>
                            )}
                        </span>
                        <span className="flex min-w-0 items-center gap-2 tabular-nums">
                            {hours.status ? (
                                <span className="truncate">
                                    <span className={hours.status.open ? 'site-open' : 'site-closed'}>
                                        <span aria-hidden="true">● </span>{hours.status.label}
                                    </span>
                                    {hours.status.detail && <> · {hours.status.detail}</>}
                                </span>
                            ) : hours.summary ? (
                                <span className="truncate">{hours.summary}</span>
                            ) : null}
                            {tel && (
                                <a href={tel} className={`inline-flex shrink-0 items-center gap-1.5 ${hours.status || hours.summary ? 'border-l border-white/15 pl-2' : ''}`}>
                                    <Phone size={12} aria-hidden="true" />{phoneLabel(brand.phone)}
                                </a>
                            )}
                        </span>
                    </div>
                </div>
            )}

            <header className="site-nav">
                <div className="site-wrap flex h-16 items-center gap-6 md:h-[68px]">
                    <Link
                        to="/"
                        onMouseEnter={() => prefetchRouteChunk('/')}
                        className="flex min-h-11 min-w-0 items-center gap-2.5 rounded-lg text-[18px] font-bold tracking-[-0.01em] text-slate-900"
                        aria-label={`${brand.fullName} home`}
                        title={brand.fullName}
                    >
                        {brand.logoUrl ? (
                            <img src={brand.logoUrl} alt="" width={36} height={36} className="h-9 w-9 shrink-0 rounded-[9px] object-contain" />
                        ) : (
                            <span aria-hidden="true" className="site-logo-mark">{initialsOf(brand.name)}</span>
                        )}
                        <span className="truncate">{brand.name}</span>
                    </Link>

                    <nav aria-label="Main" className="ml-auto hidden items-center gap-6 md:flex">
                        {navLinks.map((link) => (
                            <NavLink
                                key={link.name}
                                to={link.path}
                                end={link.path === '/'}
                                onMouseEnter={() => prefetchRouteChunk(link.path)}
                                onFocus={() => prefetchRouteChunk(link.path)}
                                className="site-navlink"
                            >
                                {link.name}
                            </NavLink>
                        ))}
                    </nav>

                    <div className="ml-auto flex shrink-0 items-center gap-3 md:ml-0">
                        <span className="hidden lg:inline-flex"><Link to="/member" className="site-navlink">Member login</Link></span>
                        <span className="hidden md:inline-flex">
                            <button
                                type="button"
                                onClick={() => navigate(joinPath)}
                                onMouseEnter={() => prefetchRouteChunk(joinPath)}
                                onFocus={() => prefetchRouteChunk(joinPath)}
                                className="site-btn site-btn-primary site-btn-sm"
                            >
                                {joinLabel}
                            </button>
                        </span>
                        <button
                            type="button"
                            className="-mr-2 grid h-11 w-11 place-items-center rounded-[10px] text-slate-800 hover:bg-slate-100 md:hidden"
                            onClick={() => setIsOpen(!isOpen)}
                            aria-label={isOpen ? 'Close menu' : 'Open menu'}
                            aria-expanded={isOpen}
                            aria-controls="mobile-nav-menu"
                        >
                            {isOpen ? <X size={22} aria-hidden="true" /> : <Menu size={22} aria-hidden="true" />}
                        </button>
                    </div>
                </div>

                {/* Phone menu: invisible when closed so its links leave the tab order and the screen reader */}
                <div
                    id="mobile-nav-menu"
                    className={`absolute inset-x-0 top-full border-b border-slate-200 bg-white shadow-[var(--sh-lg)] md:hidden ${isOpen ? 'visible' : 'pointer-events-none invisible'}`}
                >
                    <nav aria-label="Menu" className={`site-wrap pb-5 pt-1 ${isOpen ? 'enter' : ''}`}>
                        {navLinks.map((link) => (
                            <NavLink
                                key={link.name}
                                to={link.path}
                                end={link.path === '/'}
                                onTouchStart={() => prefetchRouteChunk(link.path)}
                                onClick={() => setIsOpen(false)}
                                className="site-drawer-link"
                            >
                                <span>{link.name}</span>
                                <ChevronRight size={18} aria-hidden="true" className="text-slate-400" />
                            </NavLink>
                        ))}
                        <NavLink to="/member" onClick={() => setIsOpen(false)} className="site-drawer-link">
                            <span>Member login</span>
                            <ChevronRight size={18} aria-hidden="true" className="text-slate-400" />
                        </NavLink>
                        <button
                            type="button"
                            onClick={() => { navigate(joinPath); setIsOpen(false); }}
                            onTouchStart={() => prefetchRouteChunk(joinPath)}
                            className="site-btn site-btn-primary mt-5 w-full"
                        >
                            {joinLabel}
                        </button>
                    </nav>
                </div>
            </header>

            {/* Phones: Call / Join always within thumb reach on the main pages */}
            {showCta && (
                <div className="site-sticky-cta" role="region" aria-label="Quick actions">
                    {tel ? (
                        <a href={tel} className="site-btn site-btn-line"><Phone size={16} aria-hidden="true" />Call</a>
                    ) : (
                        <Link to="/contact" className="site-btn site-btn-line">Contact</Link>
                    )}
                    <Link to={joinPath} className="site-btn site-btn-primary">{joinLabel}</Link>
                </div>
            )}

            {/* Reopen Special Offers Control: home page only, so it never covers checkout,
                payment or a photo viewer; kept under the navbar and dialogs */}
            {hasSeenOffer && location.pathname === '/' && (
                <div className="group fixed bottom-[84px] left-4 z-40 md:bottom-6 md:left-6">
                    <button
                        type="button"
                        onClick={() => {
                            setHasSeenOffer(false);
                            requestOfferOpen();
                        }}
                        aria-label="View Special Offers"
                        className="flex h-12 w-12 items-center justify-center rounded-full border border-slate-200 bg-white text-brand-600 shadow-[var(--sh-lg)] transition-colors hover:border-brand-500"
                    >
                        <Gift size={20} aria-hidden="true" />
                    </button>
                    <div className="pointer-events-none absolute left-full top-1/2 ml-3 -translate-y-1/2 whitespace-nowrap rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white opacity-0 transition-opacity group-hover:opacity-100">
                        View offers
                    </div>
                </div>
            )}
        </>
    );
}
