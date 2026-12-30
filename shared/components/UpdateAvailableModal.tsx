import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Modal, Stack, Text } from "@mantine/core";
import { IconRefresh } from "@tabler/icons-react";

declare const __ORBIT_BUILD_VERSION__: string | undefined;

const CHECK_INTERVAL_MS = 5 * 60 * 1000;

export function UpdateAvailableModal() {
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [updating, setUpdating] = useState(false);
  const checkingRef = useRef(false);

  const checkVersion = useCallback(async () => {
    if (checkingRef.current || updateAvailable) return;
    const currentVersion =
      typeof __ORBIT_BUILD_VERSION__ === "string" ? __ORBIT_BUILD_VERSION__ : "";
    if (!currentVersion) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) return;

    checkingRef.current = true;
    try {
      const res = await fetch(`/version.json?t=${Date.now()}`, {
        cache: "no-store",
        headers: { "Cache-Control": "no-cache" },
      });
      if (!res.ok) return;
      const data = (await res.json()) as { version?: string };
      const latestVersion = typeof data?.version === "string" ? data.version.trim() : "";
      if (latestVersion && latestVersion !== currentVersion) {
        setUpdateAvailable(true);
      }
    } catch {
      // Ignore transient network errors during background version check
    } finally {
      checkingRef.current = false;
    }
  }, [updateAvailable]);

  useEffect(() => {
    void checkVersion();

    const handleVisibleOrFocus = () => {
      if (document.visibilityState === "visible") {
        void checkVersion();
      }
    };

    window.addEventListener("focus", handleVisibleOrFocus);
    document.addEventListener("visibilitychange", handleVisibleOrFocus);

    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void checkVersion();
      }
    }, CHECK_INTERVAL_MS);

    return () => {
      window.removeEventListener("focus", handleVisibleOrFocus);
      document.removeEventListener("visibilitychange", handleVisibleOrFocus);
      window.clearInterval(timer);
    };
  }, [checkVersion]);

  const handleUpdateNow = async () => {
    setUpdating(true);
    try {
      if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister().catch(() => undefined)));
      }
      if (typeof window !== "undefined" && "caches" in window) {
        const keys = await window.caches.keys();
        await Promise.all(keys.map((k) => window.caches.delete(k).catch(() => undefined)));
      }
    } catch {
      // Proceed to reload even if cache cleanup fails
    }
    window.location.reload();
  };

  return (
    <Modal
      opened={updateAvailable}
      onClose={() => {}}
      withCloseButton={false}
      closeOnClickOutside={false}
      closeOnEscape={false}
      centered
      size="sm"
      zIndex={15000}
      title={
        <Text size="sm" fw={700}>
          Update Available
        </Text>
      }
    >
      <Stack gap="md">
        <Text size="sm" c="dimmed">
          A new version of Orbit has been deployed. Please update now to continue using the latest
          version.
        </Text>
        <Button
          fullWidth
          loading={updating}
          leftSection={<IconRefresh size={16} stroke={1.6} />}
          onClick={() => void handleUpdateNow()}
        >
          Update Now
        </Button>
      </Stack>
    </Modal>
  );
}
