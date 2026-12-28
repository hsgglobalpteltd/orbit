import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { MantineProvider } from "@mantine/core";
import { Notifications } from "@mantine/notifications";
import "@mantine/core/styles.css";
import "@mantine/notifications/styles.css";
import "./nav.css";
import { theme } from "./theme";
import { router } from "./router";
import { startOrbitPwaAndFavicon } from "../../shared/lib/favicon-switcher";
import { UpdateAvailableModal } from "../../shared/components/UpdateAvailableModal";
import {
  checkAndSyncVersions,
  hydrateQueryClientFromIdb,
  persistQueryToIdb,
} from "../../shared/lib/offlineSync";

startOrbitPwaAndFavicon();

const TRADE_DB_NAME = "orbit_trade_db";
const WORKER_URL = import.meta.env.DEV
  ? ""
  : "https://orbit.hsgglobalpteltd.workers.dev";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 24 * 60 * 60_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

void hydrateQueryClientFromIdb(TRADE_DB_NAME, queryClient).then(() => {
  const token =
    typeof localStorage !== "undefined" ? localStorage.getItem("orbit_auth_token") : null;
  void checkAndSyncVersions({
    dbName: TRADE_DB_NAME,
    apiBase: WORKER_URL,
    getHeaders: (): Record<string, string> =>
      token ? { Authorization: `Bearer ${token}` } : {},
    activeModules: token ? ["catalog", "buyers"] : ["catalog"],
    trackedModules: token ? ["catalog", "buyers"] : ["catalog"],
    queryClient,
    moduleQueryKeys: {
      catalog: [["b2b-catalog"], ["catalog"]],
      buyers: [["buyers"], ["portal-orders"]],
    },
  });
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
    void persistQueryToIdb(TRADE_DB_NAME, q.queryKey as unknown[], q.state.data, q.state.dataUpdatedAt);
  }, 300);
  persistTimers.set(keyStr, timer);
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <MantineProvider theme={theme} defaultColorScheme="light">
        <Notifications position="top-right" />
        <UpdateAvailableModal />
        <RouterProvider router={router} />
      </MantineProvider>
    </QueryClientProvider>
  </StrictMode>
);
