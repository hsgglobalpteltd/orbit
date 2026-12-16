import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  IconApps,
  IconChevronDown,
  IconEdit,
  IconEye,
  IconEyeOff,
  IconMail,
  IconPlus,
  IconRestore,
  IconSearch,
  IconShieldLock,
  IconTrash,
} from "@tabler/icons-react";
import { ActionIcon, PasswordInput } from "@mantine/core";
import {
  Box,
  Button,
  Center,
  Checkbox,
  Divider,
  Group,
  Loader,
  Menu,
  Modal,
  ScrollArea,
  SegmentedControl,
  Select,
  Stack,
  Table,
  Tabs,
  Text,
  TextInput,
  notifications,
  Switch,
} from "@/ui";
import { QuickTapSelector, QUICK_COLORS, ShapeGlyph } from "@/components/QuickTapSelector";
import {
  cancelDeleteAuthAccount,
  createAuthAccount,
  fetchAuthAccounts,
  requestDeleteAuthAccount,
  sendAuthAccountResetEmail,
  updateAuthAccount,
  verifyOwnPassword,
  type AuthAccountRecord,
} from "@/lib/api";
import { PageContainer } from "../../../../shared/components/PageContainer";
import { TablePaginationFooter } from "../../../../shared/components/DataTable";
import {
  clearAuthSession,
  DEPARTMENT_OPTIONS,
  getStoredUser,
  PERMISSION_PAGES,
  type PermissionLevel,
} from "@/lib/session";
import { generateUserProfilePdfBlobUrl } from "../../../../shared/lib/pdfGenerator";
import { ORBIT_APPS_REGISTRY } from "../../../../shared/lib/orbitApps";
import { PdfModule } from "../../../../shared/components/PdfModule";
import { SplitActionButton } from "../../../../shared/components/SplitActionButton";

export function UsersPermissionsPage() {
  const queryClient = useQueryClient();
  const actor = getStoredUser();
  const actorRole = actor?.role === "Director" ? "Administrator" : actor?.role || "Operator";

  const assignableRoles = useMemo(() => {
    if (actorRole === "Administrator") {
      return ["Administrator", "Manager", "Operator", "Staff", "Spectator"];
    }
    if (actorRole === "Manager") {
      return ["Operator", "Staff", "Spectator"];
    }
    if (actorRole === "Operator") {
      return ["Staff"];
    }
    return [];
  }, [actorRole]);

  const accountsQuery = useQuery({
    queryKey: ["auth-accounts"],
    queryFn: fetchAuthAccounts,
  });
  const accounts = accountsQuery.data?.accounts || [];
  const [userTab, setUserTab] = useState<"all" | "active" | "archive" | "pending_deletion">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState<string>("ALL");
  const [workerTypeFilter, setWorkerTypeFilter] = useState<string>("ALL");

  const filteredAccounts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return accounts.filter((acc) => {
      const hasPendingDelete =
        Boolean(acc.delete_execute_at) || (acc.delete_approvals?.length || 0) > 0;
      if (userTab === "active" && (acc.active === false || hasPendingDelete)) return false;
      if (userTab === "archive" && (acc.active !== false || Boolean(acc.delete_execute_at))) return false;
      if (userTab === "pending_deletion" && !hasPendingDelete) return false;
      if (roleFilter !== "ALL" && acc.role !== roleFilter) return false;
      if (workerTypeFilter !== "ALL") {
        if (acc.role !== "Staff" && acc.role !== "Worker") return false;
        const wt = acc.worker_type || "fulltime";
        if (wt !== workerTypeFilter) return false;
      }
      if (q) {
        const matchName = (acc.name || "").toLowerCase().includes(q);
        const matchEmail = (acc.email || "").toLowerCase().includes(q);
        if (!matchName && !matchEmail) return false;
      }
      return true;
    });
  }, [accounts, userTab, roleFilter, workerTypeFilter, searchQuery]);

  const [page, setPage] = useState(1);
  const [pageSizeStr, setPageSizeStr] = useState<string>("15");
  const pageSize = Number(pageSizeStr) || 15;
  const totalPages = Math.max(1, Math.ceil(filteredAccounts.length / pageSize));
  const paginatedAccounts = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredAccounts.slice(start, start + pageSize);
  }, [filteredAccounts, page, pageSize]);

  const [modal, setModal] = useState<{
    open: boolean;
    editing: AuthAccountRecord | null;
  }>({
    open: false,
    editing: null,
  });
  const [pdfPreview, setPdfPreview] = useState<{
    url: string;
    name: string;
    account: AuthAccountRecord;
  } | null>(null);

  const openUserPdf = async (acc: AuthAccountRecord) => {
    try {
      const url = await generateUserProfilePdfBlobUrl(acc);
      setPdfPreview((prev) => {
        if (prev?.url) URL.revokeObjectURL(prev.url);
        return { url, name: acc.name, account: acc };
      });
    } catch (err: any) {
      notifications.show({
        color: "red",
        title: "PDF Failed",
        message: err?.message || "Could not generate Personal Information PDF.",
      });
    }
  };

  const closeUserPdf = () => {
    setPdfPreview((prev) => {
      if (prev?.url) URL.revokeObjectURL(prev.url);
      return null;
    });
  };
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<string>("Operator");
  const [department, setDepartment] = useState<string>("");
  const [quickColor, setQuickColor] = useState("Blue");
  const [quickShape, setQuickShape] = useState("Circle");
  const [pin, setPin] = useState("");
  const [active, setActive] = useState(true);
  const [workerPanelAccess, setWorkerPanelAccess] = useState(false);
  const [workerType, setWorkerType] = useState<"fulltime" | "parttime">("fulltime");
  const [permissions, setPermissions] = useState<Record<string, PermissionLevel>>({});
  const [revealedPinIds, setRevealedPinIds] = useState<Record<string, boolean>>({});
  const [verifyPinTarget, setVerifyPinTarget] = useState<AuthAccountRecord | null>(null);
  const [verifyPasswordInput, setVerifyPasswordInput] = useState("");
  const [verifyingPin, setVerifyingPin] = useState(false);
  const [verifyPinError, setVerifyPinError] = useState("");

  // Separate App Permission & Page Permission modals
  const [appModal, setAppModal] = useState<AuthAccountRecord | null>(null);
  const [appPermsDraft, setAppPermsDraft] = useState<Record<string, PermissionLevel>>({});
  const [pageModal, setPageModal] = useState<AuthAccountRecord | null>(null);
  const [pagePermsDraft, setPagePermsDraft] = useState<Record<string, PermissionLevel>>({});

  // Password gate required before opening Edit / App Permission / Page Permission
  const [pendingAction, setPendingAction] = useState<{
    type: "edit" | "apps" | "pages";
    account: AuthAccountRecord;
  } | null>(null);
  const [gatePassword, setGatePassword] = useState("");
  const [gateVerifying, setGateVerifying] = useState(false);
  const [gateError, setGateError] = useState("");

  const handleVerifyPinReveal = async () => {
    if (!verifyPinTarget || !verifyPasswordInput) return;
    setVerifyingPin(true);
    setVerifyPinError("");
    try {
      const res = await verifyOwnPassword(verifyPasswordInput);
      if (res.verified) {
        setRevealedPinIds((prev) => ({ ...prev, [verifyPinTarget.id]: true }));
        setVerifyPinTarget(null);
        setVerifyPasswordInput("");
      } else {
        setVerifyPinError("Incorrect password.");
      }
    } catch (err: any) {
      setVerifyPinError(err?.message || "Incorrect password.");
    } finally {
      setVerifyingPin(false);
    }
  };

  const [deleteTarget, setDeleteTarget] = useState<AuthAccountRecord | null>(null);

  const canModifyTarget = (target: AuthAccountRecord) => {
    const tr =
      target.role === "Director"
        ? "Administrator"
        : target.role === "Worker"
          ? "Staff"
          : target.role;
    if (actorRole === "Administrator") {
      return true;
    }
    if (actorRole === "Manager") {
      return tr === "Operator" || tr === "Staff" || tr === "Spectator";
    }
    if (actorRole === "Operator") {
      return tr === "Staff";
    }
    return false;
  };

  const openNew = () => {
    setName("");
    setEmail("");
    setPassword("HSGGlobal12345@");
    setRole(assignableRoles.includes("Operator") ? "Operator" : assignableRoles[0] || "Staff");
    setDepartment("");
    setQuickColor("Blue");
    setQuickShape("Circle");
    setPin("");
    setActive(true);
    setWorkerPanelAccess(false);
    setWorkerType("fulltime");
    setPermissions({});
    setModal({ open: true, editing: null });
  };

  const openEdit = (acc: AuthAccountRecord) => {
    const normRole =
      acc.role === "Director"
        ? "Administrator"
        : acc.role === "Worker"
          ? "Staff"
          : acc.role;
    setName(acc.name);
    setEmail(acc.email || "");
    setPassword("");
    setRole(normRole);
    setDepartment(acc.department || "");
    setQuickColor(acc.quick_color || "Blue");
    setQuickShape(acc.quick_shape || "Circle");
    setPin(acc.pin || "");
    setActive(acc.active !== false);
    setWorkerPanelAccess(acc.permissions?.["panel:access"] === "edit");
    setWorkerType(acc.worker_type === "parttime" ? "parttime" : "fulltime");
    setPermissions(acc.permissions || {});
    setModal({ open: true, editing: acc });
  };

  const openAppPermission = (acc: AuthAccountRecord) => {
    setAppPermsDraft({ ...(acc.permissions || {}) });
    setAppModal(acc);
  };

  const openPagePermission = (acc: AuthAccountRecord) => {
    setPagePermsDraft({ ...(acc.permissions || {}) });
    setPageModal(acc);
  };

  const requestProtectedAction = (
    type: "edit" | "apps" | "pages",
    account: AuthAccountRecord
  ) => {
    setGatePassword("");
    setGateError("");
    setPendingAction({ type, account });
  };

  const handleConfirmGatePassword = async () => {
    if (!pendingAction || !gatePassword) return;
    setGateVerifying(true);
    setGateError("");
    try {
      const res = await verifyOwnPassword(gatePassword);
      if (!res.verified) {
        setGateError("Incorrect password.");
        return;
      }
      const action = pendingAction;
      setPendingAction(null);
      setGatePassword("");
      if (action.type === "edit") openEdit(action.account);
      else if (action.type === "apps") openAppPermission(action.account);
      else openPagePermission(action.account);
    } catch (err: any) {
      setGateError(err?.message || "Incorrect password.");
    } finally {
      setGateVerifying(false);
    }
  };

  const permsMutation = useMutation({
    mutationFn: ({ id, nextPermissions }: { id: string; nextPermissions: Record<string, PermissionLevel> }) =>
      updateAuthAccount(id, { permissions: nextPermissions }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["auth-accounts"] });
      setAppModal(null);
      setPageModal(null);
      notifications.show({
        color: "green",
        title: "Permissions Updated",
        message: "Permissions saved.",
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Save Failed", message: err.message });
    },
  });

  const saveMutation = useMutation({
    mutationFn: () => {
      const nextPerms: Record<string, PermissionLevel> = { ...permissions };
      const isStaff = role === "Staff" || role === "Worker";
      if (isStaff) {
        nextPerms["panel:access"] = workerPanelAccess ? "edit" : "none";
      }
      const effectiveEmail = isStaff ? "" : email.trim();

      if (modal.editing) {
        return updateAuthAccount(modal.editing.id, {
          name: name.trim(),
          email: effectiveEmail,
          role,
          department: department.trim(),
          worker_type: isStaff ? workerType : undefined,
          quick_color: isStaff ? quickColor : undefined,
          quick_shape: isStaff ? quickShape : undefined,
          pin: isStaff ? pin.trim() : undefined,
          permissions: nextPerms,
          active,
        });
      }
      return createAuthAccount({
        name: name.trim(),
        email: effectiveEmail,
        role,
        department: department.trim(),
        worker_type: isStaff ? workerType : undefined,
        quick_color: isStaff ? quickColor : "Blue",
        quick_shape: isStaff ? quickShape : "Circle",
        pin: isStaff ? pin.trim() : "",
        permissions: nextPerms,
        active,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["auth-accounts"] });
      setModal({ open: false, editing: null });
      notifications.show({
        color: "green",
        title: modal.editing ? "Account Updated" : "Account Created",
        message: "User saved.",
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Save Failed", message: err.message });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => requestDeleteAuthAccount(id),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["auth-accounts"] });
      setDeleteTarget(null);
      const isPending30 = Boolean(res.account?.delete_execute_at);
      notifications.show({
        color: isPending30 ? "orange" : "blue",
        title: isPending30 ? "Pending Deletion (30 Days)" : "Deletion Approval Recorded (1/2)",
        message: isPending30
          ? "Account disabled and scheduled for permanent deletion in 30 days."
          : "1 of 2 Manager approvals recorded. A second Manager must approve.",
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Delete Failed", message: err.message });
    },
  });

  const restoreMutation = useMutation({
    mutationFn: (id: string) => cancelDeleteAuthAccount(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["auth-accounts"] });
      notifications.show({
        color: "green",
        title: "Account Restored",
        message: "Pending deletion cancelled and account reactivated.",
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Restore Failed", message: err.message });
    },
  });

  const sendResetMutation = useMutation({
    mutationFn: (id: string) => sendAuthAccountResetEmail(id),
    onSuccess: (res) => {
      notifications.show({
        color: "green",
        title: "Reset Email Sent",
        message: `Password reset link sent to ${res.sent_to}.`,
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Email Failed", message: err.message });
    },
  });

  return (
    <PageContainer
      title="Users & Permissions"
      subtitle="Manage roles (Administrator, Manager, Operator, Staff, Spectator), Quick Access credentials, and page access."
      headerRight={
        assignableRoles.length > 0 ? (
          <Button size="xs" leftSection={<IconPlus size={14} />} onClick={openNew}>
            Add User
          </Button>
        ) : undefined
      }
    >
      <Stack h="100%" gap="sm" style={{ minHeight: 0 }}>
        <Group justify="space-between" align="center" wrap="wrap" gap="sm">
          <Tabs
            value={userTab}
            onChange={(val) => {
              setUserTab((val as typeof userTab) || "all");
              setPage(1);
            }}
          >
            <Tabs.List>
              <Tabs.Tab value="all">All</Tabs.Tab>
              <Tabs.Tab value="active">Active</Tabs.Tab>
              <Tabs.Tab value="archive">Archive</Tabs.Tab>
              <Tabs.Tab value="pending_deletion">Pending Deletion</Tabs.Tab>
            </Tabs.List>
          </Tabs>

          <Group gap="xs" wrap="nowrap">
            <TextInput
              size="xs"
              w={220}
              leftSection={<IconSearch size={14} />}
              placeholder="Search name or email..."
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.currentTarget.value);
                setPage(1);
              }}
            />
            {actorRole !== "Operator" && (
              <Select
                size="xs"
                w={150}
                value={roleFilter}
                onChange={(val) => {
                  const next = val || "ALL";
                  setRoleFilter(next);
                  if (next !== "ALL" && next !== "Staff") setWorkerTypeFilter("ALL");
                  setPage(1);
                }}
                data={[
                  { label: "All Roles", value: "ALL" },
                  { label: "Administrator", value: "Administrator" },
                  { label: "Manager", value: "Manager" },
                  { label: "Operator", value: "Operator" },
                  { label: "Staff", value: "Staff" },
                  { label: "Spectator", value: "Spectator" },
                ]}
              />
            )}
            {(roleFilter === "ALL" || roleFilter === "Staff") && (
              <Select
                size="xs"
                w={135}
                value={workerTypeFilter}
                onChange={(val) => {
                  setWorkerTypeFilter(val || "ALL");
                  setPage(1);
                }}
                data={[
                  { label: "All Staff", value: "ALL" },
                  { label: "Full-Timer", value: "fulltime" },
                  { label: "Part-Timer", value: "parttime" },
                ]}
              />
            )}
          </Group>
        </Group>

      <Box
        flex={1}
        bg="var(--mantine-color-body)"
        style={{
          minHeight: 0,
          display: "flex",
          flexDirection: "column",
          border: "1px solid var(--mantine-color-default-border)",
          borderRadius: "var(--mantine-radius-default)",
          overflow: "hidden",
        }}
      >
        <ScrollArea flex={1}>
          <Table
            striped={filteredAccounts.length > 0}
            highlightOnHover={filteredAccounts.length > 0}
            stickyHeader
            verticalSpacing="xs"
          >
            <Table.Thead bg="var(--mantine-color-body)">
              <Table.Tr>
                <Table.Th w="22%">Name</Table.Th>
                <Table.Th w="26%">Email</Table.Th>
                <Table.Th w={130}>Role</Table.Th>
                <Table.Th w={170}>Quick Access</Table.Th>
                <Table.Th w={190}>Status</Table.Th>
                <Table.Th w={120}>Action</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {accountsQuery.isLoading ? (
                <Table.Tr>
                  <Table.Td colSpan={6}>
                    <Center py="xl">
                      <Loader size="sm" />
                    </Center>
                  </Table.Td>
                </Table.Tr>
              ) : accountsQuery.isError ? (
                <Table.Tr>
                  <Table.Td colSpan={6}>
                    <Center py="xl">
                      <Stack gap="xs" align="center">
                        <Text size="sm" c="red">
                          {accountsQuery.error instanceof Error
                            ? accountsQuery.error.message
                            : "Failed to load accounts."}
                        </Text>
                        <Button
                          size="xs"
                          variant="default"
                          onClick={() => {
                            clearAuthSession();
                            window.location.href = "/login";
                          }}
                        >
                          Session Expired — Sign In Again
                        </Button>
                      </Stack>
                    </Center>
                  </Table.Td>
                </Table.Tr>
              ) : filteredAccounts.length === 0 ? (
                <Table.Tr>
                  <Table.Td colSpan={6}>
                    <Center py="xl">
                      <Text size="sm" c="dimmed">
                        No accounts found.
                      </Text>
                    </Center>
                  </Table.Td>
                </Table.Tr>
              ) : (
                paginatedAccounts.map((acc) => {
                  const hex =
                    QUICK_COLORS.find((c) => c.name === acc.quick_color)?.hex || "#2563EB";
                  const isSelf = Boolean(actor?.id && acc.id === actor.id);
                  const editable = isSelf || canModifyTarget(acc);
                  const deletable = !isSelf && canModifyTarget(acc);
                  return (
                    <Table.Tr key={acc.id}>
                      <Table.Td>
                        <Text size="xs" fw={600}>
                          {acc.name}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs" c="dimmed">
                          {acc.email || "-"}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs" fw={600}>
                          {acc.role === "Staff" || acc.role === "Worker"
                            ? `Staff (${acc.worker_type === "parttime" ? "Part-Timer" : "Full-Timer"})`
                            : acc.role}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Group gap={8} wrap="nowrap">
                          <ShapeGlyph shape={acc.quick_shape} color={hex} size={16} />
                          <Text size="xs" ff="monospace" style={{ whiteSpace: "nowrap" }}>
                            {acc.quick_color} / {revealedPinIds[acc.id] ? acc.pin : "••••"}
                          </Text>
                          <ActionIcon
                            variant="transparent"
                            color="gray"
                            size="sm"
                            style={{ flexShrink: 0 }}
                            aria-label={revealedPinIds[acc.id] ? "Hide PIN" : "Show PIN"}
                            onClick={() => {
                              if (revealedPinIds[acc.id]) {
                                setRevealedPinIds((prev) => ({ ...prev, [acc.id]: false }));
                              } else {
                                setVerifyPinTarget(acc);
                                setVerifyPasswordInput("");
                                setVerifyPinError("");
                              }
                            }}
                          >
                            {revealedPinIds[acc.id] ? <IconEyeOff size={15} /> : <IconEye size={15} />}
                          </ActionIcon>
                        </Group>
                      </Table.Td>
                      <Table.Td>
                        {acc.delete_execute_at ? (
                          <Text size="xs" c="red" fw={600}>
                            Pending Deletion ({Math.max(1, Math.ceil((acc.delete_execute_at - Date.now()) / 86400000))}d left)
                          </Text>
                        ) : (acc.delete_approvals?.length || 0) === 1 ? (
                          <Text size="xs" c="orange" fw={600}>
                            Pending Approval (1/2)
                          </Text>
                        ) : (
                          <Text size="xs" c={acc.active ? "green" : "gray"} fw={500}>
                            {acc.active ? "Active" : "Archived"}
                          </Text>
                        )}
                      </Table.Td>
                      <Table.Td>
                        {editable ? (
                          <SplitActionButton
                            label="View"
                            onClick={() => void openUserPdf(acc)}
                          >
                            <Menu.Item
                              leftSection={<IconEdit size={14} />}
                              onClick={() => requestProtectedAction("edit", acc)}
                            >
                              Edit
                            </Menu.Item>
                            <Menu.Item
                              leftSection={<IconApps size={14} />}
                              onClick={() => requestProtectedAction("apps", acc)}
                            >
                              App Permission
                            </Menu.Item>
                            <Menu.Item
                              leftSection={<IconShieldLock size={14} />}
                              onClick={() => requestProtectedAction("pages", acc)}
                            >
                              Page Permission
                            </Menu.Item>
                            {deletable &&
                              (actorRole === "Administrator" || actorRole === "Manager") &&
                              acc.email?.trim().toLowerCase() !== "hsgglobalpteltd@gmail.com" && (
                                <>
                                  {!acc.delete_execute_at && (
                                    <Menu.Item
                                      color="red"
                                      leftSection={<IconTrash size={14} />}
                                      onClick={() => setDeleteTarget(acc)}
                                    >
                                      {(acc.delete_approvals?.length || 0) === 1 && actorRole === "Manager"
                                        ? "Approve Delete (1/2)"
                                        : "Delete"}
                                    </Menu.Item>
                                  )}
                                  {(Boolean(acc.delete_execute_at) ||
                                    (acc.delete_approvals?.length || 0) > 0) && (
                                    <Menu.Item
                                      color="green"
                                      leftSection={<IconRestore size={14} />}
                                      onClick={() => restoreMutation.mutate(acc.id)}
                                    >
                                      Restore Account
                                    </Menu.Item>
                                  )}
                                </>
                              )}
                          </SplitActionButton>
                        ) : (
                          <SplitActionButton
                            label="View"
                            onClick={() => void openUserPdf(acc)}
                          />
                        )}
                      </Table.Td>
                    </Table.Tr>
                  );
                })
              )}
            </Table.Tbody>
          </Table>
        </ScrollArea>

        <TablePaginationFooter
          page={page}
          totalPages={totalPages}
          pageSize={pageSizeStr}
          onPageChange={setPage}
          onPageSizeChange={setPageSizeStr}
          totalCount={filteredAccounts.length}
          countLabel="Users"
        />
      </Box>
      </Stack>

      {/* Personal Information PDF Preview Modal */}
      <PdfModule
        opened={Boolean(pdfPreview)}
        onClose={closeUserPdf}
        title={`Personal Information — ${pdfPreview?.name || ""}`}
        pdfUrl={pdfPreview?.url}
      />

      {/* Add/Edit User Modal */}
      <Modal
        opened={modal.open}
        onClose={() => setModal({ open: false, editing: null })}
        title={modal.editing ? "Edit User" : "Add User"}
        size="lg"
        centered
      >
        <Stack gap="md">
            <Stack gap="md">
          <Group grow>
            <TextInput
              label="Name"
              required
              value={name}
              onChange={(e) => setName(e.currentTarget.value)}
            />
            <Select
              label="Role"
              data={
                modal.editing && actor?.id && modal.editing.id === actor.id
                  ? Array.from(new Set([role, ...assignableRoles]))
                  : assignableRoles
              }
              value={role}
              onChange={(val) => setRole(val || "Operator")}
              disabled={Boolean(
                modal.editing &&
                  (modal.editing.email?.trim().toLowerCase() === "hsgglobalpteltd@gmail.com" ||
                    (actor?.id && modal.editing.id === actor.id && actorRole !== "Administrator"))
              )}
              required
            />
          </Group>

          <Select
            label="Department"
            placeholder="Select department"
            data={DEPARTMENT_OPTIONS}
            value={department || null}
            onChange={(val) => setDepartment(val || "")}
            clearable
          />

          {(role === "Staff" || role === "Worker") && (
            <Stack gap="sm">
              <Group justify="space-between" align="center">
                <Text size="xs" fw={600}>
                  Staff Type
                </Text>
                <SegmentedControl
                  size="xs"
                  value={workerType}
                  onChange={(val) => setWorkerType(val === "parttime" ? "parttime" : "fulltime")}
                  data={[
                    { label: "Full-Timer", value: "fulltime" },
                    { label: "Part-Timer", value: "parttime" },
                  ]}
                />
              </Group>
              <Switch
                label="Give Access to Panel"
                description="If enabled, Staff can log in to OrbitPanel via Quick Tap (My Account is always available; no password needed)."
                checked={workerPanelAccess}
                onChange={(e) => setWorkerPanelAccess(e.currentTarget.checked)}
              />
            </Stack>
          )}

          {role !== "Staff" && role !== "Worker" && (
            <Group grow align={modal.editing ? "flex-end" : "flex-start"}>
              <TextInput
                label="Email"
                required
                placeholder="user@hsgglobal.sg"
                value={email}
                onChange={(e) => setEmail(e.currentTarget.value)}
              />
              {modal.editing ? (
                <Button
                  variant="light"
                  color="blue"
                  leftSection={<IconMail size={15} />}
                  loading={sendResetMutation.isPending}
                  disabled={!modal.editing.email}
                  onClick={() => modal.editing && sendResetMutation.mutate(modal.editing.id)}
                >
                  Send Reset Password Email
                </Button>
              ) : (
                <Box>
                  <TextInput
                    label="Password"
                    required
                    type="text"
                    value="HSGGlobal12345@"
                    disabled
                  />
                  <Text size="xs" c="dimmed" mt={4}>
                    Temporary password (user changes in Profile)
                  </Text>
                </Box>
              )}
            </Group>
          )}

          {role === "Staff" || role === "Worker" ? (
            <>
              <Group grow align="flex-end">
                <TextInput
                  label="4-Digit PIN"
                  required
                  maxLength={4}
                  placeholder="e.g. 1234"
                  value={pin}
                  onChange={(e) => setPin(e.currentTarget.value.replace(/\D/g, "").slice(0, 4))}
                />
                <Checkbox
                  label="Account Active"
                  checked={active}
                  onChange={(e) => setActive(e.currentTarget.checked)}
                  mb={6}
                />
              </Group>

              <QuickTapSelector
                color={quickColor}
                shape={quickShape}
                onChangeColor={setQuickColor}
                onChangeShape={setQuickShape}
              />
            </>
          ) : (
            <Checkbox
              label="Account Active"
              checked={active}
              onChange={(e) => setActive(e.currentTarget.checked)}
            />
          )}
            </Stack>

          <Group justify="flex-end">
            <Button
              variant="default"
              onClick={() => setModal({ open: false, editing: null })}
            >
              Cancel
            </Button>
            <Button
              loading={saveMutation.isPending}
              onClick={() => saveMutation.mutate()}
            >
              Save User
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* App Permission Modal */}
      <Modal
        opened={Boolean(appModal)}
        onClose={() => setAppModal(null)}
        title={`App Permission — ${appModal?.name || ""}`}
        size="md"
        centered
      >
        {appModal && (
          <Stack gap="md">
            <ScrollArea mah={340} offsetScrollbars scrollbarSize={6}>
            <Stack gap="sm" pr="sm">
              {ORBIT_APPS_REGISTRY.map((oaApp) => {
                const key = `oa:${oaApp.id}`;
                const isVisible = appPermsDraft[key] !== "none";
                return (
                  <Group
                    key={key}
                    justify="space-between"
                    wrap="nowrap"
                    pb="xs"
                    style={{ borderBottom: "1px solid #F1F5F9" }}
                  >
                    <Box miw={0} flex={1}>
                      <Text size="sm" fw={600}>
                        {oaApp.label}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {oaApp.description}
                      </Text>
                    </Box>
                    <Switch
                      size="md"
                      checked={isVisible}
                      onChange={(e) => {
                        const checked = e.currentTarget.checked;
                        setAppPermsDraft((prev) => ({
                          ...prev,
                          [key]: checked ? "edit" : "none",
                        }));
                      }}
                    />
                  </Group>
                );
              })}
            </Stack>
            </ScrollArea>

            <Group justify="flex-end">
              <Button variant="default" onClick={() => setAppModal(null)}>
                Cancel
              </Button>
              <Button
                loading={permsMutation.isPending}
                onClick={() =>
                  permsMutation.mutate({
                    id: appModal.id,
                    nextPermissions: appPermsDraft,
                  })
                }
              >
                Save App Permission
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      {/* Page Permission Modal */}
      <Modal
        opened={Boolean(pageModal)}
        onClose={() => setPageModal(null)}
        title={`Page Permission — ${pageModal?.name || ""} (${pageModal?.role || ""})`}
        size="lg"
        centered
      >
        {pageModal && (
          <Stack gap="md">
            {pageModal.role === "Administrator" ||
            pageModal.role === "Director" ||
            pageModal.role === "Manager" ? (
              <Text size="xs" c="dimmed">
                Toggle pages to show or hide them from this {pageModal.role}'s panel sidebar.
              </Text>
            ) : pageModal.role === "Spectator" ? (
              <Text size="xs" c="dimmed">
                Spectator role is strictly View &amp; Download only (no create, edit, or delete).
              </Text>
            ) : (
              <Text size="xs" c="dimmed">
                Set granular page access for this {pageModal.role}.
              </Text>
            )}

            <ScrollArea h={340} offsetScrollbars scrollbarSize={6}>
              <Stack gap="xs" pr="sm">
                {PERMISSION_PAGES.map((pg) => {
                  const isSelfPanelMode =
                    pageModal.role === "Administrator" ||
                    pageModal.role === "Director" ||
                    pageModal.role === "Manager";
                  const currentVal = pagePermsDraft[pg.key];

                  if (isSelfPanelMode) {
                    const isShown = currentVal !== "none";
                    return (
                      <Group
                        key={pg.key}
                        justify="space-between"
                        wrap="nowrap"
                        py={4}
                        style={{ borderBottom: "1px solid #F1F5F9" }}
                      >
                        <Text size="xs" fw={600}>
                          {pg.label}
                        </Text>
                        <Switch
                          size="sm"
                          label={isShown ? "Shown" : "Hidden"}
                          checked={isShown}
                          onChange={(e) => {
                            const checked = e.currentTarget.checked;
                            setPagePermsDraft((prev) => ({
                              ...prev,
                              [pg.key]: checked ? "edit" : "none",
                            }));
                          }}
                        />
                      </Group>
                    );
                  }

                  const segVal: PermissionLevel =
                    pageModal.role === "Spectator"
                      ? currentVal === "view" || currentVal === "edit"
                        ? "view"
                        : "none"
                      : currentVal || "none";

                  return (
                    <Group
                      key={pg.key}
                      justify="space-between"
                      wrap="nowrap"
                      py={4}
                      style={{ borderBottom: "1px solid #F1F5F9" }}
                    >
                      <Text size="xs" fw={600}>
                        {pg.label}
                      </Text>
                      <SegmentedControl
                        size="xs"
                        value={segVal}
                        onChange={(next) =>
                          setPagePermsDraft((prev) => ({
                            ...prev,
                            [pg.key]: next as PermissionLevel,
                          }))
                        }
                        data={
                          pageModal.role === "Spectator"
                            ? [
                                { label: "No Access", value: "none" },
                                { label: "View Only", value: "view" },
                              ]
                            : [
                                { label: "No Access", value: "none" },
                                { label: "View Only", value: "view" },
                                { label: "Edit", value: "edit" },
                              ]
                        }
                      />
                    </Group>
                  );
                })}
              </Stack>
            </ScrollArea>

            <Group justify="flex-end">
              <Button variant="default" onClick={() => setPageModal(null)}>
                Cancel
              </Button>
              <Button
                loading={permsMutation.isPending}
                onClick={() =>
                  permsMutation.mutate({
                    id: pageModal.id,
                    nextPermissions: pagePermsDraft,
                  })
                }
              >
                Save Page Permission
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      {/* Password Gate Modal before Edit / App Permission / Page Permission */}
      <Modal
        opened={Boolean(pendingAction)}
        onClose={() => {
          setPendingAction(null);
          setGatePassword("");
          setGateError("");
        }}
        title="Verify Password"
        centered
        size="sm"
      >
        <Stack gap="md">
          <Text size="xs" c="dimmed">
            Enter your account password to open{" "}
            <b>
              {pendingAction?.type === "edit"
                ? "Edit User"
                : pendingAction?.type === "apps"
                  ? "App Permission"
                  : "Page Permission"}
            </b>{" "}
            for <b>{pendingAction?.account.name}</b>.
          </Text>
          <TextInput
            label="Your Password"
            type="password"
            placeholder="Enter your password"
            value={gatePassword}
            error={gateError || undefined}
            onChange={(e) => {
              setGatePassword(e.currentTarget.value);
              setGateError("");
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") void handleConfirmGatePassword();
            }}
            autoFocus
          />
          <Group justify="flex-end">
            <Button
              variant="default"
              onClick={() => {
                setPendingAction(null);
                setGatePassword("");
                setGateError("");
              }}
            >
              Cancel
            </Button>
            <Button
              loading={gateVerifying}
              disabled={!gatePassword}
              onClick={() => void handleConfirmGatePassword()}
            >
              Unlock
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Delete User Modal */}
      <Modal
        opened={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete User"
        centered
        size="sm"
      >
        <Stack gap="md">
          <Text size="sm">
            {actorRole === "Administrator" ? (
              <>
                Move <b>{deleteTarget?.name}</b> to <b>30-day Pending Deletion</b>? They will be
                disabled immediately and permanently deleted after 30 days unless restored.
              </>
            ) : (
              <>
                Submit your Manager approval to delete <b>{deleteTarget?.name}</b>? Two distinct
                Manager approvals are required to move the account into 30-day Pending Deletion.
              </>
            )}
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button
              color="red"
              loading={deleteMutation.isPending}
              onClick={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
            >
              Delete
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Verify Password to Reveal Quick Access PIN */}
      <Modal
        opened={Boolean(verifyPinTarget)}
        onClose={() => {
          setVerifyPinTarget(null);
          setVerifyPasswordInput("");
          setVerifyPinError("");
        }}
        title="Verify Password"
        centered
        size="sm"
      >
        <Stack gap="md">
          <Text size="sm" c="dimmed">
            Re-enter your password to reveal Quick Access PIN for <b>{verifyPinTarget?.name}</b>.
          </Text>
          <PasswordInput
            label="Your Password"
            placeholder="Enter your current password"
            value={verifyPasswordInput}
            onChange={(e) => {
              setVerifyPasswordInput(e.currentTarget.value);
              if (verifyPinError) setVerifyPinError("");
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleVerifyPinReveal();
            }}
            error={verifyPinError || undefined}
            autoFocus
          />
          <Group justify="flex-end">
            <Button
              variant="default"
              onClick={() => {
                setVerifyPinTarget(null);
                setVerifyPasswordInput("");
                setVerifyPinError("");
              }}
            >
              Cancel
            </Button>
            <Button
              loading={verifyingPin}
              disabled={!verifyPasswordInput}
              onClick={handleVerifyPinReveal}
            >
              Reveal PIN
            </Button>
          </Group>
        </Stack>
      </Modal>
    </PageContainer>
  );
}
