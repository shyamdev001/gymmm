import FeatureGate from './components/FeatureGate';
import { useState, useEffect, lazy, Suspense, useRef } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation, useNavigate, Outlet } from 'react-router-dom';
import PageLoader from './components/PageLoader';
import ProtectedRoute from './components/ProtectedRoute';
import ErrorBoundary from './components/ErrorBoundary';
import { isStandaloneApp } from './utils/pwaInstall';
import { useAuthStore, canOpenSection, hasPermissionAction } from './store/useAuthStore';

// Lazy-load layout components — not needed on admin routes, keeps main bundle smaller
const Footer = lazy(() => import('./components/Footer'));
const WebsiteNavbar = lazy(() => import('./components/WebsiteNavbar'));

// Lazy load page components
const Home = lazy(() => import('./components/Home'));
const About = lazy(() => import('./components/About'));
const Contact = lazy(() => import('./components/Contact'));
const Gallery = lazy(() => import('./components/Gallery'));
const StorePage = lazy(() => import('./components/StorePage'));
const RegistrationForm = lazy(() => import('./components/RegistrationForm'));

// If the user lands on the admin route, start downloading the chunk immediately
// so it's ready by the time React and the router finish booting.
if (window.location.pathname.startsWith('/admin')) {
  import('./components/AdminPanel');
}
const AdminPanel = lazy(() => import('./components/AdminPanel'));
const AdminLogin = lazy(() => import('./components/AdminLogin'));
const ResetPassword = lazy(() => import('./components/ResetPassword'));
const ThankYou = lazy(() => import('./components/ThankYou'));
const ThankYouPage = lazy(() => import('./components/ThankYouPage'));
const RenewalForm = lazy(() => import('./components/RenewalForm'));
const PaymentDetails = lazy(() => import('./components/PaymentDetails'));
const CheckInPage = lazy(() => import('./components/CheckInPage'));
const MemberPortal = lazy(() => import('./components/MemberPortal'));
const NotFound = lazy(() => import('./components/NotFound'));

/**
 * Inner app component that has access to the router context.
 * Adds page-transition animation keyed to the current route.
 */

const AdminSkeleton = () => {
  const staff = useAuthStore((st) => st.staff);
  const canSeeDashboard = canOpenSection(staff, 'dashboard');
  const canSeeRevenue = canSeeDashboard && (hasPermissionAction(staff, 'viewRevenue') || canOpenSection(staff, 'revenue'));

  return (
    <div className="flex h-app bg-slate-100 overflow-hidden">
      {/* Sidebar Skeleton */}
      <div className="hidden lg:block w-64 bg-white h-full border-r border-slate-200/80">
        <div className="h-16 px-5 border-b border-slate-100 flex items-center">
          <div className="h-6 w-32 bg-slate-200 animate-pulse rounded-lg"></div>
        </div>
        <div className="p-4 space-y-3">
          {[...Array(6)].map((_, i) => (
            <div key={i} className="h-10 bg-slate-100 animate-pulse rounded-xl"></div>
          ))}
        </div>
      </div>

      {/* Main Content Skeleton */}
      <div className="flex-1 overflow-auto">
        <div className="w-full max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-6 lg:py-8">
          <div className="flex flex-col gap-6 pb-12 animate-tabFade">
            <div className="relative overflow-hidden bg-white rounded-2xl p-5 sm:p-6 border border-slate-200/80 shadow-sm">
              <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-6">
                {canSeeDashboard ? (
                  <div className="space-y-1.5">
                    <div className="inline-flex items-center gap-2 px-2.5 py-1 bg-brand-50 border border-brand-200/80 rounded-full mb-1">
                      <span className="inline-flex rounded-full h-1.5 w-1.5 bg-brand-500"></span>
                      <span className="text-[12.5px] font-bold text-brand-800">Overview</span>
                    </div>
                    <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
                      Dashboard Overview
                    </h2>
                    {/* THIS is the Lighthouse LCP element. Painting it immediately here makes LCP = FCP. */}
                    <p className="text-sm font-medium text-slate-500">
                      {canSeeRevenue
                        ? 'Real-time membership analytics, attendance, and revenue metrics.'
                        : 'Real-time membership analytics and attendance overview.'}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <div className="h-7 w-52 bg-slate-200 animate-pulse rounded-lg" />
                    <div className="h-4 w-72 bg-slate-100 animate-pulse rounded-md" />
                  </div>
                )}

                {/* Revenue Skeleton — only shown when permitted */}
                {canSeeRevenue && (
                  <div className="flex items-center gap-3 w-full sm:w-auto">
                    <div className="bg-slate-50 border border-slate-200/80 rounded-2xl p-4 sm:p-5 flex items-center gap-4 w-full sm:w-auto shadow-sm">
                      <div className="w-12 h-12 rounded-xl bg-emerald-600/20 flex items-center justify-center">
                        <div className="w-6 h-6 rounded-full bg-emerald-600/40 animate-pulse"></div>
                      </div>
                      <div>
                        <p className="text-[12.5px] font-bold text-slate-500">Gross revenue</p>
                        <div className="h-8 w-28 bg-slate-200 animate-pulse rounded-md mt-1 mb-0.5"></div>
                        <p className="text-[10px] font-semibold text-emerald-600">
                          Lifetime confirmed collections
                        </p>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

/** Redirect to `to`, keeping the query string (e.g. ?section=members) */
const KeepQueryRedirect = ({ to }: { to: string }) => {
  const { search } = useLocation();
  return <Navigate to={`${to}${search}`} replace />;
};

// Navbar/footer stay mounted across navigations; only the page body re-animates.
const PublicLayout = () => {
  const { pathname } = useLocation();
  const brand = useBrand();
  const [navState, setNavState] = useState({ path: pathname, count: 0 });
  if (navState.path !== pathname) {
    setNavState({ path: pathname, count: navState.count + 1 });
  }

  return (
    <div className="min-h-screen flex flex-col bg-[rgb(var(--paper))] text-slate-900">
      {navState.count > 0 && (
        <>
          <div
            key={`progress-${navState.count}`}
            aria-hidden="true"
            className="pointer-events-none fixed top-0 inset-x-0 h-[3px] z-[75] bg-gradient-to-r from-brand-500/40 via-brand-400 to-brand-500 route-progress-bar"
          />
          <div
            key={`shutter-${navState.count}`}
            aria-hidden="true"
            className="pointer-events-none fixed inset-0 z-[45] bg-[rgb(var(--paper))] flex items-center justify-center route-shutter-lift"
          >
            <span className="headline select-none text-[clamp(36px,6vw,64px)] font-medium  tracking-[-0.035em] text-slate-300">
              {brand.shortName}
            </span>
          </div>
        </>
      )}
      <WebsiteNavbar />
      <Suspense fallback={<PageLoader />}>
        {/* The page itself: one main landmark, so screen readers can skip the menu */}
        <main key={pathname} id="main" className="page-transition flex flex-col flex-1">
          <Outlet />
        </main>
      </Suspense>
      <Footer />
    </div>
  );
};

function AnimatedRoutes({ setIsAdminLoggedIn }: { setIsAdminLoggedIn: (v: boolean) => void }) {
  const brand = useBrand();
  const location = useLocation();
  const navigate = useNavigate();
  const prevPathRef = useRef(location.pathname);

  // If installed on iOS/Android Home Screen and opened on root "/", redirect to Member Portal
  // if member token exists or if standalone member PWA is detected
  // Only on app LAUNCH (once per session), and only for a signed-in user. Redirecting every
  // visit to '/' trapped installs of the public website: tapping Home always bounced to /member.
  useEffect(() => {
    if (location.pathname !== '/' || !isStandaloneApp()) return;
    if (sessionStorage.getItem('pwa_launch_routed')) return;
    sessionStorage.setItem('pwa_launch_routed', '1');
    if (localStorage.getItem('member_session') === '1') {
      navigate('/member', { replace: true });
    } else if (localStorage.getItem('admin_session') === '1') {
      // '/admin' is the real route ('/admin/dashboard' hit the catch-all → '/' → loop)
      navigate('/admin', { replace: true });
    }
    // No session: stay on the public site this app was installed from
  }, [location.pathname, navigate]);

  useEffect(() => {
    if (location.pathname !== prevPathRef.current) {
      prevPathRef.current = location.pathname;
      // Scroll to top on route change, smoothly
      window.scrollTo({ top: 0, behavior: 'auto' }); // instant jump: smooth scroll fights the page fade-in
    }

    // Dynamically adjust manifest, title, theme variables, and favicon for standalone PWA vs public site
    const isAdminApp = location.pathname.startsWith('/admin');
    const isMemberApp = location.pathname === '/member' || location.pathname.startsWith('/member/');

    document.querySelector('link[rel="manifest"]')?.setAttribute(
      'href', isAdminApp ? '/manifest-admin.json' : isMemberApp ? '/manifest-member.json' : '/manifest.json');
    // iPhone uses this as the Home Screen name when the user taps "Add to Home Screen"
    document.querySelector('meta[name="apple-mobile-web-app-title"]')?.setAttribute(
      'content', isAdminApp ? `${brand.name} Admin` : isMemberApp ? `${brand.name} Member` : brand.name);
    // One world for every surface: Studio (src/styles/studio.css)
    document.body.dataset.surface = 'studio';
    const appliedTheme = applyThemeToDom(brand.theme, false);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', LABEL_PAPER_HEX);
    updateDynamicFavicon(brand.logoUrl, appliedTheme.surface);
  }, [location.pathname, brand.name, brand.logoUrl, brand.theme]);

  return (
    <div className="flex flex-col flex-1">
      {/* key: a crash on one page must not keep showing the error screen after navigating away */}
      <ErrorBoundary key={location.pathname}>
        <Routes location={location}>
          {/* Admin routes — no navbar/footer */}
          <Route
            path="/admin/login"
            element={<AdminLogin onLogin={() => setIsAdminLoggedIn(true)} />}
          />
          <Route
            path="/admin"
            element={
              <ProtectedRoute>
                <Suspense fallback={<AdminSkeleton />}>
                  <AdminPanel />
                </Suspense>
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/reset-password/:token"
            element={<ResetPassword />}
          />
          {/* Old or guessed admin links (e.g. /admin/dashboard) open the panel */}
          <Route path="/admin/*" element={<KeepQueryRedirect to="/admin" />} />

          {/* Dedicated Check-In Kiosk Route — standalone, no public navbar or footer */}
          <Route
            path="/check-in"
            element={<CheckInPage />}
          />
          {/* Dedicated Member Portal PWA Route */}
          <Route
            path="/member"
            element={<MemberPortal />}
          />
          <Route path="/member/*" element={<KeepQueryRedirect to="/member" />} />

          {/* Public routes — with navbar & footer via PublicLayout */}
          <Route element={<PublicLayout />}>
            <Route path="/" element={<Home />} />
            <Route path="/about" element={<About />} />
            <Route path="/gallery" element={<Gallery />} />
            <Route path="/contact" element={<Contact />} />
            <Route
              path="/join"
              element={
                <FeatureGate feature="onlineJoin">
                  <div className="pt-20">
                    <div className="container mx-auto px-4 py-8 flex-grow">
                      <RegistrationForm />
                    </div>
                  </div>
                </FeatureGate>
              }
            />
            <Route
              path="/thank-you"
              element={
                <div className="pt-20">
                  <div className="container mx-auto px-4 py-8 flex-grow">
                    <ThankYou />
                  </div>
                </div>
              }
            />
            <Route
              path="/renewal-thank-you"
              element={
                <div className="pt-20">
                  <div className="container mx-auto px-4 py-8 flex-grow">
                    <ThankYouPage />
                  </div>
                </div>
              }
            />
            <Route
              path="/renew-membership/:token"
              element={
                <FeatureGate feature="memberRenewal">
                  <div className="pt-20">
                    <div className="container mx-auto px-4 py-8 flex-grow">
                      <RenewalForm />
                    </div>
                  </div>
                </FeatureGate>
              }
            />
            <Route
              path="/payment/:orderId"
              element={
                <div className="pt-20">
                  <div className="container mx-auto px-4 py-8 flex-grow">
                    <PaymentDetails />
                  </div>
                </div>
              }
            />
            <Route
              path="/store"
              element={
                <FeatureGate feature="store">
                  <div className="pt-16">
                    <StorePage />
                  </div>
                </FeatureGate>
              }
            />
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
      </ErrorBoundary>
    </div>
  );
}

import OfflineBanner from './components/OfflineBanner';
import DialogHost from './components/DialogHost';
import { useBrand } from './hooks/useBrand';
import { applyThemeToDom, updateDynamicFavicon, LABEL_PAPER_HEX } from './utils/theme';

function App() {
  const [isAdminLoggedIn, setIsAdminLoggedIn] = useState(false);

  // Suppress lint warning — isAdminLoggedIn kept for potential future use
  void isAdminLoggedIn;

  return (
    <Router>
      <div className="min-h-screen bg-[color:var(--surface-dark-hex)] flex flex-col">
        <Suspense fallback={<PageLoader message="Loading page..." />}>
          <AnimatedRoutes setIsAdminLoggedIn={setIsAdminLoggedIn} />
        </Suspense>
        <OfflineBanner />
        <DialogHost />
      </div>
    </Router>
  );
}

export default App;