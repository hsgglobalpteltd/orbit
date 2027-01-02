import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Box,
  Button,
  Group,
  Image,
  Text,
  useComputedColorScheme,
} from "@mantine/core";
import { IconArrowLeft, IconLock } from "@tabler/icons-react";
import { TerminalAuthGate, useTerminalSession } from "./components/TerminalAuthGate";
import { MenuHubPage, type OttRoute } from "./pages/MenuHubPage";
import { OrdersPage } from "./pages/OrdersPage";
import { UnderConstructionView } from "../../shared/components/UnderConstructionView";
import {
  fetchLiveStatusKeys,
  isBlockedUnderConstruction,
} from "../../shared/lib/underConstruction";

function TerminalWorkspace() {
  const { lockTerminal } = useTerminalSession();
  const [route, setRoute] = useState<OttRoute>("menu");
  const computedColorScheme = useComputedColorScheme("light", { getInitialValueInEffect: true });
  const isDark = computedColorScheme === "dark";

  return (
    <Box
      h="100vh"
      style={{
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
        backgroundColor: "var(--mantine-color-default-hover)",
      }}
    >
      {/* Top Bar (shown inside Orders / Setting) */}
      {route !== "menu" && (
        <Group
          h={54}
          px="md"
          justify="space-between"
          bg="var(--mantine-color-body)"
          style={{
            flexShrink: 0,
            borderBottom: "1px solid var(--mantine-color-default-border)",
          }}
        >
          <Group gap="sm">
            <Button
              size="xs"
              variant="default"
              leftSection={<IconArrowLeft size={14} />}
              onClick={() => setRoute("menu")}
            >
              Menu
            </Button>
            <Text size="sm" fw={700}>
              Orbit Tiktok Terminal
            </Text>
          </Group>

          <Button
            size="xs"
            variant="default"
            leftSection={<IconLock size={14} />}
            onClick={lockTerminal}
          >
            Lock
          </Button>
        </Group>
      )}

      {/* Main Content */}
      <Box
        flex={1}
        mih={0}
        p={0}
        style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}
      >
        {route === "menu" && <MenuHubPage onNavigate={setRoute} />}
        {route === "orders" && <OrdersPage />}
      </Box>

      {/* Centered Orbit Footer (shown inside Orders / Setting) */}
      {route !== "menu" && (
        <Group
          justify="center"
          gap="sm"
          px="md"
          py={8}
          bg="var(--mantine-color-body)"
          style={{
            flexShrink: 0,
            borderTop: "1px solid var(--mantine-color-default-border)",
          }}
        >
          <Image
            src="/orbit-footer-logo.png"
            alt="Orbit"
            h={26}
            w="auto"
            fit="contain"
            style={{
              filter: isDark ? "invert(1)" : undefined,
            }}
          />
          <Box>
            <Text size="xs" fw={600} lh={1.25}>
              HSG Global Pte Ltd
            </Text>
            <Text size="11px" c="dimmed" lh={1.25}>
              Orbit Tiktok Terminal - v1.0
            </Text>
          </Box>
        </Group>
      )}
    </Box>
  );
}

export function App() {
  const ucQuery = useQuery({
    queryKey: ["under-construction"],
    queryFn: () =>
      fetchLiveStatusKeys(
        import.meta.env.DEV ? "" : "https://orbit.hsgglobalpteltd.workers.dev"
      ),
    staleTime: 60_000,
  });

  if (isBlockedUnderConstruction(ucQuery.data, "app:OTT", null)) {
    return (
      <Box h="100vh">
        <UnderConstructionView />
      </Box>
    );
  }

  return (
    <TerminalAuthGate>
      <TerminalWorkspace />
    </TerminalAuthGate>
  );
}
