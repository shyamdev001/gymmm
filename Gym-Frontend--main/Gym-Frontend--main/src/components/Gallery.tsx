import { useState, useEffect, useRef } from 'react';
import { Play, Image as ImageIcon, X, ChevronLeft, ChevronRight } from 'lucide-react';
import SitePhoto from './website/SitePhoto';
import { GalleryItem } from '../utils/apiClient';
import { useGalleryStore } from '../store/useGalleryStore';
import { useSEO } from '../hooks/useSEO';
import { applyCloudinaryTransform } from '../utils/helpers';
import { useBrand } from '../hooks/useBrand';

export default function Gallery() {
    const brandName = useBrand().fullName;
    const [activeTab, setActiveTab] = useState<'photos' | 'videos'>('photos');
    const [selectedImage, setSelectedImage] = useState<string | null>(null);
    const [tabKey, setTabKey] = useState(0);
    const lightboxCloseRef = useRef<HTMLButtonElement>(null);
    const isLightboxOpen = selectedImage !== null;

    // Lightbox: focus Close on open, Escape closes, focus goes back to the photo on close
    useEffect(() => {
        if (!isLightboxOpen) return;
        const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        lightboxCloseRef.current?.focus();
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setSelectedImage(null); };
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('keydown', onKey);
            if (opener && opener.isConnected && opener !== document.body) opener.focus();
        };
    }, [isLightboxOpen]);


    useSEO({ canonicalPath: '/gallery' });

    const mediaByFolder = useGalleryStore((s) => s.mediaByFolder);
    const loadingByFolder = useGalleryStore((s) => s.loadingByFolder);
    const errorByFolder = useGalleryStore((s) => s.errorByFolder);
    const fetchMedia = useGalleryStore((s) => s.fetchMedia);
    const invalidate = useGalleryStore((s) => s.invalidate);

    const retryFolder = (folder: string) => {
        invalidate(folder);
        void fetchMedia(folder);
    };

    const photos: GalleryItem[] = mediaByFolder['gallery-images'] ?? [];
    const videos: GalleryItem[] = mediaByFolder['gallery-videos'] ?? [];
    const photosError = errorByFolder['gallery-images'] ?? null;
    const videosError = errorByFolder['gallery-videos'] ?? null;

    const [initialLoadDone, setInitialLoadDone] = useState(
        () => photos.length > 0 || videos.length > 0
    );

    useEffect(() => {
        let cancelled = false;
        Promise.all([
            fetchMedia('gallery-images'),
            fetchMedia('gallery-videos'),
        ]).finally(() => {
            if (!cancelled) setInitialLoadDone(true);
        });
        return () => {
            cancelled = true;
        };
    }, [fetchMedia]);

    const activeItems = activeTab === 'photos' ? photos : videos;
    const activeFolder = activeTab === 'photos' ? 'gallery-images' : 'gallery-videos';
    const isLoading = activeItems.length === 0 && (Boolean(loadingByFolder[activeFolder]) || !initialLoadDone);

    const handleTabChange = (tab: 'photos' | 'videos') => {
        if (tab === activeTab) return;
        setActiveTab(tab);
        setTabKey((k) => k + 1);
    };

    const openAt = (idx: number) => setSelectedImage(applyCloudinaryTransform(photos[idx].url, 'w_1600,c_limit,q_auto,f_auto'));
    const currentIdx = selectedImage ? photos.findIndex((p) => applyCloudinaryTransform(p.url, 'w_1600,c_limit,q_auto,f_auto') === selectedImage) : -1;
    const step = (d: number) => { if (currentIdx >= 0 && photos.length > 1) openAt((currentIdx + d + photos.length) % photos.length); };

    const tabBtn = (tab: 'photos' | 'videos', label: string, count: number) => (
        <button type="button" aria-pressed={activeTab === tab} onClick={() => handleTabChange(tab)} className="!min-h-[40px] !px-4 !text-[14px]">
            {label}{count > 0 && <span className="ml-1.5 tabular-nums text-slate-500">{count}</span>}
        </button>
    );
    const errorBox = (what: string, folder: string, message: string) => (
        <div role="alert" className="site-card empty">
            <span className="empty-icon"><ImageIcon size={20} aria-hidden="true" /></span>
            <b>Couldn’t load the {what}</b>
            <p className="text-[14px]">{message}</p>
            <button type="button" onClick={() => retryFolder(folder)} className="site-btn site-btn-line site-btn-sm mt-3">Try again</button>
        </div>
    );

    return (
        <div className="bg-[rgb(var(--paper))] pb-20 pt-10 text-slate-900 sm:pt-14">
            <div className="site-wrap">
                <div className="flex flex-col justify-between gap-5 md:flex-row md:items-end">
                    <div className="enter">
                        <h1 className="site-h1">Gallery</h1>
                        <p className="site-sub">Photos and videos from {brandName}.</p>
                    </div>
                    <div className="segmented self-start md:self-auto" role="group" aria-label="Show">
                        {tabBtn('photos', 'Photos', photos.length)}
                        {tabBtn('videos', 'Videos', videos.length)}
                    </div>
                </div>

                <div className="mt-8">
                    {isLoading ? (
                        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4" aria-label="Loading gallery" role="status">
                            {Array.from({ length: 8 }, (_, n) => <div key={n} className={`skeleton !rounded-[14px] ${activeTab === 'photos' ? 'aspect-square' : 'aspect-video'}`} />)}
                        </div>
                    ) : (
                        <div key={tabKey} className="enter">
                            {activeTab === 'photos' ? (
                                photos.length > 0 ? (
                                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                                        {photos.map((item, idx) => (
                                            <button
                                                key={item._id}
                                                type="button"
                                                onClick={() => openAt(idx)}
                                                aria-label={`Open photo ${idx + 1} of ${photos.length}`}
                                                className="group relative aspect-square overflow-hidden rounded-[14px] bg-slate-200"
                                            >
                                                <SitePhoto
                                                    src={applyCloudinaryTransform(item.url, 'w_600,h_600,c_fill,q_auto,f_auto')}
                                                    alt={`${brandName} facility photo ${idx + 1}`}
                                                    width={600} height={600}
                                                    priority={idx < 4}
                                                    className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
                                                />
                                            </button>
                                        ))}
                                    </div>
                                ) : photosError ? errorBox('photos', 'gallery-images', photosError) : (
                                    <div className="site-card empty">
                                        <span className="empty-icon"><ImageIcon size={20} aria-hidden="true" /></span>
                                        <b>No photos yet</b>
                                        <p className="text-[14px]">The gym adds photos here as they are taken.</p>
                                    </div>
                                )
                            ) : videos.length > 0 ? (
                                <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                                    {videos.map((video) => (
                                        <figure key={video._id} className="overflow-hidden rounded-[14px] border border-slate-200 bg-white">
                                            <div className="relative aspect-video bg-slate-900">
                                                <video src={video.url} className="h-full w-full object-cover" controls preload="metadata" />
                                            </div>
                                            <figcaption className="flex items-center justify-between px-4 py-3 text-[13px] text-slate-500">
                                                <span>Video</span>
                                                <span className="tabular-nums">{new Date(video.uploadedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
                                            </figcaption>
                                        </figure>
                                    ))}
                                </div>
                            ) : videosError ? errorBox('videos', 'gallery-videos', videosError) : (
                                <div className="site-card empty">
                                    <span className="empty-icon"><Play size={20} aria-hidden="true" /></span>
                                    <b>No videos yet</b>
                                    <p className="text-[14px]">Check back later.</p>
                                </div>
                            )}
                        </div>
                    )}
                </div>
            </div>

            {/* Fullscreen Photo Lightbox */}
            {selectedImage && (
                <div
                    role="dialog"
                    aria-modal="true"
                    aria-label="Photo"
                    className="site-lightbox fixed inset-0 z-[70] flex items-center justify-center p-4"
                    onClick={() => setSelectedImage(null)}
                    onKeyDown={(e) => { if (e.key === 'ArrowRight') step(1); if (e.key === 'ArrowLeft') step(-1); }}
                >
                    <button
                        ref={lightboxCloseRef}
                        type="button"
                        className="absolute right-4 top-4 grid h-11 w-11 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20"
                        onClick={() => setSelectedImage(null)}
                        aria-label="Close lightbox"
                    >
                        <X size={22} aria-hidden="true" />
                    </button>
                    {photos.length > 1 && currentIdx >= 0 && (
                        <>
                            <button type="button" aria-label="Previous photo" onClick={(e) => { e.stopPropagation(); step(-1); }}
                                className="absolute left-3 top-1/2 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20 sm:left-6">
                                <ChevronLeft size={22} aria-hidden="true" />
                            </button>
                            <button type="button" aria-label="Next photo" onClick={(e) => { e.stopPropagation(); step(1); }}
                                className="absolute right-3 top-1/2 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20 sm:right-6">
                                <ChevronRight size={22} aria-hidden="true" />
                            </button>
                            <p className="absolute bottom-5 left-1/2 -translate-x-1/2 rounded-full bg-white/10 px-3 py-1 text-[13px] tabular-nums text-white">{currentIdx + 1} / {photos.length}</p>
                        </>
                    )}
                    <img
                        key={selectedImage}
                        src={selectedImage}
                        alt={`${brandName} gallery photo full view`}
                        className="enter max-h-[86vh] max-w-full rounded-[12px]"
                        onClick={(e) => e.stopPropagation()}
                    />
                </div>
            )}
        </div>
    );
}
