import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Card, Checkbox, Collapse, MultiSelect, NumberInput, PasswordInput, Radio, Select, SimpleGrid, Switch, TextInput } from "@mantine/core";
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
  fetchBuyers,
  fetchCompanyDetails,
  fetchOrdersSetting,
  fetchTiktokSettings,
  updateAppVersions,
  updateB2bPortalSettings,
  updateB2bPrintSettings,
  updateCompanyDetails,
  updateOrdersSetting,
  updateTiktokSettings,
  type B2BFlowMode,
  type B2BPrintConfig,
  type B2BPrintRule,
  type PrintDocSlot,
} from "@/lib/api";
import { invalidateSharedCompanyDetailsCache } from "../../../../shared/lib/companyDetails";
import { writeLocalCache } from "../../../../shared/lib/local-cache";
import { getStoredUser } from "@/lib/session";
import {
  fetchWarehouseLockSettings,
  updateWarehouseLockSettings,
} from "@/lib/warehouseApi";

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
  const isAdministrator = roleLower === "administrator";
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
  const [openCompanyCard, setOpenCompanyCard] = useState(false);
  const [openWarehouseLockCard, setOpenWarehouseLockCard] = useState(false);
  const [openPrintDocCard, setOpenPrintDocCard] = useState(false);
  const [printCfg, setPrintCfg] = useState<B2BPrintConfig>({
    enabled: false,
    print_mark_first_do: false,
    default_sequence: ["DO", "INV", "PO"],
    buyer_rules: [],
  });
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [whLockEnabled, setWhLockEnabled] = useState(true);
  const [whLockMode, setWhLockMode] = useState<"3_months" | "custom_date">("3_months");
  const [whLockDate, setWhLockDate] = useState("");

  const warehouseLockQuery = useQuery({
    queryKey: ["warehouse-lock-settings"],
    queryFn: fetchWarehouseLockSettings,
  });

  useEffect(() => {
    const s = warehouseLockQuery.data?.settings;
    if (s) {
      setWhLockEnabled(Boolean(s.lock_enabled));
      setWhLockMode(s.lock_mode === "custom_date" ? "custom_date" : "3_months");
      setWhLockDate(s.lock_before_date || "");
    }
  }, [warehouseLockQuery.data]);

  const saveWarehouseLockMutation = useMutation({
    mutationFn: () =>
      updateWarehouseLockSettings({
        lock_enabled: whLockEnabled,
        lock_mode: whLockMode,
        lock_before_date: whLockDate,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["warehouse-lock-settings"] });
      queryClient.invalidateQueries({ queryKey: ["warehouse-transactions"] });
      notifications.show({
        title: "Warehouse Lock Saved",
        message: whLockEnabled ? "Warehouse period lock is active." : "Warehouse period is now open.",
        color: "green",
      });
    },
    onError: (err: Error) => {
      notifications.show({ title: "Error", message: err.message, color: "red" });
    },
  });
  const [companyAddress, setCompanyAddress] = useState(
    "NO. 9 EUNOS AVE 8A, #02-00, STIE BUILDING, SG 409461"
  );
  const [companyEmail, setCompanyEmail] = useState("sales@hsg-global.com");
  const [companyPhone, setCompanyPhone] = useState("+65 8089 2248");
  const [opVersion, setOpVersion] = useState("Orbit Panel - Demo Ver 26.1");
  const [otVersion, setOtVersion] = useState("Orbit Trade - Demo Ver 26.1");
  const [oaVersion, setOaVersion] = useState("Orbit App - Demo Ver 26.1");

  const companyDetailsQuery = useQuery({
    queryKey: ["company-details"],
    queryFn: fetchCompanyDetails,
  });

  useEffect(() => {
    const c = companyDetailsQuery.data;
    if (!c) return;
    setCompanyAddress(c.address || "");
    setCompanyEmail(c.email || "");
    setCompanyPhone(c.phone || "");
  }, [companyDetailsQuery.data]);

  const saveCompanyDetailsMutation = useMutation({
    mutationFn: () =>
      updateCompanyDetails({
        address: companyAddress,
        email: companyEmail,
        phone: companyPhone,
      }),
    onSuccess: () => {
      invalidateSharedCompanyDetailsCache();
      queryClient.invalidateQueries({ queryKey: ["company-details"] });
      notifications.show({
        color: "green",
        title: "Company Details Updated",
        message: "All documents and PDFs will use the updated company details.",
      });
    },
    onError: (err: Error) => {
      notifications.show({
        color: "red",
        title: "Save Failed",
        message: err.message,
      });
    },
  });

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

  const buyersQuery = useQuery({
    queryKey: ["buyers", "settings-print"],
    queryFn: fetchBuyers,
  });

  useEffect(() => {
    const cfg = settingQuery.data?.setting?.b2b_print_config;
    if (cfg) {
      setPrintCfg({
        enabled: Boolean(cfg.enabled),
        print_mark_first_do: Boolean(cfg.print_mark_first_do),
        default_sequence:
          Array.isArray(cfg.default_sequence) && cfg.default_sequence.length > 0
            ? cfg.default_sequence
            : ["DO", "INV", "PO"],
        buyer_rules: Array.isArray(cfg.buyer_rules) ? cfg.buyer_rules : [],
      });
    }
  }, [settingQuery.data]);

  const savePrintCfgMutation = useMutation({
    mutationFn: (cfg: B2BPrintConfig) => updateB2bPrintSettings(cfg),
    onSuccess: (res) => {
      queryClient.setQueryData(["orders-setting"], res);
      setEditingRuleId(null);
      notifications.show({
        color: "teal",
        title: "Print Settings Saved",
        message: res.setting.b2b_print_config?.enabled
          ? "B2B Documentation print sequence is enabled."
          : "B2B Documentation print sequence is disabled.",
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Save Failed", message: err.message });
    },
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
              justify="space-between"
              align="flex-start"
              wrap="nowrap"
              style={{ cursor: "pointer", userSelect: "none" }}
              onClick={() => setOpenWarehouseLockCard((prev) => !prev)}
            >
              <Group gap="xs" align="flex-start" wrap="nowrap">
                <Box mt={2}>
                  {openWarehouseLockCard ? <IconChevronDown size={16} /> : <IconChevronRight size={16} />}
                </Box>
                <Box>
                  <Text size="sm" fw={700}>
                    Warehouse Period Lock
                  </Text>
                  <Text size="xs" c="dimmed">
                    Lock past Manage Stock transactions from being edited or deleted (default: older than 3 months).
                  </Text>
                </Box>
              </Group>
              {!isManagerOrAbove && (
                <Text size="xs" c="dimmed" fw={600} style={{ whiteSpace: "nowrap" }}>
                  Manager+ Only
                </Text>
              )}
            </Group>

            <Collapse expanded={openWarehouseLockCard}>
              <Stack gap="sm" pt="xs">
                <Switch
                  label={whLockEnabled ? "Period Lock Active (Locked)" : "Period Open (All Dates Editable)"}
                  checked={whLockEnabled}
                  disabled={!isManagerOrAbove}
                  onChange={(e) => setWhLockEnabled(e.currentTarget.checked)}
                />
                {whLockEnabled && (
                  <Radio.Group
                    value={whLockMode}
                    onChange={(v) => setWhLockMode(v === "custom_date" ? "custom_date" : "3_months")}
                  >
                    <Stack gap="xs">
                      <Radio
                        value="3_months"
                        disabled={!isManagerOrAbove}
                        label="Default: Lock data older than 3 months"
                      />
                      <Radio
                        value="custom_date"
                        disabled={!isManagerOrAbove}
                        label="Lock data before specific date"
                      />
                    </Stack>
                  </Radio.Group>
                )}
                {whLockEnabled && whLockMode === "custom_date" && (
                  <TextInput
                    label="Lock Before Date"
                    type="date"
                    size="xs"
                    w={180}
                    disabled={!isManagerOrAbove}
                    value={whLockDate}
                    onChange={(e) => setWhLockDate(e.currentTarget.value)}
                  />
                )}
                <Group justify="space-between" align="center">
                  <Text size="xs" c="dimmed">
                    Last Updated By: <strong>{warehouseLockQuery.data?.settings?.updated_by || "System"}</strong>
                  </Text>
                  {isManagerOrAbove && (
                    <Button
                      size="xs"
                      loading={saveWarehouseLockMutation.isPending}
                      onClick={() => saveWarehouseLockMutation.mutate()}
                    >
                      Save Lock Setting
                    </Button>
                  )}
                </Group>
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

        <Card withBorder radius="md" p="md" style={{ alignSelf: "start" }}>
          <Stack gap="sm">
            <Group
              justify="space-between"
              align="flex-start"
              wrap="nowrap"
              style={{ cursor: "pointer" }}
              onClick={() => setOpenCompanyCard((v) => !v)}
            >
              <Group gap="xs" align="flex-start" wrap="nowrap">
                <Box pt={2} c="dimmed">
                  {openCompanyCard ? (
                    <IconChevronDown size={16} stroke={1.6} />
                  ) : (
                    <IconChevronRight size={16} stroke={1.6} />
                  )}
                </Box>
                <Box>
                  <Text size="sm" fw={600}>
                    Company Details
                  </Text>
                  <Text size="xs" c="dimmed">
                    Address, email, and phone used on all official document headers (Administrator only).
                  </Text>
                </Box>
              </Group>
              <Text size="xs" c="dimmed">
                {companyDetailsQuery.data?.updated_at
                  ? formatDateTimeDMY(companyDetailsQuery.data.updated_at)
                  : "HSG Global"}
              </Text>
            </Group>

            <Collapse expanded={openCompanyCard}>
              <Stack gap="sm" pt="xs">
                <Divider />
                <TextInput
                  label="Company Name (Locked)"
                  size="xs"
                  value={companyDetailsQuery.data?.company_name || "HSG GLOBAL PTE LTD"}
                  disabled
                />
                <TextInput
                  label="Co. Reg No. (Locked)"
                  size="xs"
                  value={companyDetailsQuery.data?.reg_no || "201627632D"}
                  disabled
                />
                <TextInput
                  label="Address"
                  size="xs"
                  value={companyAddress}
                  onChange={(e) => setCompanyAddress(e.currentTarget.value)}
                  disabled={!isAdministrator}
                />
                <TextInput
                  label="Email"
                  size="xs"
                  value={companyEmail}
                  onChange={(e) => setCompanyEmail(e.currentTarget.value)}
                  disabled={!isAdministrator}
                />
                <TextInput
                  label="Phone Number"
                  size="xs"
                  value={companyPhone}
                  onChange={(e) => setCompanyPhone(e.currentTarget.value)}
                  disabled={!isAdministrator}
                />
                {!isAdministrator && (
                  <Text size="xs" c="dimmed">
                    Only Administrator can edit Company Details.
                  </Text>
                )}
                {isAdministrator && (
                  <Group justify="flex-end">
                    <Button
                      size="xs"
                      loading={saveCompanyDetailsMutation.isPending}
                      onClick={() => saveCompanyDetailsMutation.mutate()}
                    >
                      Save Company Details
                    </Button>
                  </Group>
                )}
              </Stack>
            </Collapse>
          </Stack>
        </Card>

        <Card withBorder p="md">
          <Stack gap="sm">
            <Group
              justify="space-between"
              align="flex-start"
              wrap="nowrap"
              style={{ cursor: "pointer", userSelect: "none" }}
              onClick={() => setOpenPrintDocCard((prev) => !prev)}
            >
              <Group gap="xs" align="flex-start" wrap="nowrap">
                <Box mt={2}>
                  {openPrintDocCard ? <IconChevronDown size={16} /> : <IconChevronRight size={16} />}
                </Box>
                <Box>
                  <Text size="sm" fw={700}>
                    B2B Documentation (Print Sequence)
                  </Text>
                  <Text size="xs" c="dimmed">
                    Configure per-buyer or default document sequence (DO, INV, Original PO) for MF Print Document.
                  </Text>
                </Box>
              </Group>
              <Text size="xs" fw={600} c={printCfg.enabled ? "teal" : "dimmed"} style={{ whiteSpace: "nowrap" }}>
                {printCfg.enabled ? "ON" : "OFF"}
              </Text>
            </Group>

            <Collapse expanded={openPrintDocCard}>
              <Stack gap="sm" pt="xs">
                <Group justify="space-between" align="center">
                  <Switch
                    label="Enable B2B Documentation Print Sequence"
                    checked={printCfg.enabled}
                    disabled={!isManagerOrAbove}
                    onChange={(e) => {
                      const next = e.currentTarget.checked;
                      setPrintCfg((p) => ({ ...p, enabled: next }));
                    }}
                  />
                </Group>

                <Checkbox
                  label="Print Mark (A, B, C...) on first DO"
                  checked={printCfg.print_mark_first_do}
                  disabled={!isManagerOrAbove}
                  onChange={(e) => {
                    const next = e.currentTarget.checked;
                    setPrintCfg((p) => ({ ...p, print_mark_first_do: next }));
                  }}
                />

                <Divider my={2} />

                {(() => {
                  const buyerOptions = (buyersQuery.data?.buyers || []).map((b) => ({
                    value: b.id,
                    label: b.buyer_name,
                  }));
                  const buyerNameMap = new Map(buyerOptions.map((o) => [o.value, o.label]));

                  const renderSequenceEditor = (
                    seq: PrintDocSlot[],
                    onChange: (next: PrintDocSlot[]) => void
                  ) => (
                    <Stack gap={6}>
                      <Group gap={6} wrap="wrap">
                        {seq.map((slot, idx) => (
                          <Group
                            key={`${slot}-${idx}`}
                            gap={4}
                            px={6}
                            py={2}
                            style={{
                              border: "1px solid var(--mantine-color-default-border)",
                              borderRadius: "var(--mantine-radius-sm)",
                            }}
                          >
                            <Text size="xs" fw={700}>
                              {idx + 1}. {slot}
                            </Text>
                            {idx > 0 && (
                              <Button
                                size="compact-xs"
                                variant="subtle"
                                onClick={() => {
                                  const copy = [...seq];
                                  [copy[idx - 1], copy[idx]] = [copy[idx], copy[idx - 1]];
                                  onChange(copy);
                                }}
                              >
                                &lt;
                              </Button>
                            )}
                            {idx < seq.length - 1 && (
                              <Button
                                size="compact-xs"
                                variant="subtle"
                                onClick={() => {
                                  const copy = [...seq];
                                  [copy[idx + 1], copy[idx]] = [copy[idx], copy[idx + 1]];
                                  onChange(copy);
                                }}
                              >
                                &gt;
                              </Button>
                            )}
                            {seq.length > 1 && (
                              <Button
                                size="compact-xs"
                                variant="subtle"
                                color="red"
                                onClick={() => onChange(seq.filter((_, i) => i !== idx))}
                              >
                                x
                              </Button>
                            )}
                          </Group>
                        ))}
                      </Group>
                      <Group gap="xs">
                        {(["DO", "INV", "PO"] as PrintDocSlot[]).map((slot) => (
                          <Button
                            key={slot}
                            size="compact-xs"
                            variant="default"
                            disabled={!isManagerOrAbove}
                            onClick={() => onChange([...seq, slot])}
                          >
                            + {slot}
                          </Button>
                        ))}
                      </Group>
                    </Stack>
                  );

                  return (
                    <Stack gap="xs">
                      {/* Default Rule (editable, cannot delete) */}
                      <Box
                        p="xs"
                        style={{
                          border: "1px solid var(--mantine-color-default-border)",
                          borderRadius: "var(--mantine-radius-sm)",
                        }}
                      >
                        <Group justify="space-between" align="center" mb={editingRuleId === "__default__" ? 6 : 0}>
                          <Box>
                            <Text size="xs" fw={700}>
                              Default
                            </Text>
                            <Text size="xs" c="dimmed">
                              {printCfg.default_sequence.join(" > ")}
                            </Text>
                          </Box>
                          {isManagerOrAbove && (
                            <Button
                              size="xs"
                              variant="default"
                              onClick={() =>
                                setEditingRuleId((cur) => (cur === "__default__" ? null : "__default__"))
                              }
                            >
                              {editingRuleId === "__default__" ? "Done" : "Edit"}
                            </Button>
                          )}
                        </Group>
                        {editingRuleId === "__default__" &&
                          renderSequenceEditor(printCfg.default_sequence, (next) =>
                            setPrintCfg((p) => ({ ...p, default_sequence: next }))
                          )}
                      </Box>

                      {/* Buyer Rules (editable & deletable) */}
                      {printCfg.buyer_rules.map((rule) => {
                        const isEditing = editingRuleId === rule.id;
                        const labelNames = rule.buyer_ids
                          .map((id) => buyerNameMap.get(id) || id)
                          .join(", ");
                        return (
                          <Box
                            key={rule.id}
                            p="xs"
                            style={{
                              border: "1px solid var(--mantine-color-default-border)",
                              borderRadius: "var(--mantine-radius-sm)",
                            }}
                          >
                            <Group justify="space-between" align="center" mb={isEditing ? 6 : 0} wrap="nowrap">
                              <Box style={{ minWidth: 0 }}>
                                <Text size="xs" fw={700} truncate>
                                  {labelNames || "No Buyer Selected"}
                                </Text>
                                <Text size="xs" c="dimmed">
                                  {rule.sequence.join(" > ")}
                                </Text>
                              </Box>
                              {isManagerOrAbove && (
                                <Group gap={6} wrap="nowrap">
                                  <Button
                                    size="xs"
                                    variant="default"
                                    onClick={() => setEditingRuleId(isEditing ? null : rule.id)}
                                  >
                                    {isEditing ? "Done" : "Edit"}
                                  </Button>
                                  <Button
                                    size="xs"
                                    variant="default"
                                    color="red"
                                    onClick={() =>
                                      setPrintCfg((p) => ({
                                        ...p,
                                        buyer_rules: p.buyer_rules.filter((r) => r.id !== rule.id),
                                      }))
                                    }
                                  >
                                    Delete
                                  </Button>
                                </Group>
                              )}
                            </Group>
                            {isEditing && (
                              <Stack gap="xs" mt="xs">
                                <MultiSelect
                                  label="Buyers"
                                  placeholder="Tag one or more buyers"
                                  searchable
                                  data={buyerOptions}
                                  value={rule.buyer_ids}
                                  onChange={(vals) =>
                                    setPrintCfg((p) => ({
                                      ...p,
                                      buyer_rules: p.buyer_rules.map((r) =>
                                        r.id === rule.id ? { ...r, buyer_ids: vals } : r
                                      ),
                                    }))
                                  }
                                />
                                {renderSequenceEditor(rule.sequence, (next) =>
                                  setPrintCfg((p) => ({
                                    ...p,
                                    buyer_rules: p.buyer_rules.map((r) =>
                                      r.id === rule.id ? { ...r, sequence: next } : r
                                    ),
                                  }))
                                )}
                              </Stack>
                            )}
                          </Box>
                        );
                      })}

                      {isManagerOrAbove && (
                        <Group justify="space-between" mt="xs">
                          <Button
                            size="xs"
                            variant="default"
                            onClick={() => {
                              const newId = `rule-${Date.now()}`;
                              const newRule: B2BPrintRule = {
                                id: newId,
                                buyer_ids: [],
                                sequence: ["DO", "INV", "PO"],
                              };
                              setPrintCfg((p) => ({
                                ...p,
                                buyer_rules: [...p.buyer_rules, newRule],
                              }));
                              setEditingRuleId(newId);
                            }}
                          >
                            + Add Buyer Rule
                          </Button>
                          <Button
                            size="xs"
                            loading={savePrintCfgMutation.isPending}
                            onClick={() => savePrintCfgMutation.mutate(printCfg)}
                          >
                            Save Print Settings
                          </Button>
                        </Group>
                      )}
                    </Stack>
                  );
                })()}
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
