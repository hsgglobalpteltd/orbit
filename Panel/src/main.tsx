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

const PANEL_CACHE_KEY = "orbit_panel_rq_cache_v1";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      gcTime: 24 * 60 * 60_000,
      retry: 1,
      refetchOnWindowFocus: true,
      refetchInterval: () =>
        typeof document !== "undefined" && document.visibilityState === "visible"
          ? 45_000
          : false,
    },
  },
});

// Hydrate local cache immediately on page open, then revalidate from KV in background
try {
  const raw = localStorage.getItem(PANEL_CACHE_KEY);
  if (raw) {
    const entries = JSON.parse(raw) as Array<{
      queryKey: unknown[];
      data: unknown;
      dataUpdatedAt?: number;
    }>;
    if (Array.isArray(entries)) {
      for (const entry of entries) {
        if (Array.isArray(entry?.queryKey) && entry.data !== undefined) {
          queryClient.setQueryData(entry.queryKey, entry.data, {
            updatedAt: entry.dataUpdatedAt || Date.now(),
          });
        }
      }
    }
  }
} catch {
  // Ignore malformed cache
}

let persistTimer: number | undefined;
queryClient.getQueryCache().subscribe(() => {
  if (persistTimer) window.clearTimeout(persistTimer);
  persistTimer = window.setTimeout(() => {
    try {
      const queries = queryClient
        .getQueryCache()
        .getAll()
        .filter((q) => {
          if (q.state.status !== "success" || q.state.data === undefined) return false;
          const keyStr = JSON.stringify(q.queryKey).toLowerCase();
          return !keyStr.includes("auth") && !keyStr.includes("password");
        })
        .slice(0, 40)
        .map((q) => ({
          queryKey: q.queryKey,
          data: q.state.data,
          dataUpdatedAt: q.state.dataUpdatedAt,
        }));
      localStorage.setItem(PANEL_CACHE_KEY, JSON.stringify(queries));
    } catch {
      // Ignore quota exceeded
    }
  }, 400);
});

if (!enforceDesktopOrForwardToOA()) {
  startOrbitPwaAndFavicon();

  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <MantineProvider theme={theme} defaultColorScheme="light">
        <Notifications position="top-right" />
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </MantineProvider>
    </StrictMode>
  );
}
