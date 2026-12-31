import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import App from './App.tsx';
import '@fontsource-variable/inter/opsz.css';
import './index.css';
import './styles/studio.css';
import './styles/website.css';
import './styles/member.css';
import './styles/staff.css';
import './styles/desk.css';
import { Toaster } from 'react-hot-toast';
// Install overlays are only needed after an install tap: keep them out of the main bundle
const InstallProgressOverlay = lazy(() => import('./components/InstallProgressOverlay'));
const IOSInstallGuide = lazy(() => import('./components/IOSInstallGuide'));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30 * 1000, // 30 seconds fresh cache
      gcTime: 5 * 60 * 1000, // 5 minutes garbage collection
      refetchOnWindowFocus: true,
      retry: 1,
    },
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
      <Suspense fallback={null}>
        <InstallProgressOverlay />
        <IOSInstallGuide />
      </Suspense>
      <Toaster position="top-right" toastOptions={{ duration: 3500, className: 'app-toast' }} />
    </QueryClientProvider>
  </StrictMode>
);

// Register Service Worker for PWA 1-click install prompt
if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => {
      console.log('ServiceWorker registration error:', err);
    });
  });
}
