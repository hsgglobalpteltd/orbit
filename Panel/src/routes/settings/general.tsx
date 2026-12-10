import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Card, Collapse, NumberInput, PasswordInput, Radio, Select, SimpleGrid, Switch, TextInput } from "@mantine/core";
import { IconChevronDown, IconChevronRight } from "@tabler/icons-react";
import {
  Box,
  Button,
  Divider,
  Group,
  Loader,
  Modal,
  Paper,
  Stack,
  Text,
  notifications,
} from "@/ui";
import {
  fetchAppVersions,
  fetchB2bPortalSettings,
  fetchOrdersSetting,
  fetchTiktokSettings,
  updateAppVersions,
  updateB2bPortalSettings,
  updateOrdersSetting,
  updateTiktokSettings,
  type B2BFlowMode,
} from "@/lib/api";
import { writeLocalCache } from "../../../../shared/local-cache";
import { getStoredUser } from "@/lib/session";

function formatDateTimeDMY(ts?: number): string {
  if (!ts) return "-";
  const d = new Date(Number(ts));
  if (Number.isNaN(d.getTime())) return "-";
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}

function flowLabel(mode: string): string {
  return mode === "final_to_finance"
    ? "Final Data to Finance (Auto DO & INV)"
    : "Finance First (Million DO & INV)";
}

export function GeneralSettingsPage() {
  const queryClient = useQueryClient();
  const currentUser = getStoredUser();
  const roleLower = String(currentUser?.role || "").trim().toLowerCase();
  const isManagerOrAbove =
    roleLower === "director" || roleLower === "manager" || roleLower === "administrator";

  const [pendingMode, setPendingMode] = useState<B2BFlowMode | null>(null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [portalEmails, setPortalEmails] = useState<string[]>([
    "sales@hsg-global.com",
    "",
    "",
    "",
  ]);
  const [openWorkflowCard, setOpenWorkflowCard] = useState(false);
  const [openPortalEmailsCard, setOpenPortalEmailsCard] = useState(false);
  const [openTiktokCard, setOpenTiktokCard] = useState(false);
  const [openVersionsCard, setOpenVersionsCard] = useState(false);
  const [opVersion, setOpVersion] = useState("Orbit Panel - Demo Ver 26.1");
  const [otVersion, setOtVersion] = useState("Orbit Trade - Demo Ver 26.1");
  const [oaVersion, setOaVersion] = useState("Orbit App - Demo Ver 26.1");

  const versionsQuery = useQuery({
    queryKey: ["app-versions"],
    queryFn: fetchAppVersions,
  });

  useEffect(() => {
    const v = versionsQuery.data;
    if (!v) return;
    setOpVersion(v.op_version || "Orbit Panel - Demo Ver 26.1");
    setOtVersion(v.ot_version || "Orbit Trade - Demo Ver 26.1");
    setOaVersion(v.oa_version || "Orbit App - Demo Ver 26.1");
  }, [versionsQuery.data]);

  const saveVersionsMutation = useMutation({
    mutationFn: () =>
      updateAppVersions({
        op_version: opVersion,
        ot_version: otVersion,
        oa_version: oaVersion,
      }),
    onSuccess: (res) => {
      const next = {
        op_version: res.op_version,
        ot_version: res.ot_version,
        oa_version: res.oa_version,
      };
      writeLocalCache("orbit_app_versions", next);
      queryClient.invalidateQueries({ queryKey: ["app-versions"] });
      notifications.show({
        color: "teal",
        title: "Versions Updated",
        message: "App version labels saved.",
      });
    },
    onError: (err: Error) => {
      notifications.show({
        color: "red",
        title: "Failed to Update Versions",
        message: err.message,
      });
    },
  });
  const [tiktokInterval, setTiktokInterval] = useState("5M");
  const [tiktokWorkingDays, setTiktokWorkingDays] = useState("Mon,Tue,Wed,Thu,Fri,Sat,Sun");
  const [tiktokTimeFrom, setTiktokTimeFrom] = useState("06:00");
  const [tiktokTimeTo, setTiktokTimeTo] = useState("21:00");
  const [tiktokAwbScale, setTiktokAwbScale] = useState<number>(65);
  const [tiktokAutoAwb, setTiktokAutoAwb] = useState<boolean>(true);

  const tiktokQuery = useQuery({
    queryKey: ["tiktok", "settings"],
    queryFn: fetchTiktokSettings,
  });

  useEffect(() => {
    const s = tiktokQuery.data?.settings;
    if (!s) return;
    setTiktokInterval(s.sync_interval || "5M");
    setTiktokWorkingDays(s.sync_working_days || "Mon,Tue,Wed,Thu,Fri,Sat,Sun");
    setTiktokTimeFrom(s.sync_time_from || "06:00");
    setTiktokTimeTo(s.sync_time_to || "21:00");
    setTiktokAwbScale(Number(s.awb_print_scale || 65));
    setTiktokAutoAwb(Boolean(s.webhook_auto_awb));
  }, [tiktokQuery.data]);

  const saveTiktokMutation = useMutation({
    mutationFn: () =>
      updateTiktokSettings({
        sync_interval: tiktokInterval,
        sync_working_days: tiktokWorkingDays,
        sync_time_from: tiktokTimeFrom,
        sync_time_to: tiktokTimeTo,
        awb_print_scale: tiktokAwbScale,
        webhook_auto_awb: tiktokAutoAwb,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["tiktok", "settings"] });
      notifications.show({
        color: "teal",
        title: "TikTok Settings Saved",
        message: "Updated TikTok configuration.",
      });
    },
    onError: (err: Error) => {
      notifications.show({
        color: "red",
        title: "Failed to Save TikTok Settings",
        message: err.message,
      });
    },
  });

  const portalSettingQuery = useQuery({
    queryKey: ["b2b-portal-settings"],
    queryFn: fetchB2bPortalSettings,
  });

  useEffect(() => {
    const emails = portalSettingQuery.data?.settings?.notification_emails;
    if (Array.isArray(emails)) {
      setPortalEmails([0, 1, 2, 3].map((i) => String(emails[i] || "")));
    }
  }, [portalSettingQuery.data]);

  const savePortalEmailsMutation = useMutation({
    mutationFn: () =>
      updateB2bPortalSettings({
        notification_emails: portalEmails,
        updated_by: currentUser?.name || currentUser?.email || "Admin",
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["b2b-portal-settings"] });
      notifications.show({
        color: "green",
        title: "Saved",
        message: "B2B notification emails updated.",
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Save Failed", message: err.message });
    },
  });

  const settingQuery = useQuery({
    queryKey: ["orders-setting"],
    queryFn: fetchOrdersSetting,
  });

  const updateMutation = useMutation({
    mutationFn: (payload: { mode: B2BFlowMode; password: string }) =>
      updateOrdersSetting({ b2b_flow_mode: payload.mode, current_password: payload.password }),
    onMutate: async (payload) => {
      await queryClient.cancelQueries({ queryKey: ["orders-setting"] });
      const prev = queryClient.getQueryData<{ setting: Awaited<ReturnType<typeof fetchOrdersSetting>>["setting"] }>(["orders-setting"]);
      const now = Date.now();
      const actor = currentUser?.name || currentUser?.email || "Manager";
      queryClient.setQueryData(["orders-setting"], (old: typeof prev) => {
        const cur = old?.setting;
        return {
          setting: {
            id: cur?.id || "default",
            b2b_flow_mode: payload.mode,
            updated_by: actor,
            updated_at: now,
            logs: [
              ...(Array.isArray(cur?.logs) ? cur.logs : []),
              {
                from: cur?.b2b_flow_mode || "finance_first",
                to: payload.mode,
                changedBy: actor,
                role: currentUser?.role,
                timestamp: now,
              },
            ],
          },
        };
      });
      setPendingMode(null);
      setCurrentPassword("");
      return { prev };
    },
    onSuccess: (res) => {
      queryClient.setQueryData(["orders-setting"], res);
      notifications.show({
        color: "teal",
        title: "Settings Saved",
        message:
          res.setting.b2b_flow_mode === "final_to_finance"
            ? "B2B workflow changed to Final Data to Finance."
            : "B2B workflow changed to Finance First.",
      });
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.prev) {
        queryClient.setQueryData(["orders-setting"], ctx.prev);
      }
      notifications.show({
        color: "red",
        title: "Verification Failed",
        message: err instanceof Error ? err.message : "Failed to save settings.",
      });
    },
  });

  const setting = settingQuery.data?.setting;
  const currentMode = setting?.b2b_flow_mode || "finance_first";
  const logs = Array.isArray(setting?.logs) ? [...setting.logs].reverse() : [];

  return (
    <Paper withBorder h="100%" style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}>
      <Group
        px="md"
        py="sm"
        justify="space-between"
        style={{ borderBottom: "1px solid var(--mantine-color-default-border)" }}
      >
        <Box>
          <Text size="md" fw={700}>
            General Settings
          </Text>
          <Text size="xs" c="dimmed">
            Configure system workflow preferences and order processing rules.
          </Text>
        </Box>
      </Group>

      <Box p="md" style={{ flex: 1, overflowY: "auto" }}>
        <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md" style={{ alignItems: "start" }}>
        <Card withBorder p="md">
          <Stack gap="sm">
            <Group
              justify="space-between"
              align="flex-start"
              wrap="nowrap"
              style={{ cursor: "pointer", userSelect: "none" }}
              onClick={() => setOpenWorkflowCard((prev) => !prev)}
            >
              <Group gap="xs" align="flex-start" wrap="nowrap">
                <Box mt={2}>
                  {openWorkflowCard ? <IconChevronDown size={16} /> : <IconChevronRight size={16} />}
                </Box>
                <Box>
                  <Text size="sm" fw={700}>
                    B2B Orders Workflow
                  </Text>
                  <Text size="xs" c="dimmed">
                    Choose whether DO &amp; INV are generated in Million first, or generated directly
                    with the Order Number and sent to Million after delivery.
                  </Text>
                </Box>
              </Group>
              {!isManagerOrAbove && (
                <Text size="xs" c="dimmed" fw={600} style={{ whiteSpace: "nowrap" }}>
                  Manager+ Only
                </Text>
              )}
            </Group>

            <Collapse expanded={openWorkflowCard}>
              <Stack gap="sm" pt="xs">
                {settingQuery.isLoading ? (
              <Loader size="sm" />
            ) : (
              <Radio.Group
                value={currentMode}
                onChange={(val: string) => {
                  if (!isManagerOrAbove) return;
                  if (
                    (val === "finance_first" || val === "final_to_finance") &&
                    val !== currentMode
                  ) {
                    setCurrentPassword("");
                    setPendingMode(val);
                  }
                }}
              >
                <Stack gap="sm" mt="xs">
                  <Radio
                    value="finance_first"
                    disabled={!isManagerOrAbove}
                    label="Finance First (Million DO & INV)"
                    description="PO > Record in Million to Create DO & INV > Fulfillment > Compare GDN with INV to close order"
                  />
                  <Radio
                    value="final_to_finance"
                    disabled={!isManagerOrAbove}
                    label="Final Data to Finance (Auto DO & INV Number)"
                    description="PO > Generate DO & INV > Fulfillment > GDN > Record in Million INV to close order"
                  />
                </Stack>
              </Radio.Group>
            )}

            <Divider my={4} />

            <Group justify="space-between">
              <Text size="xs" c="dimmed">
                Last Changed By: <strong>{setting?.updated_by || "System"}</strong>
              </Text>
              <Text size="xs" c="dimmed">
                {formatDateTimeDMY(setting?.updated_at)}
              </Text>
            </Group>

            {logs.length > 0 && (
              <Stack gap={4} mt="xs">
                <Text size="xs" fw={600} c="dimmed">
                  Change Log
                </Text>
                {logs.slice(0, 5).map((entry, i) => (
                  <Text key={i} size="xs" c="dimmed">
                    {formatDateTimeDMY(entry.timestamp)} — <strong>{entry.changedBy}</strong>
                    {entry.role ? ` (${entry.role})` : ""}: {flowLabel(entry.from)} →{" "}
                    {flowLabel(entry.to)}
                  </Text>
                ))}
              </Stack>
            )}
              </Stack>
            </Collapse>
          </Stack>
        </Card>

        <Card withBorder radius="md" p="md">
          <Stack gap="sm">
            <Group
              gap="xs"
              align="flex-start"
              wrap="nowrap"
              style={{ cursor: "pointer", userSelect: "none" }}
              onClick={() => setOpenPortalEmailsCard((prev) => !prev)}
            >
              <Box mt={2}>
                {openPortalEmailsCard ? <IconChevronDown size={16} /> : <IconChevronRight size={16} />}
              </Box>
              <Box>
                <Text size="sm" fw={700}>
                  B2B Website Order &amp; Quote Notification Emails
                </Text>
                <Text size="xs" c="dimmed">
                  Quote requests and new B2B orders from the website send email notifications to these addresses (up to 4 recipients).
                </Text>
              </Box>
            </Group>

            <Collapse expanded={openPortalEmailsCard}>
              <Stack gap="sm" pt="xs">
                <Stack gap="xs">
                  {[0, 1, 2, 3].map((idx) => (
                    <TextInput
                      key={idx}
                      label={`Notification Email ${idx + 1}`}
                      placeholder={idx === 0 ? "sales@hsg-global.com" : "optional@hsg-global.com"}
                      value={portalEmails[idx] || ""}
                      onChange={(e) => {
                        const val = e.currentTarget.value;
                        setPortalEmails((prev) => prev.map((item, i) => (i === idx ? val : item)));
                      }}
                    />
                  ))}
                </Stack>

                <Group justify="flex-end">
                  <Button
                    size="xs"
                    loading={savePortalEmailsMutation.isPending}
                    onClick={() => savePortalEmailsMutation.mutate()}
                  >
                    Save Notification Emails
                  </Button>
                </Group>
              </Stack>
            </Collapse>
          </Stack>
        </Card>

        <Card withBorder radius="md" p="md">
          <Stack gap="sm">
            <Group
              justify="space-between"
              align="flex-start"
              wrap="nowrap"
              style={{ cursor: "pointer" }}
              onClick={() => setOpenTiktokCard((v) => !v)}
            >
              <Box>
                <Group gap={6} wrap="nowrap">
                  {openTiktokCard ? (
                    <IconChevronDown size={15} />
                  ) : (
                    <IconChevronRight size={15} />
                  )}
                  <Text fw={600} size="sm">
                    TikTok Operations Settings
                  </Text>
                </Group>
                <Text size="xs" c="dimmed" mt={2} ml={21}>
                  Connected TikTok shops, AWB print scale, and schedule preferences.
                </Text>
              </Box>
            </Group>

            <Collapse expanded={openTiktokCard}>
              <Stack gap="sm" pt="xs">
                {tiktokQuery.isLoading ? (
                  <Loader size="sm" />
                ) : (
                  <>
                    <Box>
                      <Text size="xs" fw={600} mb={4}>
                        Connected TikTok Shops
                      </Text>
                      <Stack gap={4}>
                        {(tiktokQuery.data?.shops || []).map((shop) => (
                          <Text key={shop.id} size="xs" c="dimmed">
                            • <strong>{shop.name}</strong> (ID: {shop.id})
                          </Text>
                        ))}
                      </Stack>
                    </Box>

                    <Divider />

                    <Group grow>
                      <Select
                        label="Sync Interval"
                        size="xs"
                        data={["5M", "15M", "30M", "1H", "Manual"]}
                        value={tiktokInterval}
                        onChange={(v) => setTiktokInterval(v || "5M")}
                      />
                      <NumberInput
                        label="AWB Print Scale (%)"
                        size="xs"
                        min={30}
                        max={100}
                        value={tiktokAwbScale}
                        onChange={(v) => setTiktokAwbScale(Number(v || 65))}
                      />
                    </Group>

                    <Group grow>
                      <TextInput
                        label="Active Time From"
                        size="xs"
                        value={tiktokTimeFrom}
                        onChange={(e) => setTiktokTimeFrom(e.currentTarget.value)}
                      />
                      <TextInput
                        label="Active Time To"
                        size="xs"
                        value={tiktokTimeTo}
                        onChange={(e) => setTiktokTimeTo(e.currentTarget.value)}
                      />
                    </Group>

                    <TextInput
                      label="Working Days"
                      size="xs"
                      value={tiktokWorkingDays}
                      onChange={(e) => setTiktokWorkingDays(e.currentTarget.value)}
                    />

                    <Switch
                      label="Auto-create AWB on webhook"
                      size="xs"
                      checked={tiktokAutoAwb}
                      onChange={(e) => setTiktokAutoAwb(e.currentTarget.checked)}
                    />

                    <Group justify="flex-end">
                      <Button
                        size="xs"
                        loading={saveTiktokMutation.isPending}
                        onClick={() => saveTiktokMutation.mutate()}
                      >
                        Save TikTok Settings
                      </Button>
                    </Group>
                  </>
                )}
              </Stack>
            </Collapse>
          </Stack>
        </Card>

        <Card withBorder radius="md" p="md">
          <Stack gap="sm">
            <Group
              justify="space-between"
              align="flex-start"
              wrap="nowrap"
              style={{ cursor: "pointer" }}
              onClick={() => setOpenVersionsCard((v) => !v)}
            >
              <Box>
                <Group gap={6} wrap="nowrap">
                  {openVersionsCard ? (
                    <IconChevronDown size={15} />
                  ) : (
                    <IconChevronRight size={15} />
                  )}
                  <Text fw={600} size="sm">
                    App Version Labels
                  </Text>
                </Group>
                <Text size="xs" c="dimmed" mt={2} ml={21}>
                  Customize the footer version text displayed across Orbit SaaS.
                </Text>
              </Box>
            </Group>

            <Collapse expanded={openVersionsCard}>
              <Stack gap="sm" pt="xs">
                <TextInput
                  label="Orbit Panel (OP) Version"
                  size="xs"
                  value={opVersion}
                  onChange={(e) => setOpVersion(e.currentTarget.value)}
                />
                <TextInput
                  label="Orbit Trade (OT) Version"
                  size="xs"
                  value={otVersion}
                  onChange={(e) => setOtVersion(e.currentTarget.value)}
                />
                <TextInput
                  label="Orbit App (OA) Version"
                  size="xs"
                  value={oaVersion}
                  onChange={(e) => setOaVersion(e.currentTarget.value)}
                />
                <Group justify="flex-end">
                  <Button
                    size="xs"
                    loading={saveVersionsMutation.isPending}
                    onClick={() => saveVersionsMutation.mutate()}
                  >
                    Save Version Labels
                  </Button>
                </Group>
              </Stack>
            </Collapse>
          </Stack>
        </Card>
        </SimpleGrid>
      </Box>

      <Modal
        opened={Boolean(pendingMode)}
        onClose={() => {
          setPendingMode(null);
          setCurrentPassword("");
        }}
        title="Confirm Workflow Change"
        size="sm"
        centered
      >
        <Stack gap="sm">
          <Text size="xs" c="dimmed">
            Switching to <strong>{pendingMode ? flowLabel(pendingMode) : ""}</strong>. Enter your
            current password to confirm.
          </Text>
          <PasswordInput
            label="Current Password"
            placeholder="Enter current password"
            required
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.currentTarget.value)}
          />
          <Group justify="flex-end" mt="xs">
            <Button
              variant="default"
              size="xs"
              onClick={() => {
                setPendingMode(null);
                setCurrentPassword("");
              }}
            >
              Cancel
            </Button>
            <Button
              size="xs"
              loading={updateMutation.isPending}
              disabled={!currentPassword}
              onClick={() => {
                if (!pendingMode) return;
                updateMutation.mutate({ mode: pendingMode, password: currentPassword });
              }}
            >
              Confirm Change
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Paper>
  );
}
