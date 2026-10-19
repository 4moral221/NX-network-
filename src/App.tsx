import { Component, ReactNode, Suspense, lazy } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';

// Lazy loading to ensure the main chunk is small and app doesn't hang on 'INITIALIZING' screen for slow connections
import ThemeSwitcher from './components/ThemeSwitcher';
import NetworkStatus from './components/NetworkStatus';
import DeveloperGuard from './components/DeveloperGuard';

const LandingPage = lazy(() => import('./pages/landing/LandingPage'));
const MerchantPortal = lazy(() => import('./pages/merchant/MerchantPortal'));
const PartnersPortal = lazy(() => import('./pages/partners_portal/PartnersPortal'));
const FmcgsPortal = lazy(() => import('./pages/fmcgs_portal/FmcgsPortal'));
const AdminPortal = lazy(() => import('./pages/admin/AdminPortal'));
const ControlCenter = lazy(() => import('./pages/control/ControlCenter'));
const PwaApp = lazy(() => import('./pages/pwa/PwaApp'));
const FmcgOnboarding = lazy(() => import('./pages/fmcg_onboarding/OnboardingApp'));
const ApiDocs = lazy(() => import('./pages/docs/ApiDocs'));
const LogisticsApiDocs = lazy(() => import('./pages/docs/LogisticsApiDocs'));
const SalesAnalyticsApiDocs = lazy(() => import('./pages/docs/SalesAnalyticsApiDocs'));
const TermsPage = lazy(() => import('./pages/landing/TermsPage'));
const PrivacyPage = lazy(() => import('./pages/landing/PrivacyPage'));
const HelpPage = lazy(() => import('./pages/landing/HelpPage'));

class ErrorBoundary extends Component<{children: ReactNode}, {hasError: boolean, error: Error | null}> {
  public state: {hasError: boolean, error: Error | null} = { hasError: false, error: null };
  public props: {children: ReactNode};

  constructor(props: {children: ReactNode}) {
    super(props);
    this.props = props;
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  render() {
    if (this.state.hasError) {
      const errorStr = this.state.error?.toString() || '';
      const isChunkLoadFailed = 
        errorStr.includes('Failed to fetch dynamically imported module') ||
        errorStr.includes('Loading chunk') ||
        errorStr.includes('ChunkLoadError') ||
        errorStr.includes('preload');

      return (
        <div className="min-h-[100dvh] bg-[#FAF8F5] text-[#141311] flex flex-col items-center justify-center p-6 text-center font-sans">
          <div className="w-full max-w-md bg-white border border-[#E8E5DF] p-8 rounded-2xl shadow-sm relative overflow-hidden">
            <div className="relative z-10 space-y-6">
              <div className="w-12 h-12 rounded-full bg-amber-500/10 border border-amber-500/20 flex items-center justify-center mx-auto text-amber-600 text-xl font-bold font-mono">
                !
              </div>
              
              <div className="space-y-2">
                <h2 className="text-base font-semibold text-[#141311]">
                  {isChunkLoadFailed ? 'New Updates Available' : 'Something went wrong'}
                </h2>
                <p className="text-xs text-[#78756E] leading-relaxed">
                  {isChunkLoadFailed 
                    ? 'A newer version of NX Network is live. Let\'s pull the latest secure assets.' 
                    : 'An unexpected application error has been intercepted.'}
                </p>
              </div>

              <div className="bg-[#FAF8F5] border border-[#E8E5DF] p-4 rounded-xl text-left overflow-auto max-h-48">
                <pre className="font-mono text-[11px] text-red-600 whitespace-pre-wrap">{errorStr}</pre>
                {this.state.error?.stack && (
                  <pre className="font-mono text-[10px] text-[#78756E] whitespace-pre-wrap mt-2 select-all leading-normal">
                    {this.state.error.stack}
                  </pre>
                )}
              </div>

              <button
                id="error-reload-btn"
                onClick={() => window.location.reload()}
                className="w-full py-3 bg-[#141311] text-[#FAF8F5] text-xs font-semibold rounded-full hover:opacity-90 active:scale-[0.98] transition-all cursor-pointer shadow-xs"
              >
                Reload Application
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children ?? null;
  }
}

export default function App() {
  const getTarget = () => {
    const envTarget = import.meta.env.VITE_APP_TARGET;
    if (envTarget) {
      if (envTarget === 'landing') {
        return 'main';
      }
      return envTarget;
    }

    if (typeof window !== 'undefined' && window.location) {
      let hostname = window.location.hostname.toLowerCase();
      
      // Development and cloud preview environments default to unified routes
      if (
        hostname.includes('localhost') || 
        hostname.includes('127.0.0.1') || 
        hostname.includes('.run.app') || 
        hostname.includes('aistudio') ||
        hostname.includes('webcontainer')
      ) {
        return undefined;
      }
      
      // Strip Vercel / domain suffix to inspect subdomain only
      if (hostname.endsWith('.vercel.app')) {
        hostname = hostname.slice(0, -11);
      } else if (hostname.endsWith('.app')) {
        hostname = hostname.slice(0, -4);
      }

      // Check specific subdomain prefixes rather than loose substrings
      const parts = hostname.split('.');
      const sub = parts.length > 1 ? parts[0] : hostname;

      if (sub === 'admin' || sub.includes('admin')) {
        return 'admin';
      }
      if (sub === 'pwa' || sub.includes('pwa')) {
        return 'pwa';
      }
      if (sub === 'partners' || sub.includes('partners')) {
        return 'partners';
      }
      if (sub.includes('fmcg')) {
        return 'fmcg';
      }
      if (sub === 'merchant' || sub === 'hub' || sub.startsWith('merchant-') || sub.startsWith('hub-')) {
        return 'merchant';
      }
      if (sub === 'landing' || sub === 'main') {
        return 'main';
      }
    }

    return undefined;
  };

  const target = getTarget();

  // Common universal routes accessible from any portal or subdomain
  const commonRoutes = (
    <>
      <Route path="/pwa/*" element={<Navigate to="/app" replace />} />
      <Route path="/pwa" element={<Navigate to="/app" replace />} />
    <>
      <Route path="/terms" element={<TermsPage />} />
      <Route path="/privacy" element={<PrivacyPage />} />
      <Route path="/help" element={<HelpPage />} />
      <Route path="/docs/logistics-partners" element={<DeveloperGuard><LogisticsApiDocs /></DeveloperGuard>} />
      <Route path="/docs" element={<DeveloperGuard><ApiDocs /></DeveloperGuard>} />
      <Route path="/docs/logistics" element={<DeveloperGuard><LogisticsApiDocs /></DeveloperGuard>} />
      <Route path="/docs/sales-analytics" element={<DeveloperGuard><SalesAnalyticsApiDocs /></DeveloperGuard>} />
    </>
  );

  const getRoutes = () => {
    if (target === 'admin') {
      return (
        <>
          <Route path="/admin/*" element={<AdminPortal />} />
          <Route path="/control" element={<ControlCenter />} />
          {commonRoutes}
          <Route path="/" element={<Navigate to="/admin" replace />} />
        </>
      );
    }
    if (target === 'pwa') {
      return (
        <>
          <Route path="/hub/*" element={<MerchantPortal />} />
          <Route path="/app/*" element={<PwaApp />} />
          {commonRoutes}
          <Route path="/" element={<Navigate to="/app" replace />} />
        </>
      );
    }
    if (target === 'partners') {
      return (
        <>
          <Route path="/partners/*" element={<PartnersPortal />} />
          {commonRoutes}
          <Route path="/" element={<Navigate to="/partners" replace />} />
        </>
      );
    }
    if (target === 'fmcg') {
      return (
        <>
          <Route path="/fmcgs/*" element={<FmcgsPortal />} />
          {commonRoutes}
          <Route path="/" element={<Navigate to="/fmcgs" replace />} />
        </>
      );
    }
    if (target === 'merchant') {
      return (
        <>
          <Route path="/hub/*" element={<MerchantPortal />} />
          {commonRoutes}
          <Route path="/" element={<Navigate to="/hub" replace />} />
        </>
      );
    }
    if (target === 'main') {
      return (
        <>
          <Route path="/" element={<LandingPage />} />
          <Route path="/fmcg-onboarding" element={<FmcgOnboarding />} />
          <Route path="/hub/*" element={<MerchantPortal />} />
          <Route path="/partners/*" element={<PartnersPortal />} />
          <Route path="/fmcgs/*" element={<FmcgsPortal />} />
          <Route path="/app/*" element={<PwaApp />} />
          {commonRoutes}
        </>
      );
    }

    // Default Unified Build (All views accessible)
    return (
      <>
        <Route path="/" element={<LandingPage />} />
        <Route path="/fmcg-onboarding" element={<FmcgOnboarding />} />
        <Route path="/hub/*" element={<MerchantPortal />} />
        <Route path="/partners/*" element={<PartnersPortal />} />
        <Route path="/fmcgs/*" element={<FmcgsPortal />} />
        <Route path="/admin/*" element={<AdminPortal />} />
        <Route path="/app/*" element={<PwaApp />} />
        <Route path="/control" element={<ControlCenter />} />
        {commonRoutes}
      </>
    );
  };

  return (
    <ErrorBoundary>
      <Router>
        <NetworkStatus />
        <ThemeSwitcher />
        <Suspense fallback={null}>
          <Routes>
            {getRoutes()}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </Router>
    </ErrorBoundary>
  );
}
