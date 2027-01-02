import { useEffect, useRef, useState } from "react";
import { useIsFetching, useQuery, useQueryClient } from "@tanstack/react-query";
import { Outlet, useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { IconLogout } from "@tabler/icons-react";
import {
  ActionIcon,
  Avatar,
  Box,
  Group,
  Text,
  Tooltip,
  UnstyledButton,
  useMantineColorScheme,
} from "@/ui";
import { NAV_SECTIONS } from "@/config/navigation";
import { auth, signOut } from "@/lib/firebase";
import { fetchOrderPendingCounts, logoutUser } from "@/lib/api";
import { syncOfflineBootstrap } from "@/lib/offlineDb";
import {
  clearAuthSession,
  getPagePermission,
  getStoredUser,
} from "@/lib/session";
import { useOrbitAppVersions } from "../../../shared/lib/useAppVersions";
import { OrbitAppShell, type OrbitNavSection } from "../../../shared/components/shell/OrbitAppShell";
import { UnderConstructionView } from "../../../shared/components/UnderConstructionView";
import {
  fetchLiveStatusKeys,
  isAdminRole,
  isBlockedUnderConstruction,
  isMarkedUnderConstruction,
  resolveOpPageKey,
} from "../../../shared/lib/underConstruction";

export function AuthShellLayout() {
  const navigate = useNavigate();
  const router = useRouter();
  const queryClient = useQueryClient();
  const isFetching = useIsFetching();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { colorScheme, toggleColorScheme } = useMantineColorScheme();
  const [collapsed, setCollapsed] = useState(false);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine
  );
  const appVersions = useOrbitAppVersions();

  useEffect(() => {
    void syncOfflineBootstrap(queryClient);
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [queryClient]);

  const pendingCountsQuery = useQuery({
    queryKey: ["orders", "pending-counts"],
    queryFn: fetchOrderPendingCounts,
    staleTime: 30_000,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  });
  const underConstructionQuery = useQuery({
    queryKey: ["under-construction"],
    queryFn: async () => ({ live_keys: await fetchLiveStatusKeys() }),
    staleTime: 60_000,
  });
  const liveKeys = underConstructionQuery.data?.live_keys;
  const managePendingCount = pendingCountsQuery.data?.manage_pending || 0;
  const b2bPendingCount = pendingCountsQuery.data?.b2b_pending || 0;
  const tiktokPendingCount = pendingCountsQuery.data?.tiktok_pending || 0;
  const consignmentPendingCount = pendingCountsQuery.data?.consignment_pending || 0;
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

  const visibleSections: OrbitNavSection[] = NAV_SECTIONS.map((section) => {
    const links = section.links
      .filter((link) => getPagePermission(user, link.to) !== "none")
      .map((link) => ({
        label: link.label,
        active: pathname === link.to,
        onClick: () => navigate({ to: link.to }),
        badgeCount:
          link.to === "/orders/manage"
            ? managePendingCount
            : link.to === "/orders/trade"
              ? b2bPendingCount
              : link.to === "/orders/tiktok"
                ? tiktokPendingCount
                : link.to === "/orders/consignment"
                  ? consignmentPendingCount
                  : 0,
      }));
    return {
      id: section.id,
      label: section.label,
      icon: section.icon,
      links,
    };
  }).filter((s) => s.links.length > 0);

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
    <OrbitAppShell
      sections={visibleSections}
      activeSectionId={activeSectionId}
      onSelectSection={setActiveSectionId}
      collapsed={collapsed}
      onToggleCollapse={() => setCollapsed((c) => !c)}
      versionLabel={appVersions.op_version}
      colorScheme={colorScheme === "dark" ? "dark" : "light"}
      onToggleColorScheme={() => toggleColorScheme()}
      onRefresh={handleRefresh}
      refreshing={isFetching > 0 || forceSpin}
      headerRightSlot={
        <>
          {!isOnline && (
            <Text size="xs" fw={600} c="orange">
              Offline — Read-Only Mode
            </Text>
          )}
          {user && (
            <UnstyledButton onClick={() => navigate({ to: "/setting/account" })}>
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
        </>
      }
    >
      <Box h="calc(100vh - 56px - 32px)" style={{ display: "flex", flexDirection: "column" }}>
        {(() => {
          const opPageKey = resolveOpPageKey(pathname);
          const blocked = isBlockedUnderConstruction(liveKeys, "app:OP", opPageKey, user?.role);
          if (blocked) {
            return <UnderConstructionView />;
          }
          const isAdminPreview =
            isAdminRole(user?.role) &&
            isMarkedUnderConstruction(liveKeys, "app:OP", opPageKey);
          return (
            <>
              {isAdminPreview && (
                <Text size="xs" fw={600} c="orange" mb={6} style={{ flexShrink: 0 }}>
                  Under Construction (Admin Access Only)
                </Text>
              )}
              <Box flex={1} mih={0}>
                <Outlet />
              </Box>
            </>
          );
        })()}
      </Box>
    </OrbitAppShell>
  );
}

export function BlankHomePage() {
  return null;
}
