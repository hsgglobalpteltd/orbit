import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { IconChevronDown, IconEdit, IconEye, IconEyeOff, IconPlus, IconTrash } from "@tabler/icons-react";
import { PasswordInput } from "@mantine/core";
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
  Text,
  TextInput,
  notifications,
  Switch,
} from "@/ui";
import { QuickTapSelector, QUICK_COLORS, ShapeGlyph } from "@/components/QuickTapSelector";
import {
  createAuthAccount,
  deleteAuthAccount,
  fetchAuthAccounts,
  updateAuthAccount,
  verifyOwnPassword,
  type AuthAccountRecord,
} from "@/lib/api";
import { PageContainer } from "@/components/PageContainer";
import { TablePaginationFooter } from "@/components/TablePaginationFooter";
import {
  clearAuthSession,
  getStoredUser,
  PERMISSION_PAGES,
  type PermissionLevel,
} from "@/lib/session";

export function UsersPermissionsPage() {
  const queryClient = useQueryClient();
  const actor = getStoredUser();
  const actorRole = actor?.role || "Operator";

  const assignableRoles = useMemo(() => {
    if (actorRole === "Director" || actorRole === "Administrator") {
      return ["Manager", "Operator", "Worker"];
    }
    if (actorRole === "Manager") {
      return ["Operator", "Worker"];
    }
    return [];
  }, [actorRole]);

  const accountsQuery = useQuery({
    queryKey: ["auth-accounts"],
    queryFn: fetchAuthAccounts,
  });
  const accounts = accountsQuery.data?.accounts || [];
  const [page, setPage] = useState(1);
  const [pageSizeStr, setPageSizeStr] = useState<string>("15");
  const pageSize = Number(pageSizeStr) || 15;
  const totalPages = Math.max(1, Math.ceil(accounts.length / pageSize));
  const paginatedAccounts = useMemo(() => {
    const start = (page - 1) * pageSize;
    return accounts.slice(start, start + pageSize);
  }, [accounts, page, pageSize]);

  const [modal, setModal] = useState<{
    open: boolean;
    editing: AuthAccountRecord | null;
    readOnly?: boolean;
  }>({
    open: false,
    editing: null,
    readOnly: false,
  });
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<string>("Operator");
  const [quickColor, setQuickColor] = useState("Blue");
  const [quickShape, setQuickShape] = useState("Circle");
  const [pin, setPin] = useState("");
  const [active, setActive] = useState(true);
  const [permissions, setPermissions] = useState<Record<string, PermissionLevel>>({});
  const [revealedPinIds, setRevealedPinIds] = useState<Record<string, boolean>>({});
  const [verifyPinTarget, setVerifyPinTarget] = useState<AuthAccountRecord | null>(null);
  const [verifyPasswordInput, setVerifyPasswordInput] = useState("");
  const [verifyingPin, setVerifyingPin] = useState(false);
  const [verifyPinError, setVerifyPinError] = useState("");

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
    if (actorRole === "Director" || actorRole === "Administrator") {
      return target.role !== "Director";
    }
    if (actorRole === "Manager") {
      return target.role === "Operator" || target.role === "Worker";
    }
    return false;
  };

  const openNew = () => {
    setName("");
    setEmail("");
    setPassword("HSGGlobal12345@");
    setRole(assignableRoles[0] || "Operator");
    setQuickColor("Blue");
    setQuickShape("Circle");
    setPin("");
    setActive(true);
    setPermissions({});
    setModal({ open: true, editing: null });
  };

  const openEdit = (acc: AuthAccountRecord, readOnly = false) => {
    setName(acc.name);
    setEmail(acc.email || "");
    setPassword("");
    setRole(acc.role);
    setQuickColor(acc.quick_color || "Blue");
    setQuickShape(acc.quick_shape || "Circle");
    setPin(acc.pin || "");
    setActive(acc.active !== false);
    setPermissions(acc.permissions || {});
    setModal({ open: true, editing: acc, readOnly });
  };

  const saveMutation = useMutation({
    mutationFn: () => {
      if (modal.editing) {
        return updateAuthAccount(modal.editing.id, {
          name: name.trim(),
          email: email.trim(),
          password: password.trim() || undefined,
          role,
          quick_color: quickColor,
          quick_shape: quickShape,
          pin: pin.trim(),
          permissions,
          active,
        });
      }
      return createAuthAccount({
        name: name.trim(),
        email: email.trim(),
        password: password.trim() || undefined,
        role,
        quick_color: quickColor,
        quick_shape: quickShape,
        pin: pin.trim(),
        permissions,
        active,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["auth-accounts"] });
      setModal({ open: false, editing: null });
      notifications.show({
        color: "green",
        title: modal.editing ? "Account Updated" : "Account Created",
        message: "User and permissions saved.",
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Save Failed", message: err.message });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteAuthAccount(id),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: ["auth-accounts"] });
      const prev = queryClient.getQueriesData<{ accounts: AuthAccountRecord[] }>({
        queryKey: ["auth-accounts"],
      });
      queryClient.setQueriesData<{ accounts: AuthAccountRecord[] }>(
        { queryKey: ["auth-accounts"] },
        (old) =>
          old && Array.isArray(old.accounts)
            ? { ...old, accounts: old.accounts.filter((a) => String(a.id) !== String(id)) }
            : old
      );
      setDeleteTarget(null);
      return { prev };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["auth-accounts"] });
      notifications.show({ color: "green", title: "Deleted", message: "Account removed." });
    },
    onError: (err, _v, ctx) => {
      if (ctx?.prev) ctx.prev.forEach(([k, d]) => queryClient.setQueryData(k, d));
      notifications.show({
        color: "red",
        title: "Delete Failed",
        message: err instanceof Error ? err.message : "Failed to remove account.",
      });
    },
  });

  return (
    <PageContainer
      title="Users & Permissions"
      subtitle="Manage roles (Director, Manager, Operator, Worker), Quick Access credentials, and page access."
      headerRight={
        assignableRoles.length > 0 ? (
          <Button size="xs" leftSection={<IconPlus size={14} />} onClick={openNew}>
            Add User
          </Button>
        ) : undefined
      }
    >
      <Box
        h="100%"
        style={{
          display: "flex",
          flexDirection: "column",
          border: "1px solid var(--mantine-color-default-border)",
          borderRadius: "var(--mantine-radius-default)",
          overflow: "hidden",
        }}
      >
        <ScrollArea flex={1}>
          <Table striped highlightOnHover stickyHeader verticalSpacing="xs">
            <Table.Thead bg="var(--mantine-color-body)">
              <Table.Tr>
                <Table.Th>Name</Table.Th>
                <Table.Th>Email</Table.Th>
                <Table.Th w={110}>Role</Table.Th>
                <Table.Th w={220}>Quick Access</Table.Th>
                <Table.Th w={90}>Status</Table.Th>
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
              ) : accounts.length === 0 ? (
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
                          {acc.role}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Group gap={8} wrap="nowrap">
                          <ShapeGlyph shape={acc.quick_shape} color={hex} size={16} />
                          <Text size="xs" ff="monospace" style={{ whiteSpace: "nowrap" }}>
                            {acc.quick_color} / {revealedPinIds[acc.id] ? acc.pin : "••••"}
                          </Text>
                          <Button
                            size="compact-xs"
                            variant="subtle"
                            color="gray"
                            style={{ flexShrink: 0 }}
                            leftSection={
                              revealedPinIds[acc.id] ? <IconEyeOff size={13} /> : <IconEye size={13} />
                            }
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
                            {revealedPinIds[acc.id] ? "Hide" : "Show"}
                          </Button>
                        </Group>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs" c={acc.active ? "green" : "red"} fw={500}>
                          {acc.active ? "Active" : "Disabled"}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        {editable ? (
                          <Group gap={0} wrap="nowrap">
                            <Button
                              size="xs"
                              variant="default"
                              style={{
                                borderTopRightRadius: 0,
                                borderBottomRightRadius: 0,
                              }}
                              onClick={() => openEdit(acc, true)}
                            >
                              View
                            </Button>
                            <Menu position="bottom-end" withinPortal>
                              <Menu.Target>
                                <Button
                                  size="xs"
                                  variant="default"
                                  px={6}
                                  aria-label="User actions"
                                  style={{
                                    borderTopLeftRadius: 0,
                                    borderBottomLeftRadius: 0,
                                    borderLeft: 0,
                                  }}
                                >
                                  <IconChevronDown size={14} stroke={1.6} />
                                </Button>
                              </Menu.Target>
                              <Menu.Dropdown>
                                <Menu.Item
                                  leftSection={<IconEdit size={14} />}
                                  onClick={() => openEdit(acc, false)}
                                >
                                  Edit
                                </Menu.Item>
                                {deletable && (
                                  <Menu.Item
                                    color="red"
                                    leftSection={<IconTrash size={14} />}
                                    onClick={() => setDeleteTarget(acc)}
                                  >
                                    Delete
                                  </Menu.Item>
                                )}
                              </Menu.Dropdown>
                            </Menu>
                          </Group>
                        ) : (
                          <Button
                            size="xs"
                            variant="default"
                            onClick={() => openEdit(acc, true)}
                          >
                            View
                          </Button>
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
          totalCount={accounts.length}
          countLabel="Users"
        />
      </Box>

      {/* Add/Edit User Modal */}
      <Modal
        opened={modal.open}
        onClose={() => setModal({ open: false, editing: null })}
        title={
          modal.editing
            ? modal.readOnly
              ? "User Details"
              : "Edit User & Permissions"
            : "Add User"
        }
        size={modal.readOnly ? "md" : "lg"}
        centered
      >
        {modal.readOnly && modal.editing ? (
          <Stack gap="md">
            <Stack gap="xs">
              <Group justify="space-between">
                <Text size="xs" c="dimmed">Name</Text>
                <Text size="sm" fw={600}>{modal.editing.name}</Text>
              </Group>
              <Group justify="space-between">
                <Text size="xs" c="dimmed">Email</Text>
                <Text size="sm">{modal.editing.email || "-"}</Text>
              </Group>
              <Group justify="space-between">
                <Text size="xs" c="dimmed">Role</Text>
                <Text size="sm" fw={500}>{modal.editing.role}</Text>
              </Group>
              <Group justify="space-between">
                <Text size="xs" c="dimmed">Status</Text>
                <Text size="sm" fw={500} c={modal.editing.active !== false ? "green" : "red"}>
                  {modal.editing.active !== false ? "Active" : "Disabled"}
                </Text>
              </Group>
            </Stack>

            <Divider label="OrbitApp (OA) Visibility" labelPosition="left" />
            <Group gap="lg" wrap="wrap">
              {[
                { id: "picker", label: "Picker" },
                { id: "driver", label: "Driver" },
                { id: "merchandiser", label: "Merchandiser" },
                { id: "promoter", label: "Promoter" },
              ].map((oaApp) => {
                const visible = modal.editing?.permissions?.[`oa:${oaApp.id}`] !== "none";
                return (
                  <Text key={oaApp.id} size="xs" c={visible ? undefined : "dimmed"}>
                    {oaApp.label}: <b>{visible ? "Visible" : "Hidden"}</b>
                  </Text>
                );
              })}
            </Group>

            {(modal.editing.role === "Operator" || modal.editing.role === "Worker") && (
              <>
                <Divider label="Page Permissions" labelPosition="left" />
                <ScrollArea h={180}>
                  <Stack gap={6}>
                    {PERMISSION_PAGES.map((pg) => {
                      const val = modal.editing?.permissions?.[pg.key] || "none";
                      return (
                        <Group key={pg.key} justify="space-between">
                          <Text size="xs">{pg.label}</Text>
                          <Text size="xs" c={val === "none" ? "dimmed" : undefined} fw={500}>
                            {val === "edit" ? "Edit" : val === "view" ? "View Only" : "No Access"}
                          </Text>
                        </Group>
                      );
                    })}
                  </Stack>
                </ScrollArea>
              </>
            )}

            <Group justify="flex-end">
              <Button
                variant="default"
                onClick={() => setModal({ open: false, editing: null })}
              >
                Close
              </Button>
              {((actor?.id && modal.editing.id === actor.id) ||
                canModifyTarget(modal.editing)) && (
                <Button
                  leftSection={<IconEdit size={14} />}
                  onClick={() => setModal((m) => ({ ...m, readOnly: false }))}
                >
                  Edit
                </Button>
              )}
            </Group>
          </Stack>
        ) : (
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
              disabled={Boolean(modal.editing && actor?.id && modal.editing.id === actor.id)}
              required
            />
          </Group>

          <Group grow>
            <TextInput
              label="Email"
              required
              placeholder="user@hsgglobal.sg"
              value={email}
              onChange={(e) => setEmail(e.currentTarget.value)}
            />
            {modal.editing ? (
              <TextInput
                label="New Password (leave blank to keep)"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.currentTarget.value)}
              />
            ) : (
              <TextInput
                label="Password"
                required
                type="text"
                value="HSGGlobal12345@"
                readOnly
                description="Temporary password (user changes in Profile)"
              />
            )}
          </Group>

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

          <Divider label="OrbitApp (OA) Visibility" labelPosition="left" />
          <Group gap="md" wrap="wrap">
            {[
              { id: "picker", label: "Picker" },
              { id: "driver", label: "Driver" },
              { id: "merchandiser", label: "Merchandiser" },
              { id: "promoter", label: "Promoter" },
            ].map((oaApp) => {
              const key = `oa:${oaApp.id}`;
              const isVisible = permissions[key] !== "none";
              return (
                <Switch
                  key={key}
                  size="sm"
                  label={oaApp.label}
                  checked={isVisible}
                  onChange={(e) => {
                    const checked = e.currentTarget.checked;
                    setPermissions((prev) => ({
                      ...prev,
                      [key]: checked ? "edit" : "none",
                    }));
                  }}
                />
              );
            })}
          </Group>

          {(role === "Operator" || role === "Worker") && (
            <>
              <Divider label="Page Permissions" labelPosition="left" />
              <ScrollArea h={220}>
                <Stack gap="xs">
                  {PERMISSION_PAGES.map((pg) => {
                    const val = permissions[pg.key] || "none";
                    return (
                      <Group key={pg.key} justify="space-between" wrap="nowrap">
                        <Text size="xs" fw={500}>
                          {pg.label}
                        </Text>
                        <SegmentedControl
                          size="xs"
                          value={val}
                          onChange={(next) =>
                            setPermissions((prev) => ({
                              ...prev,
                              [pg.key]: next as PermissionLevel,
                            }))
                          }
                          data={[
                            { label: "No Access", value: "none" },
                            { label: "View Only", value: "view" },
                            { label: "Edit", value: "edit" },
                          ]}
                        />
                      </Group>
                    );
                  })}
                </Stack>
              </ScrollArea>
            </>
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
        )}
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
            Delete account <b>{deleteTarget?.name}</b>?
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
