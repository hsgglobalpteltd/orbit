import React from "react";
import {
  IconChevronDown,
  IconLayoutSidebarLeftCollapse,
  IconLayoutSidebarLeftExpand,
  IconMoon,
  IconRefresh,
  IconSun,
} from "@tabler/icons-react";
import {
  ActionIcon,
  AppShell,
  Box,
  Burger,
  Group,
  Menu,
  Text,
  Tooltip,
  UnstyledButton,
} from "@mantine/core";
import type { OrbitNavLinkItem, OrbitNavSection } from "./Navigation";
import { SyncProgressBar } from "../SyncProgressBar";

export interface ShellHeaderProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileNavOpened?: boolean;
  onToggleMobileNav?: () => void;
  activeSection?: OrbitNavSection;
  activeLink?: OrbitNavLinkItem;
  headerLeftSlot?: React.ReactNode;
  headerRightSlot?: React.ReactNode;
  colorScheme: "light" | "dark";
  onToggleColorScheme: () => void;
  onRefresh: () => void;
  refreshing?: boolean;
}

export function Header({
  collapsed,
  onToggleCollapse,
  mobileNavOpened = false,
  onToggleMobileNav,
  activeSection,
  activeLink,
  headerLeftSlot,
  headerRightSlot,
  colorScheme,
  onToggleColorScheme,
  onRefresh,
  refreshing = false,
}: ShellHeaderProps) {
  return (
    <AppShell.Header>
      <Group h="100%" px="md" justify="space-between" wrap="nowrap">
        <Group gap="sm" wrap="nowrap">
          {onToggleMobileNav && (
            <Burger
              opened={mobileNavOpened}
              onClick={onToggleMobileNav}
              hiddenFrom="sm"
              size="sm"
              aria-label="Toggle navigation"
            />
          )}

          <Tooltip label={collapsed ? "Expand menu" : "Collapse menu"}>
            <ActionIcon
              visibleFrom={onToggleMobileNav ? "sm" : undefined}
              variant="default"
              size="lg"
              onClick={onToggleCollapse}
              aria-label="Toggle sidebar"
            >
              {collapsed ? (
                <IconLayoutSidebarLeftExpand size={18} stroke={1.6} />
              ) : (
                <IconLayoutSidebarLeftCollapse size={18} stroke={1.6} />
              )}
            </ActionIcon>
          </Tooltip>

          {headerLeftSlot}

          {collapsed && activeSection && (
            <Group gap={6} wrap="nowrap" align="center">
              <Text size="sm" c="dimmed">
                {activeSection.label}
              </Text>
              <Text size="sm" c="dimmed">
                /
              </Text>
              <Menu position="bottom-start" withinPortal>
                <Menu.Target>
                  <UnstyledButton
                    px={8}
                    py={4}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                      borderRadius: "var(--mantine-radius-default)",
                    }}
                  >
                    <Text size="sm" fw={600}>
                      {activeLink?.label || activeSection.label}
                    </Text>
                    <IconChevronDown size={14} stroke={1.6} />
                  </UnstyledButton>
                </Menu.Target>
                <Menu.Dropdown>
                  {activeSection.links.map((link) => (
                    <Menu.Item
                      key={link.label}
                      fw={link.active ? 700 : 400}
                      onClick={link.onClick}
                    >
                      {link.label}
                    </Menu.Item>
                  ))}
                </Menu.Dropdown>
              </Menu>
            </Group>
          )}
        </Group>

        <Box flex={1} miw={0} px="sm">
          <SyncProgressBar />
        </Box>

        <Group gap="sm" wrap="nowrap">
          {headerRightSlot}

          <Tooltip label="Refresh data">
            <ActionIcon
              id="global-refresh-button"
              variant="default"
              size="lg"
              onClick={onRefresh}
              aria-label="Refresh data"
            >
              <IconRefresh
                size={18}
                stroke={1.6}
                style={{
                  animation: refreshing ? "p12-spin 0.8s linear infinite" : undefined,
                }}
              />
            </ActionIcon>
          </Tooltip>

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
        </Group>
      </Group>
    </AppShell.Header>
  );
}
