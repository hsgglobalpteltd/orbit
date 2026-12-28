import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@mantine/core/styles.css";
import "@mantine/notifications/styles.css";
import { MantineProvider } from "@mantine/core";
import { Notifications } from "@mantine/notifications";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { retailTheme } from "./theme";
import { App } from "./App";
import { UpdateAvailableModal } from "../../shared/components/UpdateAvailableModal";
import {
  checkAndSyncVersions,
  hydrateQueryClientFromIdb,
  persistQueryToIdb,
} from "../../shared/lib/offlineSync";

const RETAIL_DB_NAME = "orbit_retail_db";
const API_BASE =
  (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_BASE || "";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 24 * 60 * 60_000,
      refetchOnWindowFocus: false,
    },
  },
});

// Check ver:catalog on load only (no 1-min polling for Retail)
void hydrateQueryClientFromIdb(RETAIL_DB_NAME, queryClient).then(() => {
  void checkAndSyncVersions({
    dbName: RETAIL_DB_NAME,
    apiBase: API_BASE,
    activeModules: ["catalog"],
    trackedModules: ["catalog"],
    queryClient,
    moduleQueryKeys: {
      catalog: [["retail-products"], ["retail-catalog"]],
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
    void persistQueryToIdb(RETAIL_DB_NAME, q.queryKey as unknown[], q.state.data, q.state.dataUpdatedAt);
  }, 300);
  persistTimers.set(keyStr, timer);
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <MantineProvider theme={retailTheme}>
        <Notifications position="top-right" />
        <UpdateAvailableModal />
        <App />
      </MantineProvider>
    </QueryClientProvider>
  </StrictMode>
);
