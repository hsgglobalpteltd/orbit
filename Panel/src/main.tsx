import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MantineProvider } from "@mantine/core";
import { Notifications } from "@mantine/notifications";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import "@mantine/core/styles.css";
import "@mantine/notifications/styles.css";
import "@mantine/tiptap/styles.css";
import "./styles/nav.css";
import { theme } from "./theme";
import { router } from "./router";
import { startOrbitPwaAndFavicon } from "../../shared/lib/favicon-switcher";
import { enforceDesktopOrForwardToOA } from "../../shared/lib/viewportRedirect";
import { UpdateAvailableModal } from "../../shared/components/UpdateAvailableModal";
import { IdleScreenOverlay, isPanelIdle } from "./components/IdleScreenOverlay";
import { fetchPanelSyncSettings } from "./lib/api";
import { getIdbVersions } from "../../shared/lib/offlineSync";
import { isAuthenticated } from "./lib/session";
import {
  getActiveModulesForPath,
  hydrateQueryClientFromIndexedDb,
  PANEL_DB_NAME,
  persistQueryToIndexedDb,
  syncOfflineBootstrap,
  syncPanelVersions,
} from "./lib/offlineDb";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      gcTime: 24 * 60 * 60_000,
      retry: (failureCount) =>
        typeof navigator !== "undefined" && !navigator.onLine ? false : failureCount < 1,
      refetchOnWindowFocus: true,
      refetchInterval: false,
    },
  },
});

// Hydrate TanStack Query from IndexedDB (no 5MB localStorage limit), then sync in background
void hydrateQueryClientFromIndexedDb(queryClient).then(() => {
  void syncOfflineBootstrap(queryClient);
});

const persistTimers = new Map<string, number>();
queryClient.getQueryCache().subscribe((event) => {
  const q = event?.query;
  if (!q || q.state.status !== "success" || q.state.data === undefined) return;
  const keyStr = JSON.stringify(q.queryKey);
  const prev = persistTimers.get(keyStr);
  if (prev) window.clearTimeout(prev);
  const timer = window.setTimeout(() => {
    persistTimers.delete(keyStr);
    void persistQueryToIndexedDb(q.queryKey as unknown[], q.state.data, q.state.dataUpdatedAt);
  }, 300);
  persistTimers.set(keyStr, timer);
});

if (typeof window !== "undefined") {
  window.addEventListener("db-refresh", () => {
    void syncPanelVersions(queryClient, true);
    void syncOfflineBootstrap(queryClient, true);
  });
  window.addEventListener("online", () => {
    void syncPanelVersions(queryClient, true);
    void queryClient.invalidateQueries();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && navigator.onLine && !isPanelIdle()) {
      void syncPanelVersions(queryClient, false);
    }
  });
  let syncTimerId: number | null = null;
  const startSyncTimer = (minutes: number) => {
    if (syncTimerId !== null) window.clearInterval(syncTimerId);
    const ms = Math.max(1, minutes) * 60_000;
    syncTimerId = window.setInterval(() => {
      if (document.visibilityState === "visible" && navigator.onLine && !isPanelIdle()) {
        void syncPanelVersions(queryClient, false);
      }
    }, ms);
  };
  startSyncTimer(5);
  if (isAuthenticated()) {
    void fetchPanelSyncSettings()
      .then((res) => {
        const mins = Number(res?.sync_interval_minutes);
        if (Number.isFinite(mins) && mins >= 1) startSyncTimer(mins);
      })
      .catch(() => undefined);
  }
  window.addEventListener("orbit-sync-settings-updated", (e: Event) => {
    const detail = (e as CustomEvent<{ sync_interval_minutes?: number }>).detail;
    const mins = Number(detail?.sync_interval_minutes);
    if (Number.isFinite(mins) && mins >= 1) startSyncTimer(mins);
  });
  router.subscribe("onResolved", (event) => {
    if (!navigator.onLine || !isAuthenticated()) return;
    const pathname = event.toLocation?.pathname || window.location.pathname || "/";
    void (async () => {
      try {
        const activeModules = getActiveModulesForPath(pathname);
        const versions = await getIdbVersions(PANEL_DB_NAME);
        if (activeModules.some((mod) => versions[mod]?.stale === true)) {
          await syncPanelVersions(queryClient, false, pathname);
        }
      } catch {
        // Non-blocking background sync on route resolve
      }
    })();
  });
  if (import.meta.env.PROD && "serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    });
  }
}

if (!enforceDesktopOrForwardToOA()) {
  startOrbitPwaAndFavicon();

  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <MantineProvider theme={theme} defaultColorScheme="light">
        <Notifications position="top-right" />
        <UpdateAvailableModal />
        <IdleScreenOverlay />
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </MantineProvider>
    </StrictMode>
  );
}
