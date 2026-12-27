import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { uploadMedia, deleteMedia, GalleryItem } from '../utils/apiClient';
import { useGalleryStore } from '../store/useGalleryStore';
import { useSessionState } from '../hooks/useSessionState';
import AdminPageHeader from './Admin/AdminPageHeader';
import { uiConfirm, uiPrompt } from '../store/useDialogStore';

/**
 * Admin → Website photos: what shows where on the gym's public website. Each "place" maps
 * to one Cloudinary folder the website reads from.
 */
type Place = { id: string; label: string; where: string; folder: string; kind: 'image' | 'video' };
const PLACES: Place[] = [
  { id: 'home-main', label: 'Home page banner', where: 'The large photos at the top of your home page.', folder: 'home', kind: 'image' },
  { id: 'about-owner', label: 'About page · owner', where: 'The owner’s photo on the About page.', folder: 'about-owner', kind: 'image' },
  { id: 'about-trainer', label: 'About page · trainers', where: 'Trainer photos on the About page.', folder: 'about-trainer', kind: 'image' },
  { id: 'gallery-images', label: 'Gallery photos', where: 'Photos in the gallery on your website.', folder: 'gallery-images', kind: 'image' },
  { id: 'gallery-videos', label: 'Gallery videos', where: 'Videos in the gallery on your website.', folder: 'gallery-videos', kind: 'video' },
];
const MAX_BYTES = 50 * 1024 * 1024; // server limit (routes/galleryRoutes.js)
// Formats every browser can show on the website
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const VIDEO_TYPES = ['video/mp4', 'video/webm'];
const newestFirst = (a: GalleryItem, b: GalleryItem) => (b.uploadedAt || '').localeCompare(a.uploadedAt || '');

// Ask Cloudinary for a small, compressed thumbnail instead of the full-size original.
const cldThumb = (url: string, video = false) => {
  if (!url.includes('/upload/')) return url;
  const t = video ? 'w_400,h_400,c_fill,so_0,q_auto' : 'w_400,h_400,c_fill,q_auto,f_auto';
  const out = url.replace('/upload/', `/upload/${t}/`);
  return video ? out.replace(/\.[a-z0-9]+$/i, '.jpg') : out;
};
const day = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? 'on an unknown date' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};
const ACTION = 'inline-flex min-h-11 items-center text-[13.5px] font-semibold underline-offset-4 hover:underline';

const WebsiteAssets: React.FC = () => {
  const [placeId, setPlaceId] = useSessionState<string>('websiteAssets.place', 'home-main');
  const place = PLACES.find((p) => p.id === placeId) || PLACES[0];
  const noun = place.kind === 'video' ? 'video' : 'photo';
  const folder = place.folder;

  const cachedMedia = useGalleryStore((s) => s.mediaByFolder[folder]);
  const folderError = useGalleryStore((s) => s.errorByFolder[folder]);
  const fetchFolder = useGalleryStore((s) => s.fetchMedia);
  const storeLoading = useGalleryStore((s) => !!s.loadingByFolder[folder]);
  const invalidate = useGalleryStore((s) => s.invalidate);
  const setFolderMedia = useGalleryStore((s) => s.setFolderMedia);
  const [loadingFolder, setLoadingFolder] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<{ folder: string; message: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [announce, setAnnounceText] = useState('');
  // Clear first so the same words are read out again
  const setAnnounce = useCallback((text: string) => { setAnnounceText(''); setTimeout(() => setAnnounceText(text), 50); }, []);
  const copyTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(copyTimer.current), []);
  const fileRef = useRef<HTMLInputElement>(null);
  const listHeading = useRef<HTMLHeadingElement>(null);

  const media: GalleryItem[] = cachedMedia ?? [];
  const failed = !cachedMedia && !!folderError && loadingFolder !== folder && !storeLoading;
  const isLoading = !cachedMedia && !failed;

  useEffect(() => {
    let cancelled = false;
    setLoadingFolder(folder);
    // Cached data shows at once; a stale list refetches in the background
    fetchFolder(folder).finally(() => { if (!cancelled) setLoadingFolder((f) => (f === folder ? null : f)); });
    return () => { cancelled = true; };
  }, [folder, fetchFolder]);
  const retry = () => {
    listHeading.current?.focus(); // the Try again button goes away
    invalidate(folder);
    setLoadingFolder(folder);
    fetchFolder(folder).finally(() => setLoadingFolder((cur) => (cur === folder ? null : cur)));
  };

  // Always write to the folder the action started in, using its latest list
  const current = (f: string) => useGalleryStore.getState().mediaByFolder[f] ?? [];

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const target = place;
    const fail = (message: string) => setUploadError({ folder: target.folder, message });
    if (!(target.kind === 'video' ? VIDEO_TYPES : PHOTO_TYPES).includes(file.type)) {
      fail(target.kind === 'video' ? 'Only videos go here. Pick an MP4 or WebM video.' : 'Only photos go here. Pick a JPG, PNG or WebP photo.');
      return;
    }
    if (file.size > MAX_BYTES) { fail('That file is over 50 MB. Upload a smaller one.'); return; }
    setUploadError(null);
    setUploading(true);
    try {
      const item = await uploadMedia(file, target.folder);
      const known = useGalleryStore.getState().mediaByFolder[target.folder];
      if (known) setFolderMedia(target.folder, [item, ...known]);
      else { invalidate(target.folder); void fetchFolder(target.folder); } // never saw the list: reload it rather than replace it
      toast.success(`${target.kind === 'video' ? 'Video' : 'Photo'} added. It’s on your website now.`);
    } catch (err) {
      fail(err instanceof Error && err.message ? err.message : 'Upload failed. Try again.');
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async (item: GalleryItem) => {
    const what = item.type === 'video' ? 'video' : 'photo';
    const ok = await uiConfirm({
      title: `Delete this ${what}?`,
      message: 'It comes off your website straight away. This can’t be undone.',
      confirmLabel: `Delete ${what}`,
      tone: 'danger',
    });
    if (!ok) return;
    const f = item.folder || folder;
    setFolderMedia(f, current(f).filter((x) => x._id !== item._id));
    listHeading.current?.focus();
    try {
      await deleteMedia(item._id);
      setAnnounce(`${what === 'video' ? 'Video' : 'Photo'} deleted.`);
    } catch (err) {
      if (!current(f).some((x) => x._id === item._id)) setFolderMedia(f, [item, ...current(f)].sort(newestFirst));
      toast.error(err instanceof Error && err.message ? err.message : 'Couldn’t delete it. Try again.');
    }
  };

  const copyLink = async (item: GalleryItem) => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(item.url);
    } catch {
      await uiPrompt({ title: 'Copy the link', label: 'Link', defaultValue: item.url, readOnly: true, hint: 'Press Ctrl+C (or Cmd+C) to copy it.', confirmLabel: 'Done', cancelLabel: 'Close', icon: 'link' });
      return;
    }
    setCopiedId(item._id);
    setAnnounce('Link copied.');
    clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopiedId(null), 2000);
  };

  return (
    <div className="animate-tabFade space-y-6 pb-16">
      <AdminPageHeader title="Website photos" subtitle="Choose a place on your website, then add or remove what shows there. Changes go live straight away." />
      <p role="status" className="sr-only">{announce}</p>

      <div className="grid gap-6 lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-10">
        <nav aria-label="Places on your website">
          <ul className="flex flex-wrap gap-x-5 border-b border-slate-200 lg:flex-col lg:gap-0 lg:border-b-0 lg:border-l">
            {PLACES.map((p) => (
              <li key={p.id}>
                <button type="button" aria-pressed={p.id === place.id} onClick={() => setPlaceId(p.id)}
                  className={`-mb-px min-h-11 border-b-2 text-left text-[14px] font-semibold lg:-ml-px lg:mb-0 lg:w-full lg:border-b-0 lg:border-l-2 lg:pl-4 ${p.id === place.id ? 'border-foil text-slate-900' : 'border-transparent text-slate-500 hover:text-slate-900'}`}>
                  {p.label}
                </button>
              </li>
            ))}
          </ul>
        </nav>

        <section aria-labelledby="assets-h" className="min-w-0 space-y-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 id="assets-h" ref={listHeading} tabIndex={-1} className="text-[19px] font-semibold text-slate-900 focus:outline-none">{place.label}</h2>
              <p className="text-[14px] text-slate-500">{place.where}</p>
            </div>
            <button type="button" onClick={() => { if (!uploading) fileRef.current?.click(); }} aria-disabled={uploading}
              className="btn-primary min-h-11 shrink-0 px-4 aria-disabled:opacity-60">
              {uploading && <Loader2 size={16} className="animate-spin" aria-hidden="true" />} {uploading ? 'Uploading…' : `Upload a ${noun}`}
            </button>
            <input ref={fileRef} type="file" className="hidden" tabIndex={-1} aria-hidden="true" onChange={handleFile}
              accept={(place.kind === 'video' ? VIDEO_TYPES : PHOTO_TYPES).join(',')} />
          </div>
          {uploadError?.folder === folder && <p role="alert" className="border-l-2 border-oxblood pl-3 text-[14px] text-slate-800">{uploadError.message}</p>}

          {isLoading ? (
            <div role="status" className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-4">
              <span className="sr-only">Loading…</span>
              {[0, 1, 2, 3].map((i) => <div key={i} className="skeleton aspect-square w-full" aria-hidden="true" />)}
            </div>
          ) : failed ? (
            <div role="alert" className="space-y-3 border-l-2 border-oxblood pl-4">
              <p className="text-[14px] text-slate-800">Couldn’t load what’s in this place. Check your connection, then try again.</p>
              <button type="button" onClick={retry} className="btn-outline min-h-11 px-4">Try again</button>
            </div>
          ) : media.length === 0 ? (
            <p className="text-[14px] text-slate-500">No {noun}s here yet. What you upload shows on your website straight away.</p>
          ) : (
            <>
              {folderError && (
                <p className="text-[13.5px] text-slate-500">
                  Couldn’t check for changes, so this may be out of date.{' '}
                  <button type="button" onClick={retry} className={`${ACTION} text-foil underline`}>Try again</button>
                </p>
              )}
              <ul className={`grid gap-x-4 gap-y-6 ${place.kind === 'video' ? 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-3' : 'grid-cols-2 sm:grid-cols-3 xl:grid-cols-4'}`}>
                {media.map((item, i) => {
                  const what = item.type === 'video' ? 'video' : 'photo';
                  const when = day(item.uploadedAt);
                  const name = `${what} uploaded ${when}${media.length > 1 ? ` (${i + 1} of ${media.length})` : ''}`;
                  return (
                    <li key={item._id} className="min-w-0">
                      <div className={`${item.type === 'video' ? 'aspect-video bg-ink' : 'aspect-square bg-slate-100'} w-full overflow-hidden`}>
                        {item.type === 'image' ? (
                          <img src={cldThumb(item.url)} alt={`Photo ${i + 1} of ${media.length}, uploaded ${when}`} loading="lazy" decoding="async" className="h-full w-full object-cover" />
                        ) : (
                          <video src={item.url} poster={cldThumb(item.url, true)} preload="none" controls muted playsInline aria-label={`Video ${i + 1} of ${media.length}, uploaded ${when}`} className="h-full w-full object-contain" />
                        )}
                      </div>
                      <p className="mt-2 text-[13px] text-slate-500">{item.type === 'video' ? 'Video · ' : ''}Added {when}</p>
                      <div className="flex gap-4">
                        <button type="button" onClick={() => copyLink(item)} aria-label={`${copiedId === item._id ? 'Copied' : 'Copy link'}: ${name}`} className={`${ACTION} text-foil`}>
                          {copiedId === item._id ? 'Copied' : 'Copy link'}
                        </button>
                        <button type="button" onClick={() => handleDelete(item)} aria-label={`Delete: ${name}`} className={`${ACTION} text-slate-500 hover:text-oxblood`}>Delete</button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </section>
      </div>
    </div>
  );
};

export default WebsiteAssets;
