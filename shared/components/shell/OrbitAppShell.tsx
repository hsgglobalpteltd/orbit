import React from "react";
import { AppShell, Box } from "@mantine/core";
import { Header } from "./Header";
import { Navigation, type OrbitNavSection } from "./Navigation";

export type { OrbitNavLinkItem, OrbitNavSection } from "./Navigation";

export interface OrbitAppShellProps {
  sections: OrbitNavSection[];
  activeSectionId: string;
  onSelectSection: (sectionId: string) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileNavOpened?: boolean;
  onToggleMobileNav?: () => void;
  onCloseMobileNav?: () => void;
  railBottomSlot?: React.ReactNode;
  sidebarBottomSlot?: React.ReactNode;
  headerLeftSlot?: React.ReactNode;
  headerRightSlot?: React.ReactNode;
  versionLabel: string;
  colorScheme: "light" | "dark";
  onToggleColorScheme: () => void;
  onRefresh: () => void;
  refreshing?: boolean;
  children: React.ReactNode;
}

/**
 * Unified Orbit SaaS Application Shell (Navigation + Header + Footer)
 * shared across OrbitPanel and OrbitTrade.
 */
export function OrbitAppShell({
  sections,
  activeSectionId,
  onSelectSection,
  collapsed,
  onToggleCollapse,
  mobileNavOpened = false,
  onToggleMobileNav,
  onCloseMobileNav,
  railBottomSlot,
  sidebarBottomSlot,
  headerLeftSlot,
  headerRightSlot,
  versionLabel,
  colorScheme,
  onToggleColorScheme,
  onRefresh,
  refreshing = false,
  children,
}: OrbitAppShellProps) {
  const activeSection =
    sections.find((s) => s.id === activeSectionId) || sections[0];
  const activeLink =
    activeSection?.links.find((l) => l.active) || activeSection?.links[0];

  return (
    <AppShell
      layout="alt"
      header={{ height: 56 }}
      navbar={{
        width: collapsed ? 60 : 260,
        breakpoint: onToggleMobileNav ? "sm" : "xs",
        ...(onToggleMobileNav ? { collapsed: { mobile: !mobileNavOpened } } : {}),
      }}
      transitionDuration={260}
      transitionTimingFunction="cubic-bezier(0.22, 1, 0.36, 1)"
      padding="md"
    >
      {onToggleMobileNav && mobileNavOpened && (
        <Box
          hiddenFrom="sm"
          onClick={onCloseMobileNav}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 101,
            backgroundColor: "rgba(0, 0, 0, 0.25)",
            backdropFilter: "blur(6px)",
            WebkitBackdropFilter: "blur(6px)",
          }}
        />
      )}

      <Navigation
        sections={sections}
        activeSection={activeSection}
        onSelectSection={onSelectSection}
        collapsed={collapsed}
        onToggleCollapse={onToggleCollapse}
        onCloseMobileNav={onCloseMobileNav}
        railBottomSlot={railBottomSlot}
        sidebarBottomSlot={sidebarBottomSlot}
        versionLabel={versionLabel}
        colorScheme={colorScheme}
      />

      <Header
        collapsed={collapsed}
        onToggleCollapse={onToggleCollapse}
        mobileNavOpened={mobileNavOpened}
        onToggleMobileNav={onToggleMobileNav}
        activeSection={activeSection}
        activeLink={activeLink}
        headerLeftSlot={headerLeftSlot}
        headerRightSlot={headerRightSlot}
        colorScheme={colorScheme}
        onToggleColorScheme={onToggleColorScheme}
        onRefresh={onRefresh}
        refreshing={refreshing}
      />

      <AppShell.Main
        h="100dvh"
        mih={0}
        style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}
      >
        {children}
      </AppShell.Main>
    </AppShell>
  );
}
