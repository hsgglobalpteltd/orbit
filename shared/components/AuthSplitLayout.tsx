import React from "react";
import { IconMoon, IconSun } from "@tabler/icons-react";
import {
  ActionIcon,
  Box,
  Center,
  Flex,
  Group,
  Image,
  Text,
  Tooltip,
} from "@mantine/core";

export interface AuthSplitLayoutProps {
  /** Version label displayed in the bottom-left Orbit footer (e.g. appVersions.op_version) */
  versionLabel: string;
  /** Current color scheme ("light" | "dark") */
  colorScheme: "light" | "dark";
  /** Callback when the top-right theme toggle button is clicked */
  onToggleColorScheme: () => void;
  /** Content rendered inside the standardized right-side card */
  children: React.ReactNode;
}

/**
 * Shared split-screen entry layout used across OrbitPanel, OrbitApp (desktop QR),
 * and OrbitTrade (buyer login gate).
 */
export function AuthSplitLayout({
  versionLabel,
  colorScheme,
  onToggleColorScheme,
  children,
}: AuthSplitLayoutProps) {
  return (
    <Box
      pos="relative"
      mih="100vh"
      bg="var(--mantine-color-body)"
      style={{
        fontFamily:
          'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
      }}
    >
      <Box pos="absolute" top={16} right={16} style={{ zIndex: 10 }}>
        <Tooltip label={colorScheme === "dark" ? "Light mode" : "Dark mode"}>
          <ActionIcon
            variant="default"
            size="lg"
            onClick={onToggleColorScheme}
            aria-label="Toggle color scheme"
          >
            {colorScheme === "dark" ? (
              <IconSun size={18} stroke={1.6} />
            ) : (
              <IconMoon size={18} stroke={1.6} />
            )}
          </ActionIcon>
        </Tooltip>
      </Box>

      <Flex mih="100vh" direction={{ base: "column", md: "row" }}>
        {/* Left Side: Brand Logo (30% larger, shifted slightly up) + Orbit Footer */}
        <Box
          pos="relative"
          flex={1}
          bg="#1C2818"
          p="xl"
          style={{
            minHeight: 280,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Image
            src="/logo-official.png"
            alt="HSG Global Pte Ltd"
            w={520}
            maw="85%"
            h={220}
            fit="contain"
            style={{ transform: "translateY(-28px)" }}
          />

          <Box pos="absolute" bottom={24} left={0} right={0}>
            <Center>
              <Group w={168} gap="sm" wrap="nowrap" align="center">
                <Image
                  src="/orbit-footer-logo.png"
                  alt="Orbit"
                  w={30}
                  h={30}
                  fit="contain"
                  style={{ flexShrink: 0, filter: "invert(1)" }}
                />
                <Box miw={0} flex={1}>
                  <Text size="xs" fw={600} c="#FFFFFF" lh={1.3} truncate>
                    HSG Global Pte Ltd
                  </Text>
                  <Text size="11px" fw={400} c="rgba(255, 255, 255, 0.72)" lh={1.3} truncate>
                    {versionLabel}
                  </Text>
                </Box>
              </Group>
            </Center>
          </Box>
        </Box>

        {/* Right Side: Standardized Card Container */}
        <Center flex={1} p="xl">
          <Box
            w="100%"
            maw={380}
            mih={390}
            p="xl"
            style={{
              border: "1px solid var(--mantine-color-default-border)",
              borderRadius: "var(--mantine-radius-md)",
              display: "flex",
              flexDirection: "column",
              justifyContent: "center",
            }}
          >
            {children}
          </Box>
        </Center>
      </Flex>
    </Box>
  );
}
