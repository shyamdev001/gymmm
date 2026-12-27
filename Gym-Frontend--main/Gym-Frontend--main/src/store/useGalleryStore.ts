import { create } from 'zustand';
import { getAllMedia, GalleryItem } from '../utils/apiClient';

/** Cache is considered fresh for 5 minutes */
const TTL_MS = 5 * 60 * 1000;
/** Persisted lists older than this are ignored on load (still refetched when stale anyway) */
const PERSIST_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const STORAGE_PREFIX = 'gallery:';

interface GalleryState {
    // Cached media keyed by folder name (e.g. 'home', 'gallery-images', 'gallery-videos')
    mediaByFolder: Record<string, GalleryItem[]>;

    // Timestamp of last successful fetch per folder
    lastFetchedByFolder: Record<string, number>;

    // Last error message per folder (cleared on successful fetch or setFolderMedia)
    errorByFolder: Record<string, string | null>;

    // Per-folder loading flags (one folder loading no longer marks every folder as loading)
    loadingByFolder: Record<string, boolean>;

    // True if ANY folder is currently fetching (kept for existing callers)
    isLoading: boolean;

    // Actions
    fetchMedia: (folder: string) => Promise<GalleryItem[]>;
    invalidate: (folder?: string) => void;
    // Replace a folder's cached list after an admin upload/delete (keeps it fresh)
    setFolderMedia: (folder: string, items: GalleryItem[]) => void;
}

/**
 * Lists are persisted to localStorage so a page refresh shows the last known images
 * immediately (e.g. the Home hero) instead of waiting on /api/gallery. They're only URLs
 * and metadata, so small. Persisted data counts as stale: it's shown, then refetched.
 */
const loadPersisted = (): Record<string, GalleryItem[]> => {
    const out: Record<string, GalleryItem[]> = {};
    try {
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (!key || !key.startsWith(STORAGE_PREFIX)) continue;
            const saved = JSON.parse(localStorage.getItem(key) || 'null');
            if (saved && Array.isArray(saved.items) && Date.now() - saved.at < PERSIST_MAX_AGE_MS) {
                out[key.slice(STORAGE_PREFIX.length)] = saved.items;
            }
        }
    } catch { /* storage unavailable or corrupt: start empty */ }
    return out;
};
const persist = (folder: string, items: GalleryItem[]) => {
    try {
        localStorage.setItem(STORAGE_PREFIX + folder, JSON.stringify({ items, at: Date.now() }));
    } catch { /* quota/private mode: in-memory cache still works */ }
};

/**
 * In-flight promise deduplication per folder.
 * Prevents multiple components from triggering parallel fetches for the same folder.
 */
const inflightByFolder: Record<string, Promise<GalleryItem[]> | null> = {};
// Bumped by every local change (upload/delete); a fetch that started before it is stale
const versionByFolder: Record<string, number> = {};

const isFresh = (fetchedAt: number | undefined): boolean => {
    if (!fetchedAt) return false;
    return Date.now() - fetchedAt < TTL_MS;
};

const anyLoading = (m: Record<string, boolean>) => Object.values(m).some(Boolean);

export const useGalleryStore = create<GalleryState>()((set, get) => ({
    mediaByFolder: loadPersisted(),
    lastFetchedByFolder: {}, // persisted lists are stale until refetched
    errorByFolder: {},
    loadingByFolder: {},
    isLoading: false,

    fetchMedia: async (folder: string) => {
        const state = get();

        // Return cached data if still fresh
        const cached = state.mediaByFolder[folder];
        if (cached && isFresh(state.lastFetchedByFolder[folder])) {
            return cached;
        }

        // Deduplicate in-flight requests for the same folder
        if (inflightByFolder[folder]) return inflightByFolder[folder]!;

        const startedAt = versionByFolder[folder] ?? 0;
        inflightByFolder[folder] = (async () => {
            set((prev) => {
                const loadingByFolder = { ...prev.loadingByFolder, [folder]: true };
                return { loadingByFolder, isLoading: true };
            });
            try {
                const data = await getAllMedia(folder);
                if ((versionByFolder[folder] ?? 0) !== startedAt) {
                    // Changed locally while this was in flight: keep the local list
                    set((prev) => {
                        const loadingByFolder = { ...prev.loadingByFolder, [folder]: false };
                        return { loadingByFolder, isLoading: anyLoading(loadingByFolder) };
                    });
                    return get().mediaByFolder[folder] ?? data;
                }
                persist(folder, data);
                set((prev) => {
                    const loadingByFolder = { ...prev.loadingByFolder, [folder]: false };
                    return {
                        mediaByFolder: { ...prev.mediaByFolder, [folder]: data },
                        lastFetchedByFolder: { ...prev.lastFetchedByFolder, [folder]: Date.now() },
                        errorByFolder: { ...prev.errorByFolder, [folder]: null },
                        loadingByFolder,
                        isLoading: anyLoading(loadingByFolder),
                    };
                });
                return data;
            } catch (error) {
                // Not swallowed: the error is recorded per folder (errorByFolder) for the UI,
                // and the last known list (if any) is kept instead of being replaced by [].
                console.error(`Failed to fetch media for folder "${folder}":`, error);
                const message = error instanceof Error ? error.message : 'Failed to fetch media';
                set((prev) => {
                    const loadingByFolder = { ...prev.loadingByFolder, [folder]: false };
                    return {
                        errorByFolder: { ...prev.errorByFolder, [folder]: message },
                        loadingByFolder,
                        isLoading: anyLoading(loadingByFolder),
                    };
                });
                return cached || [];
            } finally {
                inflightByFolder[folder] = null;
            }
        })();

        return inflightByFolder[folder]!;
    },

    invalidate: (folder?: string) => {
        if (folder) {
            set((prev) => {
                const { [folder]: _, ...rest } = prev.lastFetchedByFolder;
                return { lastFetchedByFolder: rest };
            });
        } else {
            set({ lastFetchedByFolder: {} });
        }
    },

    setFolderMedia: (folder, items) => {
        versionByFolder[folder] = (versionByFolder[folder] ?? 0) + 1;
        persist(folder, items);
        set((prev) => ({
            mediaByFolder: { ...prev.mediaByFolder, [folder]: items },
            lastFetchedByFolder: { ...prev.lastFetchedByFolder, [folder]: Date.now() },
            errorByFolder: { ...prev.errorByFolder, [folder]: null },
        }));
        // 'all' (if cached) now misses this change; let it refetch on next use
        if (folder !== 'all') get().invalidate('all');
    },
}));
