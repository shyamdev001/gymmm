import { beforeEach, describe, expect, test, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { json } from '../test/fetchMock';
import WebsiteAssets from './WebsiteAssets';
import { useGalleryStore } from '../store/useGalleryStore';

const confirm = vi.hoisted(() => ({ uiConfirm: vi.fn() }));
vi.mock('../store/useDialogStore', async (orig) => ({ ...(await orig<object>()), ...confirm }));

const banner = { _id: 'm1', url: 'https://res.cloudinary.com/x/image/upload/v1/home/front.jpg', publicId: 'p1', type: 'image', folder: 'home', uploadedAt: '2026-12-12T10:00:00Z' };

let listReply: (url: string) => Response;
let calls: { url: string; init: RequestInit }[];
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  useGalleryStore.setState({ mediaByFolder: {}, lastFetchedByFolder: {}, errorByFolder: {}, loadingByFolder: {} });
  confirm.uiConfirm.mockReset();
  calls = [];
  listReply = (url) => json({ status: 'success', data: url.includes('folder=home') ? [banner] : [] });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    if (init.method === 'DELETE') return json({ status: 'success' });
    if (init.method === 'POST') return json({ status: 'success', data: { ...banner, _id: 'm2' } });
    return listReply(String(url));
  }));
});

describe('Website photos', () => {
  test('shows each place on the website, with its photos and named actions', async () => {
    render(<WebsiteAssets />);
    expect(screen.getByRole('button', { name: /home page banner/i })).toHaveAttribute('aria-pressed', 'true');
    expect(await screen.findByRole('img', { name: /uploaded 12 dec 2026/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /delete: photo uploaded 12 dec 2026/i })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /gallery videos/i }));
    expect(await screen.findByText(/no videos here yet/i)).toBeInTheDocument();
    expect(calls.some((c) => c.url.includes('folder=gallery-videos'))).toBe(true);
    expect(screen.getByRole('button', { name: /upload a video/i })).toBeInTheDocument();
  });

  test('a failed load says so instead of "nothing here", and can be retried', async () => {
    listReply = () => json({ message: 'down' }, 500);
    render(<WebsiteAssets />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/couldn’t load/i);
    expect(screen.queryByText(/no photos here yet/i)).not.toBeInTheDocument();
    listReply = () => json({ status: 'success', data: [banner] });
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByRole('img', { name: /uploaded 12 dec 2026/i })).toBeInTheDocument();
  });

  test('a video picked for a photo place is refused in place, nothing is uploaded', async () => {
    const user = userEvent.setup({ applyAccept: false });
    render(<WebsiteAssets />);
    await screen.findByRole('img', { name: /uploaded 12 dec 2026/i });
    const input = document.querySelector('input[type=file]') as HTMLInputElement;
    await user.upload(input, new File(['x'], 'clip.mp4', { type: 'video/mp4' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/only photos go here/i);
    expect(calls.some((c) => c.init.method === 'POST')).toBe(false);
  });

  test('deleting asks first, then removes the photo', async () => {
    confirm.uiConfirm.mockResolvedValue(true);
    render(<WebsiteAssets />);
    await userEvent.click(await screen.findByRole('button', { name: /delete: photo uploaded 12 dec 2026/i }));
    expect(confirm.uiConfirm).toHaveBeenCalledWith(expect.objectContaining({ title: expect.stringMatching(/delete this photo/i) }));
    expect(calls.find((c) => c.init.method === 'DELETE')?.url).toMatch(/\/api\/gallery\/m1$/);
    expect(screen.queryByRole('img', { name: /uploaded 12 dec 2026/i })).not.toBeInTheDocument();
  });

  test('a slow reload that finishes after a delete does not bring the photo back', async () => {
    confirm.uiConfirm.mockResolvedValue(true);
    render(<WebsiteAssets />);
    await screen.findByRole('img', { name: /uploaded 12 dec 2026/i });
    let release!: () => void;
    listReply = () => { const r = json({ status: 'success', data: [banner] }); return r; };
    const slow = new Promise<void>((res) => { release = res; });
    vi.mocked(fetch).mockImplementationOnce(async () => { await slow; return json({ status: 'success', data: [banner] }); });
    useGalleryStore.getState().invalidate('home');
    const reload = useGalleryStore.getState().fetchMedia('home');
    await userEvent.click(screen.getByRole('button', { name: /delete: photo uploaded 12 dec 2026/i }));
    release();
    await reload;
    expect(screen.queryByRole('img', { name: /uploaded 12 dec 2026/i })).not.toBeInTheDocument();
  });
});
