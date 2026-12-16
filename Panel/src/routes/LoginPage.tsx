import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
  IconArrowLeft,
  IconBackspace,
  IconKey,
  IconLock,
  IconMoon,
  IconSun,
} from "@tabler/icons-react";
import {
  ActionIcon,
  Box,
  Button,
  Center,
  Flex,
  Group,
  Image,
  SimpleGrid,
  Stack,
  Tabs,
  Text,
  TextInput,
  Tooltip,
  UnstyledButton,
  notifications,
  useMantineColorScheme,
} from "@/ui";
import { QUICK_COLORS, QUICK_SHAPES, ShapeGlyph } from "@/components/QuickTapSelector";
import { loginWithEmailPassword, loginWithQuickTap, resetPasswordWithToken } from "@/lib/api";
import { saveAuthSession, type SessionUser } from "@/lib/session";
import { AuthSplitLayout } from "../../../shared/components/AuthSplitLayout";
import { useOrbitAppVersions } from "../../../shared/lib/useAppVersions";

const KEYPAD_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "C", "0", "DEL"] as const;

export function LoginPage() {
  const navigate = useNavigate();
  const { colorScheme, toggleColorScheme } = useMantineColorScheme();
  const appVersions = useOrbitAppVersions();

  const [step, setStep] = useState<"pin" | "color" | "shape">("pin");
  const [pin, setPin] = useState("");
  const [quickColor, setQuickColor] = useState("Blue");

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const [resetToken, setResetToken] = useState(() =>
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search).get("reset_token") || ""
      : ""
  );
  const [newResetPw, setNewResetPw] = useState("");
  const [confirmResetPw, setConfirmResetPw] = useState("");
  const resetMutation = useMutation({
    mutationFn: () => {
      if (newResetPw.length < 6) throw new Error("Password must be at least 6 characters.");
      if (newResetPw !== confirmResetPw) throw new Error("Passwords do not match.");
      return resetPasswordWithToken(resetToken, newResetPw);
    },
    onSuccess: () => {
      setResetToken("");
      setNewResetPw("");
      setConfirmResetPw("");
      if (typeof window !== "undefined") {
        window.history.replaceState({}, "", "/login");
      }
      notifications.show({
        color: "green",
        title: "Password Reset",
        message: "Your new password is set. You can now sign in.",
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Reset Failed", message: err.message });
    },
  });

  const completeLogin = (token: string, user: SessionUser) => {
    saveAuthSession(token, user);
    notifications.show({
      color: "green",
      title: "Welcome back",
      message: `Signed in as ${user.name || user.email}`,
    });
    navigate({ to: "/" });
  };

  const quickTapMutation = useMutation({
    mutationFn: ({ color, shape, code }: { color: string; shape: string; code: string }) =>
      loginWithQuickTap({ color, shape, pin: code }),
    onSuccess: (res) => {
      completeLogin(res.token, res.user);
    },
    onError: (err: Error) => {
      setPin("");
      setStep("pin");
      notifications.show({
        color: "red",
        title: "Quick Access Failed",
        message: err.message,
      });
    },
  });

  const emailMutation = useMutation({
    mutationFn: () =>
      loginWithEmailPassword({ email: email.trim(), password }),
    onSuccess: (res) => {
      completeLogin(res.token, res.user);
    },
    onError: (err: Error) => {
      notifications.show({
        color: "red",
        title: "Sign-In Failed",
        message: err.message,
      });
    },
  });

  const handleDigit = (key: (typeof KEYPAD_KEYS)[number]) => {
    if (quickTapMutation.isPending) return;
    if (key === "C") {
      setPin("");
      return;
    }
    if (key === "DEL") {
      setPin((prev) => prev.slice(0, -1));
      return;
    }
    if (pin.length >= 4) return;
    const next = pin + key;
    setPin(next);
    if (next.length === 4) {
      setStep("color");
    }
  };

  const handlePickColor = (colorName: string) => {
    setQuickColor(colorName);
    setStep("shape");
  };

  const handlePickShape = (shapeName: string) => {
    quickTapMutation.mutate({ color: quickColor, shape: shapeName, code: pin });
  };

  const activeHex = QUICK_COLORS.find((c) => c.name === quickColor)?.hex || "#2563EB";

  return (
    <AuthSplitLayout
      versionLabel={appVersions.op_version}
      colorScheme={colorScheme === "dark" ? "dark" : "light"}
      onToggleColorScheme={() => toggleColorScheme()}
    >
            <Tabs
              defaultValue="quick-tap"
              onChange={() => {
                setStep("pin");
                setPin("");
              }}
            >
              <Tabs.List grow>
                <Tabs.Tab value="quick-tap" leftSection={<IconKey size={15} />}>
                  Quick Access
                </Tabs.Tab>
                <Tabs.Tab value="password" leftSection={<IconLock size={15} />}>
                  Password
                </Tabs.Tab>
              </Tabs.List>

              <Tabs.Panel value="quick-tap" pt="md">
                {step === "pin" && (
                  <Stack gap="sm">
                    <Text size="xs" fw={600} c="dimmed" ta="center">
                      Enter 4-Digit PIN
                    </Text>

                    <Group justify="center" gap="sm" my={4}>
                      {[0, 1, 2, 3].map((idx) => {
                        const filled = idx < pin.length;
                        return (
                          <Box
                            key={idx}
                            w={44}
                            h={44}
                            style={{
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                              borderRadius: "var(--mantine-radius-default)",
                              border: filled
                                ? "2px solid var(--mantine-color-text)"
                                : "1px solid var(--mantine-color-default-border)",
                              fontSize: 22,
                              fontWeight: 700,
                            }}
                          >
                            {filled ? "•" : ""}
                          </Box>
                        );
                      })}
                    </Group>

                    <SimpleGrid cols={3} spacing="xs">
                      {KEYPAD_KEYS.map((key) => (
                        <Button
                          key={key}
                          variant={key === "C" || key === "DEL" ? "light" : "default"}
                          color={key === "C" ? "red" : key === "DEL" ? "gray" : undefined}
                          h={46}
                          fz="md"
                          fw={600}
                          onClick={() => handleDigit(key)}
                        >
                          {key === "DEL" ? <IconBackspace size={18} stroke={1.6} /> : key}
                        </Button>
                      ))}
                    </SimpleGrid>
                  </Stack>
                )}

                {step === "color" && (
                  <Stack gap="md">
                    <Group justify="space-between" align="center">
                      <Button
                        size="compact-xs"
                        variant="subtle"
                        leftSection={<IconArrowLeft size={14} />}
                        onClick={() => {
                          setPin("");
                          setStep("pin");
                        }}
                      >
                        Back
                      </Button>
                      <Text size="xs" fw={600} c="dimmed">
                        Select Color
                      </Text>
                      <Box w={48} />
                    </Group>

                    <SimpleGrid cols={2} spacing="sm" w="100%" maw={240} mx="auto">
                      {QUICK_COLORS.map((c) => (
                        <UnstyledButton
                          key={c.name}
                          type="button"
                          aria-label={c.name}
                          onClick={() => handlePickColor(c.name)}
                          style={{
                            aspectRatio: "1 / 1",
                            width: "100%",
                            borderRadius: "var(--mantine-radius-md)",
                            backgroundColor: c.hex,
                            border: "2px solid rgba(0,0,0,0.12)",
                          }}
                        />
                      ))}
                    </SimpleGrid>
                  </Stack>
                )}

                {step === "shape" && (
                  <Stack gap="md">
                    <Group justify="space-between" align="center">
                      <Button
                        size="compact-xs"
                        variant="subtle"
                        leftSection={<IconArrowLeft size={14} />}
                        disabled={quickTapMutation.isPending}
                        onClick={() => setStep("color")}
                      >
                        Back
                      </Button>
                      <Text size="xs" fw={600} c="dimmed">
                        Select Shape
                      </Text>
                      <Box w={48} />
                    </Group>

                    <SimpleGrid cols={2} spacing="sm" w="100%" maw={240} mx="auto">
                      {QUICK_SHAPES.map((s) => (
                        <UnstyledButton
                          key={s}
                          type="button"
                          aria-label={s}
                          disabled={quickTapMutation.isPending}
                          onClick={() => handlePickShape(s)}
                          style={{
                            aspectRatio: "1 / 1",
                            width: "100%",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            borderRadius: "var(--mantine-radius-md)",
                            border: `2px solid ${activeHex}`,
                            backgroundColor: "var(--mantine-color-default-hover)",
                          }}
                        >
                          <ShapeGlyph shape={s} color={activeHex} size={42} />
                        </UnstyledButton>
                      ))}
                    </SimpleGrid>
                  </Stack>
                )}
              </Tabs.Panel>

              <Tabs.Panel value="password" pt="md">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    emailMutation.mutate();
                  }}
                >
                  <Stack gap="sm">
                    <TextInput
                      label="Email"
                      placeholder="name@hsgglobal.sg"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.currentTarget.value)}
                    />
                    <TextInput
                      label="Password"
                      type="password"
                      placeholder="Enter password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.currentTarget.value)}
                    />
                    <Button
                      type="submit"
                      fullWidth
                      loading={emailMutation.isPending}
                      mt="xs"
                    >
                      Sign In
                    </Button>
                  </Stack>
                </form>
              </Tabs.Panel>
            </Tabs>

            {resetToken && (
              <Box mt="lg" pt="md" style={{ borderTop: "1px solid var(--mantine-color-default-border)" }}>
                <Text size="sm" fw={700} mb="xs">
                  Set New Password
                </Text>
                <Stack gap="xs">
                  <TextInput
                    label="New Password"
                    type="password"
                    placeholder="At least 6 characters"
                    value={newResetPw}
                    onChange={(e) => setNewResetPw(e.currentTarget.value)}
                  />
                  <TextInput
                    label="Confirm New Password"
                    type="password"
                    placeholder="Re-enter new password"
                    value={confirmResetPw}
                    onChange={(e) => setConfirmResetPw(e.currentTarget.value)}
                  />
                  <Group grow mt="xs">
                    <Button
                      variant="default"
                      onClick={() => {
                        setResetToken("");
                        window.history.replaceState({}, "", "/login");
                      }}
                    >
                      Cancel
                    </Button>
                    <Button
                      loading={resetMutation.isPending}
                      onClick={() => resetMutation.mutate()}
                    >
                      Save Password
                    </Button>
                  </Group>
                </Stack>
              </Box>
            )}
    </AuthSplitLayout>
  );
}
