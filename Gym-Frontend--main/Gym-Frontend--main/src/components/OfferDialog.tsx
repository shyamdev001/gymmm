import React, { useState, useEffect, useRef } from 'react';
import { X, Gift, ArrowRight } from 'lucide-react';
import { useJoinPath } from '../hooks/useFeatures';
import { Link } from 'react-router-dom';

interface Offer {
    name: string;
    description: string;
    discountType: 'fixed' | 'percentage';
    discountValue: number;
    applicablePlans: string[];
    isActive: boolean;
    validUntil?: string;
}

import { useUIStore } from '../store/useUIStore';
import { useGymInfoStore } from '../store/useGymInfoStore';
import { getPlanLabel } from '../utils/helpers';

// Same offer = same name and end date; a new or extended offer gets shown again
const offerKey = (o: Offer) => `${o.name}|${o.validUntil || ''}`;

const OfferDialog: React.FC = () => {
    const joinPath = useJoinPath();
    const [isOpen, setIsOpen] = useState(false);
    const [offer, setOffer] = useState<Offer | null>(null);
    const [isVisible, setIsVisible] = useState(false);
    const setHasSeenOffer = useUIStore((state) => state.setHasSeenOffer);
    const clearOfferOpenRequest = useUIStore((state) => state.clearOfferOpenRequest);
    const setDismissedOfferKey = useUIStore((state) => state.setDismissedOfferKey);
    const offerOpenRequest = useUIStore((state) => state.offerOpenRequest);
    const { fetchOffers } = useGymInfoStore();
    const closeBtnRef = useRef<HTMLButtonElement>(null);
    const returnFocusRef = useRef<HTMLElement | null>(null);

    const open = () => {
        // Remember where focus was so closing puts it back
        returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setIsOpen(true);
        setTimeout(() => setIsVisible(true), 10);
    };

    // Move focus into the dialog once it's on screen
    useEffect(() => {
        if (isOpen) closeBtnRef.current?.focus();
    }, [isOpen]);

    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const loadOffer = async () => {
            try {
                const offers = await fetchOffers();
                // Skip expired offers (validUntil in the past) even if still flagged active
                const now = Date.now();
                const activeOffer = (offers || []).find((o: Offer) =>
                    o.isActive !== false && (!o.validUntil || new Date(o.validUntil).getTime() >= now));
                if (!activeOffer) {
                    setHasSeenOffer(false); // nothing to offer → no Gift button
                    return;
                }
                setOffer(activeOffer);

                if (offerKey(activeOffer) === useUIStore.getState().dismissedOfferKey) {
                    // Already closed this exact offer this session: don't pop it up again,
                    // just keep the Gift button available to reopen it
                    setHasSeenOffer(true);
                    return;
                }
                // Hide the Gift button while the dialog is about to show
                setHasSeenOffer(false);
                timer = setTimeout(open, 1500);
            } catch (error) {
                console.error('Failed to fetch offers', error);
            }
        };

        loadOffer();
        return () => { if (timer) clearTimeout(timer); };
    }, [setHasSeenOffer, fetchOffers]);

    // Navbar Gift button → reopen without reloading the page. Clear the request once handled,
    // or every later visit to the home page would pop the dialog open again.
    useEffect(() => {
        if (offerOpenRequest > 0 && offer) {
            clearOfferOpenRequest();
            open();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [offerOpenRequest, offer]);

    const handleClose = () => {
        setIsVisible(false);
        setTimeout(() => {
            setIsOpen(false);
            // Remember this offer was dismissed, and show the Gift button to reopen it
            if (offer) setDismissedOfferKey(offerKey(offer));
            setHasSeenOffer(true);
            const back = returnFocusRef.current;
            returnFocusRef.current = null;
            if (back && back.isConnected && back !== document.body) back.focus();
        }, 300);
    };

    // Escape closes it
    useEffect(() => {
        if (!isOpen) return;
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') handleClose(); };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, offer]);

    const [timeLeft, setTimeLeft] = useState<{
        days: number;
        hours: number;
        minutes: number;
        seconds: number;
    } | null>(null);

    useEffect(() => {
        const reduceMotion = typeof window.matchMedia === 'function'
            && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (isVisible && !reduceMotion) {
            // Dynamically import confetti only when modal is actually shown
            import('canvas-confetti').then(({ default: confetti }) => {
                const count = 200;
                const defaults = {
                    origin: { y: 0.7 }
                };

                function fire(particleRatio: number, opts: any) {
                    confetti({
                        ...defaults,
                        ...opts,
                        particleCount: Math.floor(count * particleRatio)
                    });
                }

                fire(0.25, {
                    spread: 26,
                    startVelocity: 55,
                });
                fire(0.2, {
                    spread: 60,
                });
                fire(0.35, {
                    spread: 100,
                    decay: 0.91,
                    scalar: 0.8
                });
                fire(0.1, {
                    spread: 120,
                    startVelocity: 25,
                    decay: 0.92,
                    scalar: 1.2
                });
                fire(0.1, {
                    spread: 120,
                    startVelocity: 45,
                });
            }).catch(() => {});
        }
    }, [isVisible]);

    useEffect(() => {
        if (offer?.validUntil) {
            const calculateTimeLeft = () => {
                const difference = +new Date(offer.validUntil!) - +new Date();

                if (difference > 0) {
                    return {
                        days: Math.floor(difference / (1000 * 60 * 60 * 24)),
                        hours: Math.floor((difference / (1000 * 60 * 60)) % 24),
                        minutes: Math.floor((difference / 1000 / 60) % 60),
                        seconds: Math.floor((difference / 1000) % 60),
                    };
                }
                return null;
            };

            // Initial calculation
            setTimeLeft(calculateTimeLeft());

            // Update every second
            const timer = setInterval(() => {
                const remaining = calculateTimeLeft();
                setTimeLeft(remaining);
                if (!remaining) clearInterval(timer);
            }, 1000);

            return () => clearInterval(timer);
        }
    }, [offer]);

    if (!offer || !isOpen) return null;

    const discountDisplay = offer.discountType === 'percentage'
        ? `${offer.discountValue}% off`
        : `₹${offer.discountValue} off`;

    return (
        <div className={`fixed inset-0 z-[110] flex items-center justify-center p-4 transition-opacity duration-300 ${isVisible ? 'opacity-100' : 'opacity-0'}`}>
            {/* Backdrop */}
            <div
                aria-hidden="true"
                className="modal-backdrop absolute inset-0"
                onClick={handleClose}
            />

            {/* Dialog Card */}
            <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="offer-dialog-title"
                className={`
                    modal-card w-full max-w-md overflow-hidden text-slate-900 transition-all duration-300 ease-out motion-reduce:transition-none
                    ${isVisible ? 'translate-y-0 opacity-100' : 'translate-y-2 opacity-0'}
                `}
            >
                <div className="flex items-center justify-between border-b border-slate-200 py-2 pl-6 pr-2">
                    <div className="flex items-center gap-2 text-slate-600">
                        <Gift className="h-4 w-4" aria-hidden="true" />
                        <span className="text-[13px] font-semibold">Offer</span>
                    </div>
                    <button
                        ref={closeBtnRef}
                        type="button"
                        onClick={handleClose}
                        aria-label="Close offer dialog"
                        className="grid h-11 w-11 place-items-center rounded-[10px] text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                    >
                        <X size={18} aria-hidden="true" />
                    </button>
                </div>

                {/* Content */}
                <div className="p-6 sm:p-7">
                    <h3 id="offer-dialog-title" className="text-[24px] font-bold tracking-[-0.02em]">
                        {offer.name}
                    </h3>

                    <div className="my-4 flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-slate-200 bg-slate-50 px-4 py-3.5">
                        <span className="font-numeral text-[30px] text-brand-700">
                            {discountDisplay}
                        </span>
                        <p className="text-[13px] text-slate-600">
                            Applicable on {(offer.applicablePlans?.length ?? 0) > 0 ? 'selected' : 'all'} membership tiers
                        </p>
                    </div>

                    {timeLeft && (
                        <p className="mb-5 text-[13.5px] tabular-nums text-slate-600">
                            Ends in <span className="font-semibold text-slate-900">{timeLeft.days}d {timeLeft.hours}h {timeLeft.minutes}m {timeLeft.seconds}s</span>
                        </p>
                    )}

                    <p className="mb-5 text-[15px] leading-relaxed text-slate-600">
                        {offer.description || 'The discount is applied to the plan price when you join.'}
                    </p>

                    {(offer.applicablePlans?.length ?? 0) > 0 && (
                        <div className="mb-6 flex flex-wrap gap-1.5">
                            {offer.applicablePlans.slice(0, 3).map(plan => (
                                <span key={plan} className="chip chip-mute">
                                    {getPlanLabel(plan)}
                                </span>
                            ))}
                            {offer.applicablePlans.length > 3 && (
                                <span className="chip chip-mute">
                                    +{offer.applicablePlans.length - 3} more
                                </span>
                            )}
                        </div>
                    )}

                    <div className="space-y-2.5">
                        <Link
                            to={joinPath}
                            className="site-btn site-btn-primary w-full"
                            onClick={handleClose}
                        >
                            <span>{joinPath === '/join' ? 'Join with this offer' : 'Visit us to claim it'}</span>
                            <ArrowRight className="h-4 w-4" aria-hidden="true" />
                        </Link>

                        <button
                            type="button"
                            onClick={handleClose}
                            className="site-btn site-btn-line w-full"
                        >
                            Not now
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default OfferDialog;
