import { useEffect, useRef, useState } from "react";
import { useIsFetching, useQuery, useQueryClient } from "@tanstack/react-query";
import { Outlet, useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import {
  IconChevronDown,
  IconLayoutSidebarLeftCollapse,
  IconLayoutSidebarLeftExpand,
  IconLogout,
  IconMoon,
  IconRefresh,
  IconSun,
} from "@tabler/icons-react";
import {
  ActionIcon,
  AppShell,
  Avatar,
  Box,
  Button,
  Center,
  Flex,
  Group,
  Image,
  Menu,
  NavLink,
  ScrollArea,
  Stack,
  Text,
  Tooltip,
  UnstyledButton,
  useMantineColorScheme,
} from "@/ui";
import { NAV_SECTIONS } from "@/config/navigation";
import { auth, signOut } from "@/lib/firebase";
import { fetchOrderPendingCounts, logoutUser } from "@/lib/api";
import {
  clearAuthSession,
  getPagePermission,
  getStoredUser,
} from "@/lib/session";
import { useOrbitAppVersions } from "../../../shared/useAppVersions";

export function AuthShellLayout() {
  const navigate = useNavigate();
  const router = useRouter();
  const queryClient = useQueryClient();
  const isFetching = useIsFetching();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { colorScheme, toggleColorScheme } = useMantineColorScheme();
  const [collapsed, setCollapsed] = useState(false);
  const appVersions = useOrbitAppVersions();

  const pendingCountsQuery = useQuery({
    queryKey: ["orders", "pending-counts"],
    queryFn: fetchOrderPendingCounts,
    staleTime: 5 * 60_000,
  });
  const managePendingCount = pendingCountsQuery.data?.manage_pending || 0;
  const b2bPendingCount = pendingCountsQuery.data?.b2b_pending || 0;
  const [forceSpin, setForceSpin] = useState(false);
  const spinTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (spinTimerRef.current !== null) {
        window.clearTimeout(spinTimerRef.current);
      }
    };
  }, []);
  const [activeSectionId, setActiveSectionId] = useState<string>(() => {
    const matched = NAV_SECTIONS.find((s) =>
      s.links.some((l) => l.to === pathname)
    );
    return matched?.id || NAV_SECTIONS[0]?.id || "home";
  });
  const user = getStoredUser();

  const activeSection =
    NAV_SECTIONS.find((s) => s.id === activeSectionId) || NAV_SECTIONS[0];
  const activeLink =
    activeSection?.links.find((l) => l.to === pathname) || activeSection?.links[0];

  const handleRefresh = () => {
    setForceSpin(true);
    if (spinTimerRef.current !== null) {
      window.clearTimeout(spinTimerRef.current);
    }
    spinTimerRef.current = window.setTimeout(() => {
      setForceSpin(false);
      spinTimerRef.current = null;
    }, 900);
    queryClient.invalidateQueries();
    router.invalidate();
    window.dispatchEvent(new CustomEvent("db-refresh"));
  };

  const handleLogout = async () => {
    try {
      await logoutUser(user?.email);
    } catch {
      // Proceed with local sign-out even if network request fails
    }
    try {
      await signOut(auth);
    } catch {
      // Ignore if signed in via PIN only
    }
    clearAuthSession();
    navigate({ to: "/login" });
  };

  return (
    <AppShell
      layout="alt"
      header={{ height: 56 }}
      navbar={{
        width: collapsed ? 60 : 260,
        breakpoint: "xs",
      }}
      transitionDuration={260}
      transitionTimingFunction="cubic-bezier(0.22, 1, 0.36, 1)"
      padding="md"
    >
      <AppShell.Navbar style={{ overflow: "hidden" }}>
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
          </Box>

          <Flex flex={1} mih={0} w={260} style={{ overflow: "hidden" }}>
            {/* Section 1: Fixed Parent Icon Rail (stays on top so sub-menu slides out from behind it) */}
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
              <Stack gap="xs" py="sm" align="center">
                {NAV_SECTIONS.map((section) => {
                  const Icon = section.icon;
                  const isActive = section.id === activeSection?.id;
                  return (
                    <Tooltip key={section.id} label={section.label} position="right">
                      <UnstyledButton
                        className="p12-rail-btn"
                        data-active={isActive || undefined}
                        aria-label={section.label}
                        onClick={() => {
                          setActiveSectionId(section.id);
                          if (collapsed) {
                            setCollapsed(false);
                          }
                        }}
                      >
                        <Icon size={20} stroke={1.6} />
                      </UnstyledButton>
                    </Tooltip>
                  );
                })}
              </Stack>
            </Stack>

            {/* Section 2: Sub-Menu List Panel (slides in from left, slides out to left) */}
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
                      {activeSection.links
                        .filter((link) => {
                          if (link.to === "/settings/users") {
                            return (
                              user?.role === "Director" ||
                              user?.role === "Manager" ||
                              user?.role === "Administrator"
                            );
                          }
                          if (link.to === "/settings") return true;
                          return getPagePermission(user, link.to) !== "none";
                        })
                        .map((link) => {
                        const pendingQty =
                          link.to === "/orders/manage"
                            ? managePendingCount
                            : link.to === "/orders/b2b"
                              ? b2bPendingCount
                              : 0;
                        return (
                          <NavLink
                            key={link.label}
                            label={link.label}
                            active={pathname === link.to}
                            onClick={() => navigate({ to: link.to })}
                            rightSection={
                              pendingQty > 0 ? (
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
                                  {pendingQty}
                                </Center>
                              ) : undefined
                            }
                            style={{ whiteSpace: "nowrap" }}
                          />
                        );
                      })}
                    </Stack>
                  </ScrollArea>
                </Stack>
              </Box>
            )}
          </Flex>

          {!collapsed && (
            <Group
              px="md"
              py="sm"
              gap="sm"
              wrap="nowrap"
              align="center"
              style={{ borderTop: "1px solid var(--mantine-color-default-border)" }}
            >
              <Image
                src="/orbit-footer-logo.png"
                alt="Orbit"
                h={30}
                w="auto"
                fit="contain"
                style={{
                  flexShrink: 0,
                  filter: colorScheme === "dark" ? "invert(1)" : undefined,
                }}
              />
              <Box miw={0} flex={1}>
                <Text size="xs" fw={600} lh={1.3} truncate>
                  HSG Global Pte Ltd
                </Text>
                <Text size="11px" c="dimmed" lh={1.3} truncate>
                  {appVersions.op_version}
                </Text>
              </Box>
            </Group>
          )}
        </Stack>
      </AppShell.Navbar>

      <AppShell.Header>
        <Group h="100%" px="md" justify="space-between" wrap="nowrap">
          <Group gap="sm" wrap="nowrap">
            <Tooltip label={collapsed ? "Expand menu" : "Collapse menu"}>
              <ActionIcon
                variant="default"
                size="lg"
                onClick={() => setCollapsed((c) => !c)}
                aria-label="Toggle sidebar"
              >
                {collapsed ? (
                  <IconLayoutSidebarLeftExpand size={18} stroke={1.6} />
                ) : (
                  <IconLayoutSidebarLeftCollapse size={18} stroke={1.6} />
                )}
              </ActionIcon>
            </Tooltip>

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
                        fw={pathname === link.to ? 700 : 400}
                        onClick={() => navigate({ to: link.to })}
                      >
                        {link.label}
                      </Menu.Item>
                    ))}
                  </Menu.Dropdown>
                </Menu>
              </Group>
            )}
          </Group>

          <Group gap="sm">
            {user && (
              <UnstyledButton onClick={() => navigate({ to: "/account" })}>
                <Group gap="xs" wrap="nowrap">
                  {user.photo_url && (
                    <Avatar src={user.photo_url} size={24} radius="xl" />
                  )}
                  <Text size="sm" c="dimmed" fw={500}>
                    {user.name || user.email}
                  </Text>
                </Group>
              </UnstyledButton>
            )}

            <Tooltip label="Refresh data">
              <ActionIcon
                id="global-refresh-button"
                variant="default"
                size="lg"
                onClick={handleRefresh}
                aria-label="Refresh data"
              >
                <IconRefresh
                  size={18}
                  stroke={1.6}
                  className={isFetching > 0 || forceSpin ? "hsg-spin" : undefined}
                />
              </ActionIcon>
            </Tooltip>

            <Tooltip label={colorScheme === "dark" ? "Light mode" : "Dark mode"}>
              <ActionIcon
                variant="default"
                size="lg"
                onClick={() => toggleColorScheme()}
                aria-label="Toggle color scheme"
              >
                {colorScheme === "dark" ? (
                  <IconSun size={18} stroke={1.6} />
                ) : (
                  <IconMoon size={18} stroke={1.6} />
                )}
              </ActionIcon>
            </Tooltip>

            <Tooltip label="Sign out">
              <ActionIcon
                variant="default"
                size="lg"
                onClick={handleLogout}
                aria-label="Sign out"
              >
                <IconLogout size={18} stroke={1.6} />
              </ActionIcon>
            </Tooltip>
          </Group>
        </Group>
      </AppShell.Header>

      <AppShell.Main>
        <Box h="calc(100vh - 56px - 32px)">
          <Outlet />
        </Box>
      </AppShell.Main>
    </AppShell>
  );
}

export function BlankHomePage() {
  return null;
}
