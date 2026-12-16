import React from "react";
import { IconX } from "@tabler/icons-react";
import {
  ActionIcon,
  AppShell,
  Box,
  Center,
  Flex,
  Group,
  Image,
  NavLink,
  ScrollArea,
  Stack,
  Text,
  Tooltip,
  UnstyledButton,
} from "@mantine/core";
import { Footer } from "./Footer";

export interface OrbitNavLinkItem {
  label: string;
  active?: boolean;
  onClick: () => void;
  badgeCount?: number;
}

export interface OrbitNavSection {
  id: string;
  label: string;
  icon: React.ComponentType<{ size?: number | string; stroke?: number | string }>;
  links: OrbitNavLinkItem[];
}

export interface ShellNavigationProps {
  sections: OrbitNavSection[];
  activeSection?: OrbitNavSection;
  onSelectSection: (sectionId: string) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onCloseMobileNav?: () => void;
  railBottomSlot?: React.ReactNode;
  sidebarBottomSlot?: React.ReactNode;
  versionLabel: string;
  colorScheme: "light" | "dark";
}

export function Navigation({
  sections,
  activeSection,
  onSelectSection,
  collapsed,
  onToggleCollapse,
  onCloseMobileNav,
  railBottomSlot,
  sidebarBottomSlot,
  versionLabel,
  colorScheme,
}: ShellNavigationProps) {
  return (
    <AppShell.Navbar
      style={{ overflow: "hidden", maxWidth: 260, zIndex: 102 }}
    >
      <Stack h="100%" w={260} gap={0} style={{ overflow: "hidden" }}>
        <Box
          w="100%"
          h={collapsed ? 56 : 112}
          bg="#1C2818"
          style={{
            position: "relative",
            overflow: "hidden",
            flexShrink: 0,
            transition: "height 260ms cubic-bezier(0.22, 1, 0.36, 1)",
          }}
        >
          <Center
            w={60}
            h={56}
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              opacity: collapsed ? 1 : 0,
              transition: "opacity 240ms ease",
              willChange: "opacity",
              pointerEvents: "none",
            }}
          >
            <Image
              src="/logo-icon-white.png"
              alt="HSG Global"
              h={28}
              w="auto"
              fit="contain"
            />
          </Center>

          <Center
            w={260}
            h={112}
            px="sm"
            py="xs"
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              opacity: collapsed ? 0 : 1,
              transform: collapsed ? "translateX(-24px)" : "translateX(0)",
              transition:
                "opacity 360ms ease, transform 280ms cubic-bezier(0.22, 1, 0.36, 1)",
              willChange: "transform, opacity",
              pointerEvents: "none",
            }}
          >
            <Image
              src="/logo-official.png"
              alt="HSG Global"
              w={236}
              h={96}
              fit="contain"
            />
          </Center>

          {onCloseMobileNav && (
            <ActionIcon
              hiddenFrom="sm"
              variant="subtle"
              color="gray"
              size="sm"
              aria-label="Close menu"
              onClick={onCloseMobileNav}
              pos="absolute"
              top={8}
              right={8}
              style={{ color: "#ffffff" }}
            >
              <IconX size={18} />
            </ActionIcon>
          )}
        </Box>

        <Flex flex={1} mih={0} w={260} style={{ overflow: "hidden" }}>
          {/* Fixed Parent Icon Rail */}
          <Stack
            w={60}
            h="100%"
            gap={0}
            align="center"
            bg="var(--mantine-color-body)"
            style={{
              flexShrink: 0,
              position: "relative",
              zIndex: 2,
              borderRight: "1px solid var(--mantine-color-default-border)",
            }}
          >
            <Stack gap="xs" py="sm" align="center" flex={1}>
              {sections.map((section) => {
                const Icon = section.icon;
                const isActive = section.id === activeSection?.id;
                return (
                  <Tooltip key={section.id} label={section.label} position="right">
                    <UnstyledButton
                      className="p12-rail-btn"
                      data-active={isActive || undefined}
                      aria-label={section.label}
                      onClick={() => {
                        onSelectSection(section.id);
                        if (collapsed) onToggleCollapse();
                      }}
                    >
                      <Icon size={20} stroke={1.6} />
                    </UnstyledButton>
                  </Tooltip>
                );
              })}
            </Stack>

            {collapsed && railBottomSlot}
          </Stack>

          {/* Sub-Menu List Panel */}
          {activeSection && (
            <Box
              w={200}
              h="100%"
              style={{
                flexShrink: 0,
                overflow: "hidden",
                position: "relative",
                zIndex: 1,
              }}
            >
              <Stack
                w={200}
                h="100%"
                gap={0}
                style={{
                  transform: collapsed ? "translateX(-100%)" : "translateX(0)",
                  transition: "transform 260ms cubic-bezier(0.22, 1, 0.36, 1)",
                  willChange: "transform",
                  pointerEvents: collapsed ? "none" : "auto",
                }}
              >
                <Group
                  h={44}
                  px="md"
                  wrap="nowrap"
                  style={{
                    flexShrink: 0,
                    borderBottom: "1px solid var(--mantine-color-default-border)",
                  }}
                >
                  <Text size="sm" fw={600} truncate>
                    {activeSection.label}
                  </Text>
                </Group>

                <ScrollArea flex={1} p="xs">
                  <Stack gap={4}>
                    {activeSection.links.map((link) => {
                      const qty = link.badgeCount || 0;
                      return (
                        <NavLink
                          key={link.label}
                          label={link.label}
                          active={link.active}
                          onClick={() => {
                            link.onClick();
                            onCloseMobileNav?.();
                          }}
                          rightSection={
                            qty > 0 ? (
                              <Center
                                w={14}
                                h={14}
                                style={{
                                  borderRadius: "50%",
                                  backgroundColor: "#DC2626",
                                  color: "#FFFFFF",
                                  fontSize: 9,
                                  fontWeight: 400,
                                  lineHeight: 1,
                                }}
                              >
                                {qty}
                              </Center>
                            ) : undefined
                          }
                        />
                      );
                    })}
                  </Stack>
                </ScrollArea>
              </Stack>
            </Box>
          )}
        </Flex>

        {!collapsed && sidebarBottomSlot}
        {!collapsed && <Footer versionLabel={versionLabel} colorScheme={colorScheme} />}
      </Stack>
    </AppShell.Navbar>
  );
}
