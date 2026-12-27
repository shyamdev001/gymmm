import { useState, useEffect } from 'react';
import { Play, Image as ImageIcon, X } from 'lucide-react';
import { GalleryItem } from '../utils/apiClient';
import { useGalleryStore } from '../store/useGalleryStore';
import PageLoader from './PageLoader';
import { useScrollReveal } from '../hooks/useScrollReveal';
import { useSEO } from '../hooks/useSEO';
import { applyCloudinaryTransform } from '../utils/helpers';
import { useBrand } from '../hooks/useBrand';

export default function Gallery() {
    const brandName = useBrand().fullName;
    const [activeTab, setActiveTab] = useState<'photos' | 'videos'>('photos');
    const [selectedImage, setSelectedImage] = useState<string | null>(null);
    const [tabKey, setTabKey] = useState(0);

    const { ref: headerRef, isVisible: headerVisible } = useScrollReveal({ threshold: 0.2 });
    const { ref: filtersRef, isVisible: filtersVisible } = useScrollReveal({ threshold: 0.5 });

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

    return (
        <div className="min-h-screen bg-[rgb(var(--paper))] text-slate-900 pt-28 pb-20">
            <div className="container mx-auto px-4 sm:px-6 max-w-7xl">
                {/* Editorial Header & Switcher */}
                <div
                    ref={headerRef}
                    className={`flex flex-col md:flex-row md:items-end justify-between gap-6 pb-10 mb-12 border-b border-slate-200 reveal ${
                        headerVisible ? 'is-visible' : ''
                    }`}
                >
                    <div>
                        <h1 className="font-display font-[850] [font-stretch:78%] tracking-[-0.03em] leading-[0.92] text-[2.75rem] sm:text-[4rem] text-slate-900">
                            Inside the club.
                        </h1>
                        <p className="text-slate-600 text-sm sm:text-base max-w-xl mt-3">
                            Strength floor, turf zones, and training highlights at {brandName}.
                        </p>
                    </div>

                    <div
                        ref={filtersRef}
                        className={`bg-white border border-slate-200 p-1 rounded-lg inline-flex self-start reveal ${
                            filtersVisible ? 'is-visible' : ''
                        } reveal-delay-1`}
                    >
                        <button
                            type="button"
                            onClick={() => handleTabChange('photos')}
                            className={`px-5 py-2.5 rounded-md flex items-center gap-2 text-xs font-bold transition ${
                                activeTab === 'photos'
                                    ? 'bg-brand-500 text-brand-contrast'
                                    : 'text-slate-600 hover:text-slate-900'
                            }`}
                        >
                            <ImageIcon size={15} /> Photos
                        </button>
                        <button
                            type="button"
                            onClick={() => handleTabChange('videos')}
                            className={`px-5 py-2.5 rounded-md flex items-center gap-2 text-xs font-bold transition ${
                                activeTab === 'videos'
                                    ? 'bg-brand-500 text-brand-contrast'
                                    : 'text-slate-600 hover:text-slate-900'
                            }`}
                        >
                            <Play size={15} /> Videos
                        </button>
                    </div>
                </div>

                {isLoading ? (
                    <div className="flex justify-center py-20 pb-40">
                        <PageLoader message="Loading gallery..." />
                    </div>
                ) : (
                    <div key={tabKey} className="animate-tabFade">
                        {activeTab === 'photos' ? (
                            photos.length > 0 ? (
                                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                                    {photos.map((item, idx) => (
                                        <button
                                            key={item._id}
                                            type="button"
                                            onClick={() => setSelectedImage(applyCloudinaryTransform(item.url, 'w_1200,c_limit,q_auto,f_auto'))}
                                            className="group relative overflow-hidden rounded-xl aspect-square cursor-pointer bg-white border border-slate-200 hover:border-brand-500/45 transition-colors text-left"
                                        >
                                            <img
                                                src={applyCloudinaryTransform(item.url, 'w_500,h_500,c_fill,q_auto,f_auto')}
                                                alt={`${brandName} facility photo ${idx + 1}`}
                                                className="w-full h-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.03]"
                                                loading="lazy"
                                            />
                                            <div className="absolute inset-0 bg-gradient-to-t from-[rgb(var(--paper))]/85 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-300 flex items-end p-4">
                                                <span className="text-[11px] font-bold text-slate-900 flex items-center gap-1.5">
                                                    <ImageIcon size={13} className="text-brand-400" /> View Photo
                                                </span>
                                            </div>
                                        </button>
                                    ))}
                                </div>
                            ) : photosError ? (
                                <div className="text-center py-20 text-slate-600 bg-white rounded-xl border border-rose-500/30 animate-fadeIn">
                                    <ImageIcon className="w-12 h-12 mx-auto mb-4 opacity-40 text-rose-400" />
                                    <p className="text-lg text-slate-900 mb-1">Could not load gallery photos</p>
                                    <p className="text-sm text-slate-600 mb-5">{photosError}</p>
                                    <button
                                        type="button"
                                        onClick={() => retryFolder('gallery-images')}
                                        className="px-5 py-2 rounded-lg bg-brand-500 hover:bg-brand-hover text-brand-contrast font-semibold text-sm transition-colors cursor-pointer"
                                    >
                                        Retry
                                    </button>
                                </div>
                            ) : (
                                <div className="knit text-center py-16 text-slate-700 rounded-[6px] border border-[rgb(var(--heather-deep))] animate-fadeIn">
                                    <span aria-hidden="true" className="mx-auto mb-6 flex justify-center gap-3">{[0, 1, 2].map((n) => <span key={n} className="h-16 w-12 rounded-[3px] border-[1.5px] border-dashed border-[rgb(var(--surface-500))] [clip-path:polygon(8px_0,calc(100%-8px)_0,100%_8px,100%_100%,0_100%,0_8px)]" />)}</span>
                                    <p className="text-lg font-bold [font-stretch:78%] text-slate-900">No photos yet.</p>
                                    <p className="text-sm mt-1">The club adds new photos here as they’re taken.</p>
                                </div>
                            )
                        ) : videos.length > 0 ? (
                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                                {videos.map((video) => (
                                    <div
                                        key={video._id}
                                        className="bg-white rounded-xl overflow-hidden border border-slate-200 hover:border-brand-500/45 transition-colors"
                                    >
                                        <div className="relative aspect-video bg-[rgb(var(--paper))]">
                                            <video
                                                src={video.url}
                                                className="w-full h-full object-cover"
                                                controls
                                                preload="metadata"
                                            />
                                        </div>
                                        <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
                                            <span>Training Session</span>
                                            <span className="font-mono">{new Date(video.uploadedAt).toLocaleDateString('en-GB')}</span>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        ) : videosError ? (
                            <div className="text-center py-20 text-slate-600 bg-white rounded-xl border border-rose-500/30 animate-fadeIn">
                                <Play className="w-12 h-12 mx-auto mb-4 opacity-40 text-rose-400" />
                                <p className="text-lg text-slate-900 mb-1">Could not load gallery videos</p>
                                <p className="text-sm text-slate-600 mb-5">{videosError}</p>
                                <button
                                    type="button"
                                    onClick={() => retryFolder('gallery-videos')}
                                    className="px-5 py-2 rounded-lg bg-brand-500 hover:bg-brand-hover text-brand-contrast font-semibold text-sm transition-colors cursor-pointer"
                                >
                                    Retry
                                </button>
                            </div>
                        ) : (
                            <div className="text-center py-20 text-slate-500 bg-white rounded-xl border border-slate-200 animate-fadeIn">
                                <Play className="w-12 h-12 mx-auto mb-4 opacity-30" />
                                <p className="text-lg text-slate-700">No videos uploaded yet.</p>
                                <p className="text-sm mt-1">Check back later for updates.</p>
                            </div>
                        )}
                    </div>
                )}
            </div>

            {/* Fullscreen Photo Lightbox */}
            {selectedImage && (
                <div
                    className="fixed inset-0 z-[70] bg-ink/95 flex items-center justify-center p-4 backdrop-blur-sm animate-fadeIn"
                    onClick={() => setSelectedImage(null)}
                >
                    <button
                        type="button"
                        className="absolute top-4 right-4 text-slate-600 hover:text-slate-900 transition-colors p-2 rounded-full bg-slate-100 hover:bg-slate-100"
                        onClick={() => setSelectedImage(null)}
                        aria-label="Close lightbox"
                    >
                        <X size={24} />
                    </button>
                    <img
                        src={selectedImage}
                        alt={`${brandName} gallery photo full view`}
                        className="max-w-full max-h-[90vh] rounded-xl border border-slate-200 shadow-2xl animate-scaleIn"
                        onClick={(e) => e.stopPropagation()}
                    />
                </div>
            )}
        </div>
    );
}
