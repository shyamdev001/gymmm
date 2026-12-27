import { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { NavLink, useNavigate, useLocation } from 'react-router-dom';
import { Dumbbell, Gift, Menu, X, ArrowUpRight } from 'lucide-react';
import { useUIStore } from '../store/useUIStore';
import { useBrand } from '../hooks/useBrand';
import { useFeatures } from '../hooks/useFeatures';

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

export default function WebsiteNavbar() {
    const [isOpen, setIsOpen] = useState(false);
    const [isScrolled, setIsScrolled] = useState(false);
    const navigate = useNavigate();
    const location = useLocation();
    const isStorePage = location.pathname === '/store';

    const navContainerRef = useRef<HTMLDivElement>(null);
    const linkRefs = useRef<Record<string, HTMLAnchorElement | null>>({});
    const [indicator, setIndicator] = useState({ left: 0, width: 0, visible: false });

    const hasSeenOffer = useUIStore((state) => state.hasSeenOffer);
    const setHasSeenOffer = useUIStore((state) => state.setHasSeenOffer);
    const requestOfferOpen = useUIStore((state) => state.requestOfferOpen);

    useEffect(() => {
        let ticking = false;
        const handleScroll = () => {
            if (!ticking) {
                requestAnimationFrame(() => {
                    setIsScrolled(window.scrollY > 20);
                    ticking = false;
                });
                ticking = true;
            }
        };
        window.addEventListener('scroll', handleScroll, { passive: true });
        return () => window.removeEventListener('scroll', handleScroll);
    }, []);

    // Warm primary public route chunks after initial mount so transitions run immediately
    useEffect(() => {
        const timer = window.setTimeout(() => {
            ['/', '/about', '/gallery', '/store', '/contact', '/join'].forEach(prefetchRouteChunk);
        }, 1200);
        return () => window.clearTimeout(timer);
    }, []);

    useLayoutEffect(() => {
        const updateIndicator = () => {
            const container = navContainerRef.current;
            const activeEl = linkRefs.current[location.pathname];
            if (!container || !activeEl) {
                setIndicator((prev) => (prev.visible ? { ...prev, visible: false } : prev));
                return;
            }
            const cRect = container.getBoundingClientRect();
            const lRect = activeEl.getBoundingClientRect();
            setIndicator({
                left: lRect.left - cRect.left,
                width: lRect.width,
                visible: true,
            });
        };

        updateIndicator();
        window.addEventListener('resize', updateIndicator);
        return () => window.removeEventListener('resize', updateIndicator);
    }, [location.pathname]);

    const brand = useBrand();
    const features = useFeatures();
    const joinPath = features.onlineJoin ? '/join' : '/contact';

    const navLinks = [
        { name: 'Home', path: '/' },
        { name: 'About', path: '/about' },
        { name: 'Gallery', path: '/gallery' },
        ...(features.store ? [{ name: 'Store', path: '/store' }] : []),
        { name: 'Contact', path: '/contact' },
    ];

    return (
        <>
            <nav
                className={`fixed top-0 w-full z-50 bg-white transition-[padding] duration-300 ${isScrolled || isOpen || isStorePage ? 'py-3' : 'py-4'}`}
            >
                <div className="container mx-auto px-4 sm:px-6 max-w-7xl">
                    <div className="flex justify-between items-center gap-6">
                        {/* Condensed Wordmark */}
                        <button
                            type="button"
                            onClick={() => navigate('/')}
                            onMouseEnter={() => prefetchRouteChunk('/')}
                            className="flex items-center gap-2.5 group cursor-pointer select-none text-left focus:outline-none"
                            aria-label={`${brand.fullName} home`}
                            title={brand.fullName}
                        >
                            {brand.logoUrl ? (
                                <img src={brand.logoUrl} alt="" className="h-8 w-8 rounded-md object-contain shrink-0" />
                            ) : (
                                <span className="woven-tab is-dye !h-9 !w-9 !min-h-0 !justify-center !p-0 shrink-0">
                                    <Dumbbell size={17} aria-hidden="true" />
                                </span>
                            )}
                            <span className="text-[21px] font-[820] tracking-[-0.025em] [font-stretch:78%] text-slate-900 leading-none">
                                {brand.name}
                            </span>
                        </button>

                        {/* Minimal Centered Navigation with Gliding Underline */}
                        <div ref={navContainerRef} className="hidden md:flex items-center gap-7 relative">
                            {navLinks.map((link) => (
                                <NavLink
                                    key={link.name}
                                    to={link.path}
                                    ref={(el) => {
                                        linkRefs.current[link.path] = el;
                                    }}
                                    onMouseEnter={() => prefetchRouteChunk(link.path)}
                                    onFocus={() => prefetchRouteChunk(link.path)}
                                    className={({ isActive }) =>
                                        `relative py-1.5 text-[14px] font-semibold transition-colors ${isActive ? 'text-slate-900' : 'text-slate-600 hover:text-slate-900'
                                        }`
                                    }
                                >
                                    {link.name}
                                </NavLink>
                            ))}
                            <span
                                aria-hidden="true"
                                className="pointer-events-none absolute -bottom-0.5 h-[2px] bg-brand-500 transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
                                style={{
                                    left: indicator.left,
                                    width: indicator.width,
                                    opacity: indicator.visible ? 1 : 0,
                                }}
                            />
                        </div>

                        {/* Right Action Button */}
                        <div className="hidden md:flex items-center">
                            <button
                                type="button"
                                onClick={() => navigate(joinPath)}
                                onMouseEnter={() => prefetchRouteChunk(joinPath)}
                                onFocus={() => prefetchRouteChunk(joinPath)}
                                className="press-effect bg-brand-500 hover:bg-brand-hover text-brand-contrast px-5 min-h-10 rounded-[6px] font-bold text-[14px] shadow-[inset_0_-2px_0_rgb(0_0_0/.2)] transition-colors inline-flex items-center gap-1.5"
                            >
                                <span>{features.onlineJoin ? 'Join now' : 'Visit us'}</span>
                                <ArrowUpRight size={14} />
                            </button>
                        </div>

                        {/* Mobile Menu Toggle */}
                        <button
                            type="button"
                            className="md:hidden p-2 text-slate-700 hover:text-slate-900 transition-colors"
                            onClick={() => setIsOpen(!isOpen)}
                            aria-label="Toggle Menu"
                        >
                            {isOpen ? <X size={22} /> : <Menu size={22} />}
                        </button>
                    </div>
                </div>

                <span aria-hidden="true" className="reflective thin reflect-in absolute inset-x-0 -bottom-[6px]" />

                {/* Mobile Drawer */}
                <div
                    className={`md:hidden absolute inset-x-0 bg-white/[0.98] backdrop-blur-xl border-b border-slate-200 overflow-hidden transition-all duration-300 ${isOpen ? 'max-h-[540px] opacity-100' : 'max-h-0 opacity-0 pointer-events-none'
                        }`}
                >
                    <div className="flex flex-col px-6 py-5 divide-y divide-slate-200">
                        {navLinks.map((link) => (
                            <NavLink
                                key={link.name}
                                to={link.path}
                                onTouchStart={() => prefetchRouteChunk(link.path)}
                                onClick={() => setIsOpen(false)}
                                className={({ isActive }) =>
                                    `flex items-center justify-between py-3.5 text-[24px] font-[760] [font-stretch:78%] tracking-[-0.02em] transition-colors ${isActive ? 'text-brand-500' : 'text-slate-700 hover:text-slate-900'
                                    }`
                                }
                            >
                                <span>{link.name}</span>
                                <ArrowUpRight size={16} className="opacity-60" />
                            </NavLink>
                        ))}
                        <div className="pt-4">
                            <button
                                type="button"
                                onClick={() => {
                                    navigate(joinPath);
                                    setIsOpen(false);
                                }}
                                onTouchStart={() => prefetchRouteChunk(joinPath)}
                                className="w-full bg-brand-500 hover:bg-brand-hover text-brand-contrast py-3.5 rounded-[6px] font-bold text-[15px] text-center shadow-[inset_0_-2px_0_rgb(0_0_0/.2)] transition-colors"
                            >
                                {features.onlineJoin ? 'Apply for Membership' : 'Visit Us'}
                            </button>
                        </div>
                    </div>
                </div>
            </nav>

            {/* Reopen Special Offers Control */}
            {hasSeenOffer && (
                <div className="fixed bottom-6 left-6 z-[100] group">
                    <button
                        type="button"
                        onClick={() => {
                            setHasSeenOffer(false);
                            requestOfferOpen();
                            if (location.pathname !== '/') navigate('/');
                        }}
                        aria-label="View Special Offers"
                        className="bg-white border border-brand-500/60 hover:bg-brand-500 text-brand-400 hover:text-brand-contrast p-3.5 rounded-full shadow-xl transition-colors flex items-center justify-center"
                    >
                        <Gift size={20} />
                    </button>
                    <div className="pointer-events-none absolute left-full top-1/2 -translate-y-1/2 ml-3 px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-semibold text-slate-900 whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity shadow-lg">
                        View Special Offers
                    </div>
                </div>
            )}
        </>
    );
}
