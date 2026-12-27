import { create } from 'zustand';
import { getGymInfo, getPlanPricing, getActiveOffers, Settings } from '../utils/apiClient';

/** Cache is considered fresh for 5 minutes */
const TTL_MS = 5 * 60 * 1000;
/** Persisted fallback cache stays valid for 7 days across hard refreshes */
const PERSIST_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const STORAGE_PREFIX = 'gymInfo:';

const readPersisted = <T,>(key: string): T | null => {
    try {
        const raw = localStorage.getItem(`${STORAGE_PREFIX}${key}`);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as { data?: T; savedAt?: number };
        if (typeof parsed.savedAt !== 'number' || Date.now() - parsed.savedAt > PERSIST_MAX_AGE_MS) {
            localStorage.removeItem(`${STORAGE_PREFIX}${key}`);
            return null;
        }
        return parsed.data ?? null;
    } catch {
        return null;
    }
};

const writePersisted = <T,>(key: string, data: T): void => {
    try {
        localStorage.setItem(`${STORAGE_PREFIX}${key}`, JSON.stringify({ data, savedAt: Date.now() }));
    } catch {
        // Ignore storage quota or private-browsing errors
    }
};

const removePersisted = (keys: string[]): void => {
    try {
        for (const key of keys) localStorage.removeItem(`${STORAGE_PREFIX}${key}`);
    } catch {
        // Ignore storage errors
    }
};

interface GymInfoState {
    // Data
    gymInfo: Settings['gymInfo'] | null;
    planPricing: Settings['planPricing'] | null;
    offers: Settings['offers'] | null;

    // Loading flags
    isLoadingGymInfo: boolean;
    isLoadingPricing: boolean;
    isLoadingOffers: boolean;

    // TTL timestamps
    gymInfoFetchedAt: number | null;
    pricingFetchedAt: number | null;
    offersFetchedAt: number | null;

    // Actions
    fetchGymInfo: () => Promise<Settings['gymInfo'] | null>;
    fetchPlanPricing: () => Promise<Settings['planPricing'] | null>;
    fetchOffers: () => Promise<Settings['offers'] | null>;
    invalidate: () => void;
}

/**
 * In-flight promise deduplication.
 * If a fetch is already in progress, subsequent callers receive the same promise
 * instead of triggering a parallel request.
 */
type ResourceKey = 'gymInfo' | 'planPricing' | 'offers';
const inFlight: Partial<Record<ResourceKey, Promise<unknown>>> = {};
let cacheEpoch = 0;

const isFresh = (fetchedAt: number | null): boolean => {
    if (!fetchedAt) return false;
    return Date.now() - fetchedAt < TTL_MS;
};

async function runCachedFetch<K extends ResourceKey>(
    key: K,
    loadingKey: 'isLoadingGymInfo' | 'isLoadingPricing' | 'isLoadingOffers',
    fetchedAtKey: 'gymInfoFetchedAt' | 'pricingFetchedAt' | 'offersFetchedAt',
    fetcher: () => Promise<GymInfoState[K]>,
    get: () => GymInfoState,
    set: (partial: Partial<GymInfoState>) => void
): Promise<GymInfoState[K]> {
    const current = get();
    if (current[key] && isFresh(current[fetchedAtKey])) {
        return current[key];
    }

    const existing = inFlight[key] as Promise<GymInfoState[K]> | undefined;
    if (existing) return existing;

    const epoch = cacheEpoch;
    const promise = (async () => {
        set({ [loadingKey]: true } as Partial<GymInfoState>);
        try {
            const raw = await fetcher();
            const data = (raw ?? null) as GymInfoState[K];
            const stillCurrent = epoch === cacheEpoch;
            if (stillCurrent) {
                writePersisted(key, data);
            }
            set({
                [key]: data,
                [fetchedAtKey]: stillCurrent ? Date.now() : null,
                [loadingKey]: false,
            } as Partial<GymInfoState>);
            return data;
        } catch (error) {
            console.error(`Failed to fetch ${key}:`, error);
            set({ [loadingKey]: false } as Partial<GymInfoState>);
            return get()[key];
        } finally {
            delete inFlight[key];
        }
    })();

    inFlight[key] = promise;
    return promise;
}

export const useGymInfoStore = create<GymInfoState>()((set, get) => ({
    gymInfo: readPersisted<Settings['gymInfo']>('gymInfo'),
    planPricing: readPersisted<Settings['planPricing']>('planPricing'),
    offers: readPersisted<Settings['offers']>('offers'),

    isLoadingGymInfo: false,
    isLoadingPricing: false,
    isLoadingOffers: false,

    // Keep null on boot so persisted cache renders immediately while background fetch revalidates once
    gymInfoFetchedAt: null,
    pricingFetchedAt: null,
    offersFetchedAt: null,

    fetchGymInfo: () => runCachedFetch('gymInfo', 'isLoadingGymInfo', 'gymInfoFetchedAt', getGymInfo, get, set),

    fetchPlanPricing: () => runCachedFetch('planPricing', 'isLoadingPricing', 'pricingFetchedAt', getPlanPricing, get, set),

    fetchOffers: () => runCachedFetch('offers', 'isLoadingOffers', 'offersFetchedAt', getActiveOffers, get, set),

    invalidate: () => {
        cacheEpoch += 1;
        removePersisted(['gymInfo', 'planPricing', 'offers']);
        set({
            gymInfoFetchedAt: null,
            pricingFetchedAt: null,
            offersFetchedAt: null,
        });
    },
}));
