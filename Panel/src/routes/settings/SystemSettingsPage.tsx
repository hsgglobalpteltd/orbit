import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { CompanyStampsCard } from "./CompanyStampsCard";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Card, Checkbox, Collapse, MultiSelect, NumberInput, PasswordInput, Radio, Select, SimpleGrid, Switch, TextInput } from "@mantine/core";
import { IconChevronDown, IconChevronRight, IconPencil } from "@tabler/icons-react";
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
  fetchPanelSyncSettings,
  fetchTiktokSettings,
  fetchUnderConstruction,
  updateAppVersions,
  updateB2bPortalSettings,
  updateB2bPrintSettings,
  updateCompanyDetails,
  updateOrdersSetting,
  updatePanelSyncSettings,
  updateTiktokSettings,
  updateTiktokShopBuyer,
  updateUnderConstruction,
  verifyOwnPassword,
  type B2BFlowMode,
  type B2BPrintConfig,
  type B2BPrintRule,
  type PrintDocSlot,
} from "@/lib/api";
import { TerminalRegistrySection } from "./TerminalRegistrySection";
import { invalidateSharedCompanyDetailsCache } from "../../../../shared/lib/companyDetails";
import { writeLocalCache } from "../../../../shared/lib/local-cache";
import { getStoredUser } from "@/lib/session";
import {
  approveLockSettingsChange,
  approveStockCutoffChange,
  fetchStockCutoffSettings,
  fetchWarehouseLockSettings,
  requestLockSettingsChange,
  requestStockCutoffChange,
} from "@/lib/warehouseApi";
import { PublicApiKeysCard } from "./PublicApiKeysCard";
import { B2cRetailSettingsCard } from "./B2cRetailSettingsCard";
import {
  buildUnderConstructionGroups,
  type UnderConstructionSection,
} from "../../../../shared/lib/underConstruction";
import { NAV_SECTIONS } from "@/config/navigation";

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

export function SystemSettingsPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const currentUser = getStoredUser();
  const roleLower = String(currentUser?.role || "").trim().toLowerCase();
  const isAdministrator =
    roleLower === "administrator" || roleLower === "director" || roleLower === "admin";
  const isManagerOrAbove = isAdministrator || roleLower === "manager";

  const [systemUnlocked, setSystemUnlocked] = useState(false);
  const [gatePassword, setGatePassword] = useState("");
  const [gateLoading, setGateLoading] = useState(false);
  const [gateError, setGateError] = useState("");

  useEffect(() => {
    if (!isManagerOrAbove) {
      void navigate({ to: "/setting/account" });
    }
  }, [isManagerOrAbove, navigate]);

  const handleVerifySystemGate = async () => {
    if (!gatePassword) {
      setGateError("Please enter your password.");
      return;
    }
    setGateLoading(true);
    setGateError("");
    try {
      await verifyOwnPassword(gatePassword);
      setSystemUnlocked(true);
      setGatePassword("");
    } catch (err) {
      setGateError(err instanceof Error ? err.message : "Incorrect password.");
    } finally {
      setGateLoading(false);
    }
  };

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
  const [openSyncCard, setOpenSyncCard] = useState(false);
  const [syncEveryMinutes, setSyncEveryMinutes] = useState<number>(5);
  const [idleSleepMinutes, setIdleSleepMinutes] = useState<number>(10);
  const [openUnderConstructionCard, setOpenUnderConstructionCard] = useState(false);
  const [ucKeys, setUcKeys] = useState<string[]>([]);
  const [editingShopBuyer, setEditingShopBuyer] = useState<{
    id: string;
    name: string;
    buyer_id: string;
  } | null>(null);
  const [openVersionsCard, setOpenVersionsCard] = useState(false);
  const [openCompanyCard, setOpenCompanyCard] = useState(false);
  const [openStockMgmtCard, setOpenStockMgmtCard] = useState(false);
  const [cutoffInputDate, setCutoffInputDate] = useState("");
  const [stockAuthModal, setStockAuthModal] = useState<{
    kind:
      | "lock_request"
      | "lock_approve"
      | "lock_reject"
      | "cutoff_request"
      | "cutoff_approve"
      | "cutoff_reject";
    title: string;
    message: string;
    lockPayload?: {
      lock_enabled: boolean;
      lock_mode: "3_months" | "custom_date";
      lock_before_date: string;
    };
    cutoffDate?: string;
  } | null>(null);
  const [stockAuthPassword, setStockAuthPassword] = useState("");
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

  const stockCutoffQuery = useQuery({
    queryKey: ["stock-cutoff-settings"],
    queryFn: fetchStockCutoffSettings,
  });

  const requestCutoffMutation = useMutation({
    mutationFn: ({ date, password }: { date: string; password: string }) =>
      requestStockCutoffChange(date, password),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["stock-cutoff-settings"] });
      setStockAuthModal(null);
      setStockAuthPassword("");
      setCutoffInputDate(res.stock_cutoff_date || "");
      notifications.show({
        color: "green",
        title: res.mode === "applied" ? "Stock Cut-Off Date Set" : "Approval Requested",
        message:
          res.mode === "applied"
            ? `Stock Cut-Off Date is now ${res.stock_cutoff_date}.`
            : "Pending approval from a second Admin/Manager.",
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Request Failed", message: err.message });
    },
  });

  const approveCutoffMutation = useMutation({
    mutationFn: ({ decision, password }: { decision: "approve" | "reject"; password: string }) =>
      approveStockCutoffChange(decision, password),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["stock-cutoff-settings"] });
      setStockAuthModal(null);
      setStockAuthPassword("");
      notifications.show({
        color: res.decision === "approve" ? "green" : "orange",
        title: res.decision === "approve" ? "Cut-Off Date Approved" : "Change Rejected",
        message:
          res.decision === "approve"
            ? `Stock Cut-Off Date updated to ${res.stock_cutoff_date}.`
            : "Pending cut-off date change was rejected.",
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Action Failed", message: err.message });
    },
  });

  useEffect(() => {
    const s = warehouseLockQuery.data?.settings;
    if (s) {
      setWhLockEnabled(Boolean(s.lock_enabled));
      setWhLockMode(s.lock_mode === "custom_date" ? "custom_date" : "3_months");
      setWhLockDate(s.lock_before_date || "");
    }
  }, [warehouseLockQuery.data]);

  useEffect(() => {
    if (stockCutoffQuery.data?.stock_cutoff_date !== undefined) {
      setCutoffInputDate(stockCutoffQuery.data.stock_cutoff_date || "");
    }
  }, [stockCutoffQuery.data?.stock_cutoff_date]);

  const requestLockMutation = useMutation({
    mutationFn: ({
      payload,
      password,
    }: {
      payload: { lock_enabled: boolean; lock_mode: "3_months" | "custom_date"; lock_before_date: string };
      password: string;
    }) =>
      requestLockSettingsChange({
        ...payload,
        current_password: password,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["warehouse-lock-settings"] });
      setStockAuthModal(null);
      setStockAuthPassword("");
      notifications.show({
        title: "Period Lock Change Requested",
        message: "Pending approval from a second Admin/Manager.",
        color: "green",
      });
    },
    onError: (err: Error) => {
      notifications.show({ title: "Error", message: err.message, color: "red" });
    },
  });

  const approveLockMutation = useMutation({
    mutationFn: ({ decision, password }: { decision: "approve" | "reject"; password: string }) =>
      approveLockSettingsChange(decision, password),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["warehouse-lock-settings"] });
      queryClient.invalidateQueries({ queryKey: ["warehouse-transactions"] });
      setStockAuthModal(null);
      setStockAuthPassword("");
      notifications.show({
        title: res.decision === "approve" ? "Period Lock Approved" : "Period Lock Rejected",
        message:
          res.decision === "approve"
            ? "Warehouse period lock updated."
            : "Pending period lock change was rejected.",
        color: res.decision === "approve" ? "green" : "orange",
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

  const panelSyncQuery = useQuery({
    queryKey: ["panel-sync-settings"],
    queryFn: fetchPanelSyncSettings,
  });

  useEffect(() => {
    const s = panelSyncQuery.data;
    if (!s) return;
    setSyncEveryMinutes(Math.max(1, Number(s.sync_interval_minutes) || 5));
    setIdleSleepMinutes(Math.max(1, Number(s.idle_sleep_minutes) || 10));
  }, [panelSyncQuery.data]);

  const saveSyncSettingsMutation = useMutation({
    mutationFn: () =>
      updatePanelSyncSettings({
        sync_interval_minutes: syncEveryMinutes,
        idle_sleep_minutes: idleSleepMinutes,
      }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["panel-sync-settings"] });
      window.dispatchEvent(
        new CustomEvent("orbit-sync-settings-updated", { detail: res })
      );
      notifications.show({
        color: "teal",
        title: "Sync Settings Saved",
        message: `Sync every ${res.sync_interval_minutes}m · Screen sleep after ${res.idle_sleep_minutes}m.`,
      });
    },
    onError: (err: Error) => {
      notifications.show({
        color: "red",
        title: "Failed to Save Sync Settings",
        message: err.message,
      });
    },
  });

  const statusGroups = buildUnderConstructionGroups(NAV_SECTIONS);

  const underConstructionQuery = useQuery({
    queryKey: ["under-construction"],
    queryFn: fetchUnderConstruction,
    enabled: isAdministrator,
  });

  useEffect(() => {
    if (Array.isArray(underConstructionQuery.data?.live_keys)) {
      setUcKeys(underConstructionQuery.data.live_keys);
    }
  }, [underConstructionQuery.data]);

  const saveUnderConstructionMutation = useMutation({
    mutationFn: () => updateUnderConstruction(ucKeys),
    onSuccess: (res) => {
      setUcKeys(res.live_keys);
      queryClient.invalidateQueries({ queryKey: ["under-construction"] });
      notifications.show({
        color: "teal",
        title: "Page Status Saved",
        message: `${res.live_keys.length} app/page item(s) are set to Live. Any new page or app defaults to Under Construction.`,
      });
    },
    onError: (err: Error) => {
      notifications.show({
        color: "red",
        title: "Failed to Save",
        message: err.message,
      });
    },
  });

  const toggleLiveKey = (key: string, isLive: boolean, parentSectionKey?: string) => {
    setUcKeys((prev) => {
      const next = new Set(prev);
      if (isLive) {
        next.add(key);
        if (parentSectionKey) next.add(parentSectionKey);
      } else {
        next.delete(key);
      }
      return Array.from(next);
    });
  };

  const toggleLiveSection = (section: UnderConstructionSection, isLive: boolean) => {
    setUcKeys((prev) => {
      const next = new Set(prev);
      const targets = [
        ...(section.enforceSectionKey ? [section.sectionKey] : []),
        ...section.pages.map((p) => p.key),
      ];
      for (const k of targets) {
        if (isLive) next.add(k);
        else next.delete(k);
      }
      return Array.from(next);
    });
  };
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
        message: "Trade notification emails updated.",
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
          ? "Trade Documentation print sequence is enabled."
          : "Trade Documentation print sequence is disabled.",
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
            ? "Trade workflow changed to Final Data to Finance."
            : "Trade workflow changed to Finance First.",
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

  if (!isManagerOrAbove) {
    return null;
  }

  if (!systemUnlocked) {
    return (
      <Modal
        opened
        onClose={() => void navigate({ to: "/setting/account" })}
        title="System Access Verification"
        size="sm"
        centered
      >
        <Stack gap="sm">
          <Text size="xs" c="dimmed">
            Re-enter your account password to access System settings.
          </Text>
          <PasswordInput
            label="Password"
            placeholder="Enter your password"
            size="xs"
            autoFocus
            value={gatePassword}
            error={gateError || undefined}
            onChange={(e) => {
              setGatePassword(e.currentTarget.value);
              if (gateError) setGateError("");
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") void handleVerifySystemGate();
            }}
          />
          <Group justify="flex-end" mt="xs">
            <Button
              variant="default"
              size="xs"
              onClick={() => void navigate({ to: "/setting/account" })}
            >
              Cancel
            </Button>
            <Button
              size="xs"
              loading={gateLoading}
              onClick={() => void handleVerifySystemGate()}
            >
              Verify &amp; Enter
            </Button>
          </Group>
        </Stack>
      </Modal>
    );
  }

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
            System
          </Text>
          <Text size="xs" c="dimmed">
            Configure system workflow preferences, TikTok terminals, and platform rules.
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
                    Trade Orders Workflow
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
              onClick={() => setOpenStockMgmtCard((prev) => !prev)}
            >
              <Group gap="xs" align="flex-start" wrap="nowrap">
                <Box mt={2}>
                  {openStockMgmtCard ? <IconChevronDown size={16} /> : <IconChevronRight size={16} />}
                </Box>
                <Box>
                  <Text size="sm" fw={700}>
                    Stock Management
                  </Text>
                  <Text size="xs" c="dimmed">
                    Manage stock period lock and stock cut-off date.
                  </Text>
                </Box>
              </Group>
              {!isManagerOrAbove && (
                <Text size="xs" c="dimmed" fw={600} style={{ whiteSpace: "nowrap" }}>
                  Manager+ Only
                </Text>
              )}
            </Group>

            <Collapse expanded={openStockMgmtCard}>
              <Stack gap="md" pt="xs">
                {/* 1. Period Lock */}
                <Stack gap="xs">
                  <Group justify="space-between" align="center" wrap="nowrap">
                    <Text size="xs" fw={700}>
                      Period Lock
                    </Text>
                    <Text size="xs" c="dimmed">
                      Updated by {warehouseLockQuery.data?.settings?.updated_by || "System"}
                    </Text>
                  </Group>

                  <Group align="flex-end" gap="sm" wrap="wrap">
                    <Switch
                      label={whLockEnabled ? "Period Lock Active" : "Period Open"}
                      checked={whLockEnabled}
                      disabled={!isManagerOrAbove || Boolean(warehouseLockQuery.data?.settings?.lock_pending)}
                      onChange={(e) => {
                        const nextEnabled = e.currentTarget.checked;
                        setWhLockEnabled(nextEnabled);
                        setStockAuthPassword("");
                        setStockAuthModal({
                          kind: "lock_request",
                          title: "Confirm Period Lock Change",
                          message: `Changing Period Lock to ${nextEnabled ? "Active" : "Open"}. Enter your current password to submit for approval.`,
                          lockPayload: {
                            lock_enabled: nextEnabled,
                            lock_mode: whLockMode,
                            lock_before_date: whLockDate,
                          },
                        });
                      }}
                    />

                    {whLockEnabled && (
                      <Select
                        size="xs"
                        w={240}
                        disabled={!isManagerOrAbove || Boolean(warehouseLockQuery.data?.settings?.lock_pending)}
                        data={[
                          { value: "3_months", label: "Lock data older than 3 months" },
                          { value: "custom_date", label: "Lock data before specific date" },
                        ]}
                        value={whLockMode}
                        onChange={(v) => {
                          const nextMode = v === "custom_date" ? "custom_date" : "3_months";
                          setWhLockMode(nextMode);
                          if (nextMode === "3_months") {
                            setStockAuthPassword("");
                            setStockAuthModal({
                              kind: "lock_request",
                              title: "Confirm Period Lock Change",
                              message: "Switching Period Lock to older than 3 months. Enter your current password to submit for approval.",
                              lockPayload: {
                                lock_enabled: whLockEnabled,
                                lock_mode: nextMode,
                                lock_before_date: whLockDate,
                              },
                            });
                          }
                        }}
                      />
                    )}

                    {whLockEnabled && whLockMode === "custom_date" && (
                      <TextInput
                        type="date"
                        size="xs"
                        w={175}
                        leftSection={<IconPencil size={13} />}
                        disabled={!isManagerOrAbove || Boolean(warehouseLockQuery.data?.settings?.lock_pending)}
                        value={whLockDate}
                        onChange={(e) => {
                          const nextDate = e.currentTarget.value;
                          setWhLockDate(nextDate);
                          if (/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) {
                            setStockAuthPassword("");
                            setStockAuthModal({
                              kind: "lock_request",
                              title: "Confirm Period Lock Date",
                              message: `Locking data before ${nextDate.split("-").reverse().join("/")}. Enter your current password to submit for approval.`,
                              lockPayload: {
                                lock_enabled: whLockEnabled,
                                lock_mode: "custom_date",
                                lock_before_date: nextDate,
                              },
                            });
                          }
                        }}
                      />
                    )}
                  </Group>

                  {warehouseLockQuery.data?.settings?.lock_pending && (
                    <Box
                      p="sm"
                      style={{
                        border: "1px solid var(--mantine-color-default-border)",
                        borderRadius: "var(--mantine-radius-default)",
                      }}
                    >
                      <Stack gap="xs">
                        <Text size="xs" fw={600}>
                          Pending Period Lock Change:{" "}
                          {warehouseLockQuery.data.settings.lock_pending.lock_enabled
                            ? warehouseLockQuery.data.settings.lock_pending.lock_mode === "custom_date"
                              ? `Lock before ${warehouseLockQuery.data.settings.lock_pending.lock_before_date}`
                              : "Lock older than 3 months"
                            : "Period Open"}
                        </Text>
                        <Text size="xs" c="dimmed">
                          Requested by{" "}
                          <strong>{warehouseLockQuery.data.settings.lock_pending.requested_by}</strong> on{" "}
                          {formatDateTimeDMY(warehouseLockQuery.data.settings.lock_pending.requested_at)}
                        </Text>
                        {String(currentUser?.id || "") ===
                          String(warehouseLockQuery.data.settings.lock_pending.requested_by_id || "") ||
                        String(currentUser?.name || "").trim().toLowerCase() ===
                          String(warehouseLockQuery.data.settings.lock_pending.requested_by || "")
                            .trim()
                            .toLowerCase() ? (
                          <Text size="xs" c="dimmed">
                            Waiting for a different Admin or Manager to approve with their password.
                          </Text>
                        ) : (
                          isManagerOrAbove && (
                            <Group gap="xs" wrap="wrap">
                              <Button
                                size="xs"
                                onClick={() => {
                                  setStockAuthPassword("");
                                  setStockAuthModal({
                                    kind: "lock_approve",
                                    title: "Approve Period Lock Change",
                                    message: "Enter your current password to approve this period lock change.",
                                  });
                                }}
                              >
                                Approve Change
                              </Button>
                              <Button
                                size="xs"
                                variant="default"
                                onClick={() => {
                                  setStockAuthPassword("");
                                  setStockAuthModal({
                                    kind: "lock_reject",
                                    title: "Reject Period Lock Change",
                                    message: "Enter your current password to reject this period lock change.",
                                  });
                                }}
                              >
                                Reject
                              </Button>
                            </Group>
                          )
                        )}
                      </Stack>
                    </Box>
                  )}
                </Stack>

                <Divider />

                {/* 2. Stock Cut-Off Date */}
                <Stack gap="xs">
                  <Text size="xs" fw={700}>
                    Stock Cut-Off Date
                  </Text>
                  <Text size="xs" c="dimmed">
                    Orders &amp; documents dated before this date will not deduct or add stock.
                  </Text>

                  {stockCutoffQuery.data?.stock_cutoff_pending ? (
                    <Box
                      p="sm"
                      style={{
                        border: "1px solid var(--mantine-color-default-border)",
                        borderRadius: "var(--mantine-radius-default)",
                      }}
                    >
                      <Stack gap="xs">
                        <Text size="xs" fw={600}>
                          Pending Change Request:{" "}
                          {stockCutoffQuery.data.stock_cutoff_pending.requested_date
                            .split("-")
                            .reverse()
                            .join("/")}
                        </Text>
                        <Text size="xs" c="dimmed">
                          Requested by{" "}
                          <strong>{stockCutoffQuery.data.stock_cutoff_pending.requested_by}</strong> on{" "}
                          {formatDateTimeDMY(stockCutoffQuery.data.stock_cutoff_pending.requested_at)}
                        </Text>
                        {String(currentUser?.id || "") ===
                          String(stockCutoffQuery.data.stock_cutoff_pending.requested_by_id || "") ||
                        String(currentUser?.name || "").trim().toLowerCase() ===
                          String(stockCutoffQuery.data.stock_cutoff_pending.requested_by || "")
                            .trim()
                            .toLowerCase() ? (
                          <Text size="xs" c="dimmed">
                            Waiting for a different Admin or Manager to approve with their password.
                          </Text>
                        ) : (
                          isManagerOrAbove && (
                            <Group gap="xs" wrap="wrap">
                              <Button
                                size="xs"
                                onClick={() => {
                                  setStockAuthPassword("");
                                  setStockAuthModal({
                                    kind: "cutoff_approve",
                                    title: "Approve Stock Cut-Off Date",
                                    message: `Enter your current password to approve Stock Cut-Off Date (${stockCutoffQuery.data?.stock_cutoff_pending?.requested_date.split("-").reverse().join("/")}).`,
                                  });
                                }}
                              >
                                Approve Change
                              </Button>
                              <Button
                                size="xs"
                                variant="default"
                                onClick={() => {
                                  setStockAuthPassword("");
                                  setStockAuthModal({
                                    kind: "cutoff_reject",
                                    title: "Reject Stock Cut-Off Date",
                                    message: "Enter your current password to reject this cut-off date change.",
                                  });
                                }}
                              >
                                Reject
                              </Button>
                            </Group>
                          )
                        )}
                      </Stack>
                    </Box>
                  ) : (
                    <TextInput
                      type="date"
                      size="xs"
                      w={190}
                      leftSection={<IconPencil size={13} />}
                      disabled={!isManagerOrAbove}
                      value={cutoffInputDate}
                      onChange={(e) => {
                        const nextDate = e.currentTarget.value;
                        setCutoffInputDate(nextDate);
                        if (
                          /^\d{4}-\d{2}-\d{2}$/.test(nextDate) &&
                          nextDate !== (stockCutoffQuery.data?.stock_cutoff_date || "")
                        ) {
                          setStockAuthPassword("");
                          setStockAuthModal({
                            kind: "cutoff_request",
                            title: stockCutoffQuery.data?.stock_cutoff_date
                              ? "Request Stock Cut-Off Change"
                              : "Confirm Stock Cut-Off Date",
                            message: `Setting Stock Cut-Off Date to ${nextDate.split("-").reverse().join("/")}. Enter your current password to continue.`,
                            cutoffDate: nextDate,
                          });
                        }
                      }}
                    />
                  )}

                  {Array.isArray(stockCutoffQuery.data?.stock_cutoff_logs) &&
                    stockCutoffQuery.data.stock_cutoff_logs.length > 0 && (
                      <Stack gap={4} pt="xs">
                        <Text size="xs" fw={600} c="dimmed">
                          Recent Cut-Off Logs
                        </Text>
                        {stockCutoffQuery.data.stock_cutoff_logs.slice(0, 6).map((lg, i) => (
                          <Text key={i} size="xs" c="dimmed">
                            {formatDateTimeDMY(lg.at)} · {lg.action} ({lg.date.split("-").reverse().join("/")}) by{" "}
                            {lg.by}
                            {lg.approved_by ? ` · Approved/Action by ${lg.approved_by}` : ""}
                          </Text>
                        ))}
                      </Stack>
                    )}
                </Stack>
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
                  Trade Website Order &amp; Quote Notification Emails
                </Text>
                <Text size="xs" c="dimmed">
                  Quote requests and new Trade orders from the website send email notifications to these addresses (up to 4 recipients).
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
                      <Stack gap={6}>
                        {(tiktokQuery.data?.shops || []).map((shop) => (
                          <Group key={shop.id} justify="space-between" align="center" wrap="nowrap">
                            <Box>
                              <Text size="xs" c="dimmed">
                                • <strong>{shop.name}</strong> (ID: {shop.id})
                              </Text>
                              <Text size="xs" c="dimmed" pl={10}>
                                Buyer: <strong>{shop.buyer_name || "Not Assigned"}</strong>
                              </Text>
                            </Box>
                            {isManagerOrAbove && (
                              <Button
                                size="compact-xs"
                                variant="default"
                                leftSection={<IconPencil size={12} />}
                                onClick={() =>
                                  setEditingShopBuyer({
                                    id: shop.id,
                                    name: shop.name,
                                    buyer_id: shop.buyer_id || "",
                                  })
                                }
                              >
                                Assign Buyer
                              </Button>
                            )}
                          </Group>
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

                    <Divider my="xs" />

                    <TerminalRegistrySection />
                  </>
                )}
              </Stack>
            </Collapse>
          </Stack>
        </Card>

        <B2cRetailSettingsCard buyers={buyersQuery.data?.buyers || []} />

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
              onClick={() => setOpenSyncCard((o) => !o)}
            >
              <Box>
                <Group gap={6} wrap="nowrap">
                  {openSyncCard ? (
                    <IconChevronDown size={15} />
                  ) : (
                    <IconChevronRight size={15} />
                  )}
                  <Text fw={600} size="sm">
                    Sync &amp; Idle Screen
                  </Text>
                </Group>
                <Text size="xs" c="dimmed" mt={2} ml={21}>
                  Configure background data sync interval and idle privacy screen timer.
                </Text>
              </Box>
            </Group>

            <Collapse expanded={openSyncCard}>
              <Stack gap="sm" pt="xs">
                <NumberInput
                  label="Sync Data Every"
                  size="xs"
                  suffix=" m"
                  min={1}
                  max={120}
                  allowDecimal={false}
                  value={syncEveryMinutes}
                  onChange={(val) =>
                    setSyncEveryMinutes(Math.max(1, Math.min(120, Number(val) || 5)))
                  }
                />
                <NumberInput
                  label="Screen Sleep After"
                  size="xs"
                  suffix=" m"
                  min={1}
                  max={240}
                  allowDecimal={false}
                  value={idleSleepMinutes}
                  onChange={(val) =>
                    setIdleSleepMinutes(Math.max(1, Math.min(240, Number(val) || 10)))
                  }
                />
                <Group justify="flex-end">
                  <Button
                    size="xs"
                    loading={saveSyncSettingsMutation.isPending}
                    onClick={() => saveSyncSettingsMutation.mutate()}
                  >
                    Save Sync Settings
                  </Button>
                </Group>
              </Stack>
            </Collapse>
          </Stack>
        </Card>

        {isAdministrator && (
          <Card withBorder radius="md" p="md" style={{ alignSelf: "start" }}>
            <Stack gap="sm">
              <Group
                justify="space-between"
                align="flex-start"
                wrap="nowrap"
                style={{ cursor: "pointer" }}
                onClick={() => setOpenUnderConstructionCard((o) => !o)}
              >
                <Box>
                  <Group gap={6} wrap="nowrap">
                    {openUnderConstructionCard ? (
                      <IconChevronDown size={15} />
                    ) : (
                      <IconChevronRight size={15} />
                    )}
                    <Text fw={600} size="sm">
                      Page &amp; App Status (Under Construction)
                    </Text>
                  </Group>
                  <Text size="xs" c="dimmed" mt={2} ml={21}>
                    Dynamic registry — new pages and apps start Under Construction until enabled here. Only Admin can access off pages.
                  </Text>
                </Box>
              </Group>

              <Collapse expanded={openUnderConstructionCard}>
                <Stack gap="md" pt="xs">
                  {statusGroups.map((group) => {
                    const wholeAppLive = ucKeys.includes(group.appKey);
                    return (
                      <Box
                        key={group.appKey}
                        pb="sm"
                        style={{
                          borderBottom: "1px solid var(--mantine-color-default-border)",
                        }}
                      >
                        <Group justify="space-between" align="center" mb={group.sections.length > 0 && wholeAppLive ? 10 : 0}>
                          <Text size="xs" fw={700}>
                            {group.appName}
                          </Text>
                          <Switch
                            size="xs"
                            label={wholeAppLive ? "Live" : "Under Construction"}
                            checked={wholeAppLive}
                            onChange={(e) =>
                              toggleLiveKey(group.appKey, e.currentTarget.checked)
                            }
                          />
                        </Group>

                        {group.sections.length > 0 && wholeAppLive && (
                          <Stack gap="sm" pl="sm">
                            {group.sections.map((section) => {
                              const sectionLive = section.enforceSectionKey
                                ? ucKeys.includes(section.sectionKey) &&
                                  (section.pages.length === 0 ||
                                    section.pages.some((p) => ucKeys.includes(p.key)))
                                : section.pages.some((p) => ucKeys.includes(p.key));
                              return (
                                <Box key={section.sectionKey}>
                                  <Group justify="space-between" align="center" mb={section.pages.length > 0 ? 6 : 0}>
                                    <Text size="xs" fw={600} c="dimmed">
                                      {section.label}
                                    </Text>
                                    <Switch
                                      size="xs"
                                      checked={sectionLive}
                                      onChange={(e) =>
                                        toggleLiveSection(section, e.currentTarget.checked)
                                      }
                                    />
                                  </Group>
                                  {section.pages.length > 0 && (
                                    <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs" pl="md">
                                      {section.pages.map((page) => {
                                        const pageLive =
                                          (!section.enforceSectionKey || ucKeys.includes(section.sectionKey)) &&
                                          ucKeys.includes(page.key);
                                        return (
                                          <Switch
                                            key={page.key}
                                            size="xs"
                                            label={page.label}
                                            checked={pageLive}
                                            onChange={(e) =>
                                              toggleLiveKey(
                                                page.key,
                                                e.currentTarget.checked,
                                                section.enforceSectionKey ? section.sectionKey : undefined
                                              )
                                            }
                                          />
                                        );
                                      })}
                                    </SimpleGrid>
                                  )}
                                </Box>
                              );
                            })}
                          </Stack>
                        )}
                      </Box>
                    );
                  })}

                  <Group justify="flex-end">
                    <Button
                      size="xs"
                      loading={saveUnderConstructionMutation.isPending}
                      onClick={() => saveUnderConstructionMutation.mutate()}
                    >
                      Save Status
                    </Button>
                  </Group>
                </Stack>
              </Collapse>
            </Stack>
          </Card>
        )}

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
                    Address, email, and phone used on all official document headers.
                  </Text>
                </Box>
              </Group>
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
                    Trade Documentation (Print Sequence)
                  </Text>
                  <Text size="xs" c="dimmed">
                    Configure per-buyer or default document sequence (DO, INV, Original PO) for MF Print Document.
                  </Text>
                </Box>
              </Group>
            </Group>

            <Collapse expanded={openPrintDocCard}>
              <Stack gap="sm" pt="xs">
                <Group justify="space-between" align="center">
                  <Switch
                    label="Enable Trade Documentation Print Sequence"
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
        <PublicApiKeysCard canEdit={isAdministrator} />
        {isAdministrator && <CompanyStampsCard />}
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
      <Modal
        opened={Boolean(stockAuthModal)}
        onClose={() => {
          const s = warehouseLockQuery.data?.settings;
          if (s) {
            setWhLockEnabled(Boolean(s.lock_enabled));
            setWhLockMode(s.lock_mode === "custom_date" ? "custom_date" : "3_months");
            setWhLockDate(s.lock_before_date || "");
          }
          setCutoffInputDate(stockCutoffQuery.data?.stock_cutoff_date || "");
          setStockAuthModal(null);
          setStockAuthPassword("");
        }}
        title={stockAuthModal?.title || "Confirm Stock Management Change"}
        size="sm"
        centered
      >
        <Stack gap="sm">
          <Text size="xs" c="dimmed">
            {stockAuthModal?.message}
          </Text>
          <PasswordInput
            label="Current Password"
            placeholder="Enter current password"
            required
            value={stockAuthPassword}
            onChange={(e) => setStockAuthPassword(e.currentTarget.value)}
          />
          <Group justify="flex-end" mt="xs">
            <Button
              variant="default"
              size="xs"
              onClick={() => {
                const s = warehouseLockQuery.data?.settings;
                if (s) {
                  setWhLockEnabled(Boolean(s.lock_enabled));
                  setWhLockMode(s.lock_mode === "custom_date" ? "custom_date" : "3_months");
                  setWhLockDate(s.lock_before_date || "");
                }
                setCutoffInputDate(stockCutoffQuery.data?.stock_cutoff_date || "");
                setStockAuthModal(null);
                setStockAuthPassword("");
              }}
            >
              Cancel
            </Button>
            <Button
              size="xs"
              loading={
                requestLockMutation.isPending ||
                approveLockMutation.isPending ||
                requestCutoffMutation.isPending ||
                approveCutoffMutation.isPending
              }
              disabled={!stockAuthPassword}
              onClick={() => {
                if (!stockAuthModal) return;
                if (stockAuthModal.kind === "lock_request" && stockAuthModal.lockPayload) {
                  requestLockMutation.mutate({
                    payload: stockAuthModal.lockPayload,
                    password: stockAuthPassword,
                  });
                } else if (stockAuthModal.kind === "lock_approve") {
                  approveLockMutation.mutate({ decision: "approve", password: stockAuthPassword });
                } else if (stockAuthModal.kind === "lock_reject") {
                  approveLockMutation.mutate({ decision: "reject", password: stockAuthPassword });
                } else if (stockAuthModal.kind === "cutoff_request" && stockAuthModal.cutoffDate) {
                  requestCutoffMutation.mutate({
                    date: stockAuthModal.cutoffDate,
                    password: stockAuthPassword,
                  });
                } else if (stockAuthModal.kind === "cutoff_approve") {
                  approveCutoffMutation.mutate({ decision: "approve", password: stockAuthPassword });
                } else if (stockAuthModal.kind === "cutoff_reject") {
                  approveCutoffMutation.mutate({ decision: "reject", password: stockAuthPassword });
                }
              }}
            >
              Confirm
            </Button>
          </Group>
        </Stack>
      </Modal>
      <Modal
        opened={Boolean(editingShopBuyer)}
        onClose={() => setEditingShopBuyer(null)}
        title={`Assign Buyer — ${editingShopBuyer?.name || ""}`}
        size="sm"
        centered
      >
        <Stack gap="sm">
          <Select
            label="Company Buyer"
            placeholder="Select Buyer..."
            searchable
            clearable
            data={(buyersQuery.data?.buyers || []).map((b) => ({
              value: b.id,
              label: b.buyer_name,
            }))}
            value={editingShopBuyer?.buyer_id || null}
            onChange={(val) =>
              setEditingShopBuyer((prev) => (prev ? { ...prev, buyer_id: val || "" } : null))
            }
          />
          <Group justify="flex-end" mt="xs">
            <Button variant="default" size="xs" onClick={() => setEditingShopBuyer(null)}>
              Cancel
            </Button>
            <Button
              size="xs"
              onClick={async () => {
                if (!editingShopBuyer) return;
                const matched = (buyersQuery.data?.buyers || []).find(
                  (b) => b.id === editingShopBuyer.buyer_id
                );
                try {
                  await updateTiktokShopBuyer(editingShopBuyer.id, {
                    buyer_id: editingShopBuyer.buyer_id || "",
                    buyer_name: matched?.buyer_name || "",
                  });
                  queryClient.invalidateQueries({ queryKey: ["tiktok", "settings"] });
                  queryClient.invalidateQueries({ queryKey: ["tiktok", "shops"] });
                  setEditingShopBuyer(null);
                  notifications.show({
                    color: "green",
                    title: "Buyer Assigned",
                    message: matched
                      ? `Linked to ${matched.buyer_name}.`
                      : "Buyer assignment cleared.",
                  });
                } catch (err) {
                  notifications.show({
                    color: "red",
                    title: "Failed",
                    message: err instanceof Error ? err.message : "Could not assign buyer.",
                  });
                }
              }}
            >
              Save
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Paper>
  );
}
