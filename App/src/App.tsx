import React, { Suspense, lazy, useEffect, useState } from 'react';
import { LogOut } from 'lucide-react';
import { useAuth } from './core/context/AuthContext';
import { Header } from './core/ui/Header';
import { Footer } from './core/ui/Footer';
import { DesktopView } from './portal/DesktopView';
import { PinAuthOverlay } from './portal/PinAuthOverlay';
import { AppsGrid } from './portal/AppsGrid';
import { APP_REGISTRY, type AppRegistryItem } from './core/types/auth';

const App2Picker = lazy(() =>
  import('./apps/app2-Picker').then((m) => ({ default: m.App2Picker }))
);
const App3Driver = lazy(() =>
  import('./apps/app3-Driver').then((m) => ({ default: m.App3Driver }))
);
const TiktokApp = lazy(() =>
  import('./apps/tiktok').then((m) => ({ default: m.TiktokApp }))
);

const PageLoader: React.FC = () => (
  <div className="h-full w-full flex items-center justify-center bg-[#F8FAFC]">
    <div className="w-8 h-8 rounded-full border-2 border-slate-300 border-t-blue-600 animate-spin" />
  </div>
);

export const App: React.FC = () => {
  const [isDesktop, setIsDesktop] = useState(window.innerWidth > 600);
  const [activeApp, setActiveApp] = useState<AppRegistryItem | null>(() => {
    try {
      const path = window.location.pathname;
      if (path.startsWith('/picker')) {
        return APP_REGISTRY.find((a) => a.moduleCode === 'app2-Picker') || null;
      }
      if (path.startsWith('/driver')) {
        return APP_REGISTRY.find((a) => a.moduleCode === 'app3-Driver') || null;
      }
      if (path.startsWith('/tiktok')) {
        return APP_REGISTRY.find((a) => a.moduleCode === 'tiktok') || null;
      }
      const saved = sessionStorage.getItem('ib_active_app_code');
      if (saved) {
        return APP_REGISTRY.find((a) => a.moduleCode === saved) || null;
      }
    } catch {}
    return null;
  });
  const { currentUser, isAuthenticated, isLoading, refreshAuth, logout } = useAuth();

  useEffect(() => {
    const handleResize = () => {
      setIsDesktop(window.innerWidth > 600);
    };

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const effectiveApp = isAuthenticated ? activeApp : null;

  useEffect(() => {
    if (effectiveApp) {
      sessionStorage.setItem('ib_active_app_code', effectiveApp.moduleCode);
    } else {
      sessionStorage.removeItem('ib_active_app_code');
    }
  }, [effectiveApp]);

  const handleBackToHub = () => {
    setActiveApp(null);
    if (window.location.pathname !== '/' || window.location.hash) {
      window.history.pushState(null, '', '/');
    }
  };

  if (isDesktop) {
    return <DesktopView />;
  }

  if (isLoading) {
    return <PageLoader />;
  }

  if (!isAuthenticated) {
    return <PinAuthOverlay />;
  }

  if (effectiveApp) {
    if (effectiveApp.moduleCode === 'app2-Picker') {
      return (
        <Suspense fallback={<PageLoader />}>
          <App2Picker onBack={handleBackToHub} />
        </Suspense>
      );
    }
    if (effectiveApp.moduleCode === 'app3-Driver') {
      return (
        <Suspense fallback={<PageLoader />}>
          <App3Driver onBack={handleBackToHub} />
        </Suspense>
      );
    }
    if (effectiveApp.moduleCode === 'tiktok') {
      return (
        <Suspense fallback={<PageLoader />}>
          <TiktokApp onBack={handleBackToHub} />
        </Suspense>
      );
    }
  }

  return (
    <div className="flex flex-col h-full w-full bg-[#F8FAFC] select-none">
      <Header title="Orbit Apps" onRefresh={refreshAuth} />

      <main className="flex-1 flex flex-col px-5 pt-4 pb-6 max-w-[480px] w-full mx-auto overflow-y-auto">
        {currentUser && (
          <div className="flex items-center justify-between gap-2 mb-4">
            <div className="text-[12px] font-medium text-slate-500 truncate">
              Welcome, <span className="font-bold text-slate-800">{currentUser.name || 'User'}</span>
            </div>
            <button
              onClick={logout}
              className="inline-flex items-center justify-center gap-1.5 py-1 px-3 rounded-lg border border-slate-200 bg-white text-red-500 text-[11px] font-bold cursor-pointer shrink-0 shadow-xs active:bg-red-50 active:border-red-200 active:scale-95 transition-all"
            >
              <LogOut className="w-3.5 h-3.5 stroke-[2.5]" />
              <span>Logout</span>
            </button>
          </div>
        )}
        <AppsGrid onSelectApp={(app) => setActiveApp(app)} />
      </main>

      <Footer showWelcome={false} showLogout={false} />
    </div>
  );
};
