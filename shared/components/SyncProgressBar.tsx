import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Box, Text } from "@mantine/core";

type SyncPhase = "idle" | "syncing" | "done" | "error";

export function SyncProgressBar() {
  const queryClient = useQueryClient();
  const [phase, setPhase] = useState<SyncPhase>("idle");
  const [progress, setProgress] = useState(0);
  const [label, setLabel] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activeMutationsRef = useRef(0);
  const activeFetchesRef = useRef(0);
  const wasSyncingRef = useRef(false);
  const hideTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const clearHideTimer = () => {
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };

    const syncCounts = () => {
      const mutCount = queryClient
        .getMutationCache()
        .getAll()
        .filter((m) => m.state.status === "pending").length;
      const fetchCount = queryClient
        .getQueryCache()
        .getAll()
        .filter((q) => q.state.fetchStatus === "fetching").length;

      activeMutationsRef.current = mutCount;
      activeFetchesRef.current = fetchCount;
      const totalActive = mutCount + fetchCount;

      if (totalActive > 0) {
        clearHideTimer();
        wasSyncingRef.current = true;
        setErrorMsg(null);
        setPhase("syncing");
        setLabel(mutCount > 0 ? "Saving & syncing" : "Syncing");
        setProgress((prev) => (prev < 15 || prev >= 98 ? 18 : prev));
      } else if (wasSyncingRef.current) {
        wasSyncingRef.current = false;
        setPhase((prevPhase) => {
          if (prevPhase === "error") return "error";
          setProgress(100);
          setLabel("Synced");
          clearHideTimer();
          hideTimerRef.current = window.setTimeout(() => {
            setPhase("idle");
            setProgress(0);
            setLabel("");
          }, 900);
          return "done";
        });
      }
    };

    const unsubMutations = queryClient.getMutationCache().subscribe((event) => {
      if (event?.type === "updated" && event.mutation?.state.status === "error") {
        clearHideTimer();
        wasSyncingRef.current = false;
        const err = event.mutation.state.error;
        const msg = err instanceof Error ? err.message : "Sync failed";
        setErrorMsg(msg);
        setPhase("error");
        setProgress(100);
        setLabel(`Sync error: ${msg}`);
        return;
      }
      syncCounts();
    });

    const unsubQueries = queryClient.getQueryCache().subscribe((event) => {
      if (
        event?.type === "updated" &&
        event.query?.state.status === "error" &&
        event.query?.state.fetchStatus === "idle"
      ) {
        const err = event.query.state.error;
        const msg = err instanceof Error ? err.message : "Background sync failed";
        setErrorMsg(msg);
        setPhase("error");
        setProgress(100);
        setLabel(`Sync error: ${msg}`);
        return;
      }
      syncCounts();
    });

    syncCounts();

    return () => {
      unsubMutations();
      unsubQueries();
      clearHideTimer();
    };
  }, [queryClient]);

  useEffect(() => {
    if (phase !== "syncing") return;
    const interval = window.setInterval(() => {
      setProgress((prev) => {
        if (prev >= 92) return prev;
        const step = Math.max(2, Math.round((92 - prev) * 0.18));
        return Math.min(92, prev + step);
      });
    }, 180);
    return () => window.clearInterval(interval);
  }, [phase]);

  const visible = phase !== "idle";
  const isError = phase === "error" && Boolean(errorMsg);
  const barColor = isError
    ? "var(--mantine-color-red-6)"
    : "var(--mantine-primary-color-filled)";

  return (
    <Box
      w="100%"
      onClick={
        isError
          ? () => {
              setErrorMsg(null);
              setPhase("idle");
              setProgress(0);
              setLabel("");
            }
          : undefined
      }
      title={isError ? `${errorMsg} (click to dismiss)` : undefined}
      style={{
        opacity: visible ? 1 : 0,
        pointerEvents: isError ? "auto" : "none",
        cursor: isError ? "pointer" : "default",
        transition: "opacity 220ms ease",
      }}
    >
      <Box
        w="100%"
        h={2}
        style={{
          borderRadius: 999,
          overflow: "hidden",
          backgroundColor: "var(--mantine-color-default-border)",
        }}
      >
        <Box
          h="100%"
          style={{
            width: `${Math.max(0, Math.min(100, progress))}%`,
            backgroundColor: barColor,
            transition: "width 180ms ease",
          }}
        />
      </Box>
      <Text
        truncate
        mt={2}
        style={{
          fontSize: 7.5,
          lineHeight: 1.2,
          letterSpacing: "0.02em",
          color: isError ? "var(--mantine-color-red-6)" : "var(--mantine-color-dimmed)",
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {isError ? label : `${label} ${Math.round(progress)}%`}
      </Text>
    </Box>
  );
}
