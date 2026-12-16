import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import {
  Box,
  Button,
  Center,
  Group,
  Image,
  Loader,
  Paper,
  PinInput,
  Stack,
  Text,
  TextInput,
  Title,
  useComputedColorScheme,
} from "@mantine/core";
import { IconAlertTriangle, IconLock, IconRefresh } from "@tabler/icons-react";
import { verifyOrbitTerminalIp } from "../lib/orbitOrdersApi";

export interface TerminalSession {
  clientIp: string;
  terminalName: string;
  allowedPages: string[];
  lockTerminal: () => void;
  refreshTerminal: () => Promise<void>;
}

const TerminalContext = createContext<TerminalSession>({
  clientIp: "",
  terminalName: "",
  allowedPages: [],
  lockTerminal: () => {},
  refreshTerminal: async () => {},
});

export function useTerminalSession() {
  return useContext(TerminalContext);
}

export function TerminalAuthGate({ children }: { children: React.ReactNode }) {
  const colorScheme = useComputedColorScheme("light", { getInitialValueInEffect: true });
  const [status, setStatus] = useState<"loading" | "unregistered" | "prompt_pin" | "authenticated">(
    "loading"
  );
  const [clientIp, setClientIp] = useState("");
  const [manualIp, setManualIp] = useState(() => localStorage.getItem("local_terminal_ip") || "");
  const [terminalName, setTerminalName] = useState("");
  const [allowedPages, setAllowedPages] = useState<string[]>([]);
  const [terminalPin, setTerminalPin] = useState("");

  const [enteredPin, setEnteredPin] = useState("");
  const [pinError, setPinError] = useState(false);

  const verify = useCallback(async () => {
    setStatus("loading");
    try {
      const localIp = localStorage.getItem("local_terminal_ip") || "";
      const data = await verifyOrbitTerminalIp(localIp);
      setClientIp(data.ip || "");

      if (data.registered) {
        setTerminalName(data.name || "");
        setAllowedPages(data.allowedPages || []);
        setTerminalPin(data.pin || "");

        localStorage.setItem("terminal_name", data.name || "");
        localStorage.setItem("terminal_allowed_pages", JSON.stringify(data.allowedPages || []));
        localStorage.setItem("terminal_ip", data.ip || "");

        if (localStorage.getItem("terminal_auth") === "true") {
          setStatus("authenticated");
        } else {
          setStatus("prompt_pin");
        }
      } else {
        setStatus("unregistered");
      }
    } catch {
      setStatus("unregistered");
    }
  }, []);

  useEffect(() => {
    void verify();
  }, [verify]);

  const handlePinComplete = (val: string) => {
    setEnteredPin(val);
    if (val.length === 4) {
      if (val === terminalPin) {
        localStorage.setItem("terminal_auth", "true");
        setPinError(false);
        setEnteredPin("");
        setStatus("authenticated");
      } else {
        setPinError(true);
        setEnteredPin("");
      }
    } else {
      setPinError(false);
    }
  };

  const lockTerminal = useCallback(() => {
    localStorage.removeItem("terminal_auth");
    setEnteredPin("");
    setPinError(false);
    setStatus("prompt_pin");
  }, []);

  if (status === "loading") {
    return (
      <Center h="100vh" bg="var(--mantine-color-body)">
        <Stack align="center" gap="sm">
          <Loader size="md" />
          <Text size="sm" c="dimmed">
            Verifying Orbit Tiktok Terminal...
          </Text>
        </Stack>
      </Center>
    );
  }

  if (status === "unregistered") {
    return (
      <Center h="100vh" p="md" bg="var(--mantine-color-body)">
        <Paper withBorder p="xl" radius="md" w="100%" maw={440}>
          <Stack gap="md">
            <Group gap="xs">
              <IconAlertTriangle size={22} color="var(--mantine-color-orange-6)" />
              <Title order={4}>Unregistered Terminal</Title>
            </Group>
            <Text size="xs" c="dimmed">
              Your IP address (<Text span ff="monospace" fw={600}>{clientIp || "Unknown"}</Text>) is
              not registered in{" "}
              <Text span fw={600}>
                Settings → TikTok → Terminal Registry
              </Text>
              .
            </Text>
            <Group gap="xs" align="flex-end" wrap="nowrap">
              <TextInput
                flex={1}
                label="Override Local Terminal IP"
                placeholder="e.g. 192.168.50.35"
                value={manualIp}
                onChange={(e) => setManualIp(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    localStorage.setItem("local_terminal_ip", manualIp.trim());
                    void verify();
                  }
                }}
                styles={{ input: { fontFamily: "monospace" } }}
              />
              <Button
                variant="default"
                h={36}
                leftSection={<IconRefresh size={14} />}
                onClick={() => {
                  localStorage.setItem("local_terminal_ip", manualIp.trim());
                  void verify();
                }}
              >
                Verify IP
              </Button>
            </Group>
            <Group
              justify="center"
              gap="sm"
              pt="sm"
              w="100%"
              style={{ borderTop: "1px solid var(--mantine-color-default-border)" }}
            >
              <Image
                src="/orbit-footer-logo.png"
                alt="Orbit"
                h={30}
                w="auto"
                fit="contain"
                style={{
                  filter: colorScheme === "dark" ? "invert(1)" : undefined,
                }}
              />
              <Box>
                <Text size="xs" fw={600} lh={1.3}>
                  HSG Global Pte Ltd
                </Text>
                <Text size="11px" c="dimmed" lh={1.3}>
                  Orbit Tiktok Terminal - v1.0
                </Text>
              </Box>
            </Group>
          </Stack>
        </Paper>
      </Center>
    );
  }

  if (status === "prompt_pin") {
    return (
      <Center h="100vh" p="md" bg="var(--mantine-color-body)">
        <Paper withBorder p={0} radius="md" w="100%" maw={380} style={{ overflow: "hidden" }}>
          <Center bg="#1C2818" py={28} px="lg">
            <img
              src="/logo-official.png"
              alt="HSG Global"
              style={{ height: 68, objectFit: "contain" }}
            />
          </Center>
          <Stack align="center" gap="md" p="xl">
            <Stack align="center" gap={2}>
              <Group gap={6}>
                <IconLock size={16} />
                <Title order={4}>{terminalName || "Terminal Locked"}</Title>
              </Group>
              <Text size="xs" c="dimmed" ff="monospace">
                IP: {clientIp}
              </Text>
            </Stack>

            <Text size="xs" c="dimmed">
              Enter 4-digit terminal PIN to continue
            </Text>

            <PinInput
              length={4}
              type="number"
              mask
              autoFocus
              size="lg"
              value={enteredPin}
              onChange={(val) => {
                setEnteredPin(val);
                if (val.length === 4) handlePinComplete(val);
              }}
              error={pinError}
            />

            {pinError && (
              <Text size="xs" c="red" fw={600}>
                Incorrect PIN. Please try again.
              </Text>
            )}

            <Group
              justify="center"
              gap="sm"
              pt="sm"
              w="100%"
              style={{ borderTop: "1px solid var(--mantine-color-default-border)" }}
            >
              <Image
                src="/orbit-footer-logo.png"
                alt="Orbit"
                h={30}
                w="auto"
                fit="contain"
                style={{
                  filter: colorScheme === "dark" ? "invert(1)" : undefined,
                }}
              />
              <Box>
                <Text size="xs" fw={600} lh={1.3}>
                  HSG Global Pte Ltd
                </Text>
                <Text size="11px" c="dimmed" lh={1.3}>
                  Orbit Tiktok Terminal - v1.0
                </Text>
              </Box>
            </Group>
          </Stack>
        </Paper>
      </Center>
    );
  }

  return (
    <TerminalContext.Provider
      value={{
        clientIp,
        terminalName,
        allowedPages,
        lockTerminal,
        refreshTerminal: verify,
      }}
    >
      {children}
    </TerminalContext.Provider>
  );
}
