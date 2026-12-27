import React, { useState, useEffect } from 'react';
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

    const open = () => {
        setIsOpen(true);
        setTimeout(() => setIsVisible(true), 10);
    };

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
        }, 300);
    };

    const [timeLeft, setTimeLeft] = useState<{
        days: number;
        hours: number;
        minutes: number;
        seconds: number;
    } | null>(null);

    useEffect(() => {
        if (isVisible) {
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
        ? `${offer.discountValue}% OFF`
        : `₹${offer.discountValue} OFF`;

    return (
        <div className={`fixed inset-0 z-[110] flex items-center justify-center p-4 transition-opacity duration-300 ${isVisible ? 'opacity-100' : 'opacity-0'}`}>
            {/* Backdrop */}
            <div
                className="absolute inset-0 bg-ink/80 backdrop-blur-sm"
                onClick={handleClose}
            />

            {/* Dialog Card */}
            <div
                className={`
                    relative w-full max-w-md bg-white rounded-xl shadow-2xl border border-slate-200 overflow-hidden text-slate-900
                    transform transition-all duration-500 ease-out
                    ${isVisible ? 'translate-y-0 scale-100 opacity-100' : 'translate-y-6 scale-95 opacity-0'}
                `}
            >
                <div className="bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between">
                    <div className="flex items-center gap-2 text-brand-400">
                        <Gift className="w-4 h-4" />
                        <span className="text-[11px] font-semibold">Club Offer</span>
                    </div>
                    <button
                        type="button"
                        onClick={handleClose}
                        aria-label="Close offer dialog"
                        className="p-1.5 bg-slate-100 hover:bg-slate-100 text-slate-700 hover:text-slate-900 rounded-lg transition-colors"
                    >
                        <X size={16} />
                    </button>
                </div>

                {/* Content */}
                <div className="p-6 sm:p-7 text-center">
                    {timeLeft && (
                        <div className="mb-5 flex justify-center gap-2">
                            <div className="flex flex-col items-center bg-white border border-slate-200 rounded-lg px-3 py-2 min-w-[58px]">
                                <span className="font-display text-2xl font-medium text-slate-900 leading-none tabular-nums ">{timeLeft.days}</span>
                                <span className="text-[10px] text-slate-500 mt-1">Days</span>
                            </div>
                            <div className="flex flex-col items-center bg-white border border-slate-200 rounded-lg px-3 py-2 min-w-[58px]">
                                <span className="font-display text-2xl font-medium text-slate-900 leading-none tabular-nums ">{timeLeft.hours}</span>
                                <span className="text-[10px] text-slate-500 mt-1">Hrs</span>
                            </div>
                            <div className="flex flex-col items-center bg-white border border-slate-200 rounded-lg px-3 py-2 min-w-[58px]">
                                <span className="font-display text-2xl font-medium text-slate-900 leading-none tabular-nums ">{timeLeft.minutes}</span>
                                <span className="text-[10px] text-slate-500 mt-1">Mins</span>
                            </div>
                            <div className="flex flex-col items-center bg-white border border-brand-500/30 rounded-lg px-3 py-2 min-w-[58px]">
                                <span className="font-display text-2xl font-medium text-brand-400 leading-none tabular-nums ">{timeLeft.seconds}</span>
                                <span className="text-[10px] text-slate-500 mt-1">Secs</span>
                            </div>
                        </div>
                    )}

                    <h3 className="font-display text-3xl font-medium tracking-[-0.03em] text-slate-900 ">
                        {offer.name}
                    </h3>

                    <div className="bg-white py-4 px-4 rounded-xl my-4 border border-brand-500/30">
                        <span className="font-display text-4xl font-medium text-brand-500 ">
                            {discountDisplay}
                        </span>
                        <p className="text-xs text-slate-600 font-medium mt-1">
                            Applicable on {(offer.applicablePlans?.length ?? 0) > 0 ? 'selected' : 'all'} membership tiers
                        </p>
                    </div>

                    <p className="text-sm text-slate-600 mb-5 leading-relaxed">
                        {offer.description || 'Limited-time savings available directly on online enrollment.'}
                    </p>

                    {(offer.applicablePlans?.length ?? 0) > 0 && (
                        <div className="flex flex-wrap justify-center gap-1.5 mb-6">
                            {offer.applicablePlans.slice(0, 3).map(plan => (
                                <span key={plan} className="text-[11px] bg-white text-slate-700 px-2.5 py-1 rounded-md border border-slate-200 font-semibold">
                                    {getPlanLabel(plan)}
                                </span>
                            ))}
                            {offer.applicablePlans.length > 3 && (
                                <span className="text-[11px] bg-white text-slate-600 px-2.5 py-1 rounded-md border border-slate-200">
                                    +{offer.applicablePlans.length - 3} more
                                </span>
                            )}
                        </div>
                    )}

                    <div className="space-y-2.5">
                        <Link
                            to={joinPath}
                            className="w-full bg-brand-500 hover:bg-brand-hover text-brand-contrast py-3.5 px-6 rounded-lg font-bold text-sm transition-colors flex items-center justify-center gap-2"
                            onClick={handleClose}
                        >
                            <span>{joinPath === '/join' ? 'Claim Membership Offer' : 'Visit Us to Claim It'}</span>
                            <ArrowRight className="w-4 h-4" />
                        </Link>

                        <button
                            type="button"
                            onClick={handleClose}
                            className="text-xs text-slate-600 hover:text-slate-900 transition-colors py-1"
                        >
                            Dismiss
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default OfferDialog;
