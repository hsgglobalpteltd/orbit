import React, { Suspense, lazy, useEffect, useState } from 'react';
import { IconLogout } from '@tabler/icons-react';
import { Box, Button, Center, Flex, Group, Loader, Text } from '@mantine/core';
import { useAuth } from './core/context/AuthContext';
import { Header } from './core/ui/Header';
import { Footer } from './core/ui/Footer';
import {
  forwardToOrbitPanel,
  isDesktopViewport,
} from '../../shared/lib/viewportRedirect';
import { PinAuthOverlay } from './portal/PinAuthOverlay';
import { AppsGrid } from './portal/AppsGrid';
import { APP_REGISTRY, type AppRegistryItem } from './core/types/auth';
import { flushOaOutbox, syncOaFulfillmentVersions } from './core/lib/offlineQueue';
import { UnderConstructionView } from '../../shared/components/UnderConstructionView';
import { WORKER_URL } from './core/api/client';
import {
  fetchLiveStatusKeys,
  isBlockedUnderConstruction,
} from '../../shared/lib/underConstruction';

const App2Picker = lazy(() =>
  import('./apps/Picker-App').then((m) => ({ default: m.App2Picker }))
);
const App3Driver = lazy(() =>
  import('./apps/Driver-App').then((m) => ({ default: m.App3Driver }))
);
const TiktokApp = lazy(() =>
  import('./apps/Tiktok-App').then((m) => ({ default: m.TiktokApp }))
);
const WarehouseApp = lazy(() =>
  import('./apps/Warehouse-App').then((m) => ({ default: m.WarehouseApp }))
);

const PageLoader: React.FC = () => (
  <Center h="100%" w="100%" bg="#F8FAFC">
    <Loader size="sm" />
  </Center>
);

function getGmt8Greeting(): string {
  const gmt8Hour = new Date(Date.now() + 8 * 3_600_000).getUTCHours();
  if (gmt8Hour >= 5 && gmt8Hour < 12) return 'Good Morning,';
  if (gmt8Hour >= 12 && gmt8Hour < 17) return 'Good Afternoon,';
  if (gmt8Hour >= 17 && gmt8Hour < 21) return 'Good Evening,';
  return 'Good Night,';
}

export const App: React.FC = () => {
  const [isDesktop, setIsDesktop] = useState(isDesktopViewport);
  const [activeApp, setActiveApp] = useState<AppRegistryItem | null>(() => {
    try {
      const path = window.location.pathname;
      if (path.startsWith('/picker')) {
        return APP_REGISTRY.find((a) => a.moduleCode === 'Picker-App') || null;
      }
      if (path.startsWith('/driver')) {
        return APP_REGISTRY.find((a) => a.moduleCode === 'Driver-App') || null;
      }
      if (path.startsWith('/tiktok')) {
        return APP_REGISTRY.find((a) => a.moduleCode === 'Tiktok-App') || null;
      }
      if (path.startsWith('/warehouse')) {
        return APP_REGISTRY.find((a) => a.moduleCode === 'Warehouse-App') || null;
      }
      const saved = sessionStorage.getItem('ib_active_app_code');
      if (saved) {
        return APP_REGISTRY.find((a) => a.moduleCode === saved) || null;
      }
    } catch {}
    return null;
  });
  const { currentUser, isAuthenticated, isLoading, refreshAuth, logout } = useAuth();
  const [liveKeys, setLiveKeys] = useState<string[] | undefined>(undefined);

  useEffect(() => {
    void fetchLiveStatusKeys(WORKER_URL).then(setLiveKeys);
  }, [isAuthenticated]);

  useEffect(() => {
    if (isDesktop) {
      forwardToOrbitPanel();
    }
  }, [isDesktop]);

  useEffect(() => {
    const handleResize = () => {
      const nextDesktop = isDesktopViewport();
      setIsDesktop(nextDesktop);
      if (nextDesktop) {
        forwardToOrbitPanel();
      }
    };

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    if (import.meta.env.PROD && 'serviceWorker' in navigator) {
      void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    }
    void flushOaOutbox();
    void syncOaFulfillmentVersions(false);

    const onOnline = () => {
      void flushOaOutbox();
      void syncOaFulfillmentVersions(true);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        void flushOaOutbox();
        void syncOaFulfillmentVersions(false);
      }
    };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibility);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        void flushOaOutbox();
        void syncOaFulfillmentVersions(false);
      }
    }, 60_000);

    return () => {
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(timer);
    };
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
    return <PageLoader />;
  }

  if (isLoading) {
    return <PageLoader />;
  }

  if (!isAuthenticated) {
    return <PinAuthOverlay />;
  }

  if (isBlockedUnderConstruction(liveKeys, 'app:OA', null, currentUser?.roles)) {
    return <UnderConstructionView />;
  }

  if (effectiveApp) {
    if (
      isBlockedUnderConstruction(
        liveKeys,
        'app:OA',
        `oa:${effectiveApp.moduleCode}`,
        currentUser?.roles
      )
    ) {
      return (
        <UnderConstructionView
          onBack={handleBackToHub}
          backLabel="Back to Orbit Apps"
        />
      );
    }
    if (effectiveApp.moduleCode === 'Picker-App') {
      return (
        <Suspense fallback={<PageLoader />}>
          <App2Picker onBack={handleBackToHub} />
        </Suspense>
      );
    }
    if (effectiveApp.moduleCode === 'Driver-App') {
      return (
        <Suspense fallback={<PageLoader />}>
          <App3Driver onBack={handleBackToHub} />
        </Suspense>
      );
    }
    if (effectiveApp.moduleCode === 'Tiktok-App') {
      return (
        <Suspense fallback={<PageLoader />}>
          <TiktokApp onBack={handleBackToHub} />
        </Suspense>
      );
    }
    if (effectiveApp.moduleCode === 'Warehouse-App') {
      return (
        <Suspense fallback={<PageLoader />}>
          <WarehouseApp onBack={handleBackToHub} liveKeys={liveKeys} />
        </Suspense>
      );
    }
  }

  return (
    <Flex direction="column" h="100%" w="100%" bg="#F8FAFC" style={{ userSelect: 'none' }}>
      <Header title="Orbit Apps" onRefresh={refreshAuth} />

      <Box
        component="main"
        flex={1}
        px="lg"
        pt="md"
        pb="xl"
        w="100%"
        maw={480}
        mx="auto"
        style={{ display: 'flex', flexDirection: 'column', overflowY: 'auto' }}
      >
        {currentUser && (
          <Group
            justify="space-between"
            align="center"
            gap="xs"
            pb="sm"
            mb="lg"
            wrap="nowrap"
            style={{ borderBottom: '1px solid #E2E8F0' }}
          >
            <Text size="xs" fw={500} c="dimmed" truncate>
              {getGmt8Greeting()}{' '}
              <Text span fw={700} c="dark">
                {currentUser.name || 'User'}
              </Text>
            </Text>
            <Button
              variant="default"
              size="compact-xs"
              color="red"
              c="red.6"
              leftSection={<IconLogout size={14} stroke={2} />}
              onClick={logout}
              style={{ flexShrink: 0 }}
            >
              Logout
            </Button>
          </Group>
        )}
        <AppsGrid onSelectApp={(app) => setActiveApp(app)} />
      </Box>

      <Footer showWelcome={false} showLogout={false} />
    </Flex>
  );
};
