import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MantineProvider } from "@mantine/core";
import { Notifications } from "@mantine/notifications";
import "@mantine/core/styles.css";
import "@mantine/notifications/styles.css";
import { theme } from "./theme";
import { App } from "./App";
import { startOrbitPwaAndFavicon } from "../../shared/lib/favicon-switcher";
import { UpdateAvailableModal } from "../../shared/components/UpdateAvailableModal";

startOrbitPwaAndFavicon();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <MantineProvider theme={theme} defaultColorScheme="light">
        <Notifications position="top-right" />
        <UpdateAvailableModal />
        <App />
      </MantineProvider>
    </QueryClientProvider>
  </StrictMode>
);
