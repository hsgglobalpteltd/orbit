import { useEffect, useState } from "react";
import { Box, Button, Image, Stack, Text, useComputedColorScheme } from "@mantine/core";
import { fetchPanelSyncSettings } from "@/lib/api";
import { isAuthenticated } from "@/lib/session";

const DEFAULT_IDLE_MINUTES = 10;

let globalIdle = false;

export function isPanelIdle(): boolean {
  return globalIdle;
}

export function IdleScreenOverlay() {
  const [idle, setIdle] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [entered, setEntered] = useState(false);
  const [idleMinutes, setIdleMinutes] = useState(DEFAULT_IDLE_MINUTES);
  const colorScheme = useComputedColorScheme("light", { getInitialValueInEffect: true });
  const isDark = colorScheme === "dark";

  useEffect(() => {
    if (isAuthenticated()) {
      void fetchPanelSyncSettings()
        .then((res) => {
          const mins = Math.max(1, Number(res?.idle_sleep_minutes) || DEFAULT_IDLE_MINUTES);
          setIdleMinutes(mins);
        })
        .catch(() => undefined);
    }
    const onSettingsUpdated = (e: Event) => {
      const detail = (e as CustomEvent<{ idle_sleep_minutes?: number }>).detail;
      const mins = Number(detail?.idle_sleep_minutes);
      if (Number.isFinite(mins) && mins >= 1) {
        setIdleMinutes(Math.round(mins));
      }
    };
    window.addEventListener("orbit-sync-settings-updated", onSettingsUpdated);
    return () => window.removeEventListener("orbit-sync-settings-updated", onSettingsUpdated);
  }, []);

  useEffect(() => {
    if (idle) return;
    let timerId: number | null = null;
    const timeoutMs = Math.max(1, idleMinutes) * 60 * 1000;

    const scheduleIdle = () => {
      if (timerId !== null) window.clearTimeout(timerId);
      timerId = window.setTimeout(() => {
        if (!isAuthenticated()) {
          scheduleIdle();
          return;
        }
        globalIdle = true;
        setUnlocking(false);
        setEntered(false);
        setIdle(true);
        requestAnimationFrame(() => {
          requestAnimationFrame(() => setEntered(true));
        });
      }, timeoutMs);
    };

    const handleActivity = () => {
      scheduleIdle();
    };

    const events: Array<keyof WindowEventMap> = [
      "mousemove",
      "mousedown",
      "keydown",
      "touchstart",
      "scroll",
      "wheel",
    ];
    for (const ev of events) {
      window.addEventListener(ev, handleActivity, { passive: true });
    }
    scheduleIdle();

    return () => {
      if (timerId !== null) window.clearTimeout(timerId);
      for (const ev of events) {
        window.removeEventListener(ev, handleActivity);
      }
    };
  }, [idle, idleMinutes]);

  if (!idle) return null;

  const handleResume = () => {
    if (unlocking) return;
    setUnlocking(true);
    globalIdle = false;
    window.dispatchEvent(new Event("db-refresh"));
    window.setTimeout(() => {
      setIdle(false);
      setUnlocking(false);
      setEntered(false);
    }, 360);
  };

  return (
    <Box
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 20000,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: isDark ? "rgba(18, 22, 18, 0.34)" : "rgba(255, 255, 255, 0.24)",
        backdropFilter: "blur(10px)",
        WebkitBackdropFilter: "blur(10px)",
        opacity: unlocking ? 0 : entered ? 1 : 0,
        clipPath: unlocking
          ? "inset(45% 45% 45% 45% round 24px)"
          : "inset(0% 0% 0% 0% round 0px)",
        transform: unlocking ? "scale(0.92)" : "scale(1)",
        transition:
          "clip-path 360ms cubic-bezier(0.22, 1, 0.36, 1), opacity 320ms ease, transform 360ms cubic-bezier(0.22, 1, 0.36, 1)",
        pointerEvents: unlocking ? "none" : "auto",
      }}
    >
      <Stack align="center" gap="md" p="xl" maw={360} ta="center">
        <Image
          src="/orbit-footer-logo.png"
          alt="Orbit"
          h={38}
          w="auto"
          fit="contain"
          style={isDark ? { filter: "invert(1) brightness(1.8)" } : undefined}
        />
        <Stack gap={4}>
          <Text size="md" fw={700}>
            Still there?
          </Text>
          <Text size="xs" c="dimmed">
            Your screen was hidden while you were away.
          </Text>
        </Stack>
        <Button size="sm" onClick={handleResume}>
          I&apos;m Here
        </Button>
      </Stack>
    </Box>
  );
}
