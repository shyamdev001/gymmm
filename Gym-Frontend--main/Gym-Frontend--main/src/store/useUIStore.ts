import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';

interface UIState {
    // true once the visitor has seen/closed the offer → navbar shows the Gift button
    hasSeenOffer: boolean;
    setHasSeenOffer: (seen: boolean) => void;

    // Identifies the offer the visitor closed (name + validUntil), so it isn't auto-shown
    // again on every visit to / during this browser session. A new/changed offer still shows.
    dismissedOfferKey: string | null;
    setDismissedOfferKey: (key: string | null) => void;

    // Bumped by the navbar Gift button to (re)open the dialog — replaces a full page reload
    offerOpenRequest: number;
    requestOfferOpen: () => void;
    clearOfferOpenRequest: () => void; // called once the dialog has opened
}

export const useUIStore = create<UIState>()(
    persist(
        (set) => ({
            hasSeenOffer: false,
            setHasSeenOffer: (seen) => set({ hasSeenOffer: seen }),
            dismissedOfferKey: null,
            setDismissedOfferKey: (key) => set({ dismissedOfferKey: key }),
            offerOpenRequest: 0,
            requestOfferOpen: () => set((s) => ({ offerOpenRequest: s.offerOpenRequest + 1 })),
            clearOfferOpenRequest: () => set({ offerOpenRequest: 0 }),
        }),
        {
            name: 'ui-storage', // unique name
            storage: createJSONStorage(() => sessionStorage), // Use sessionStorage
            // The open request is a one-shot signal, not something to restore on refresh
            partialize: (s) => ({ hasSeenOffer: s.hasSeenOffer, dismissedOfferKey: s.dismissedOfferKey }),
        },
    ),
);
