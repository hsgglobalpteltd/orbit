import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  IconCheck,
  IconCircleCheck,
  IconClock,
  IconEdit,
  IconShieldOff,
  IconTrash,
} from "@tabler/icons-react";
import {
  Button,
  Group,
  Menu,
  Modal,
  Select,
  Stack,
  Table,
  Text,
  Textarea,
  TextInput,
  Tooltip,
  notifications,
} from "@/ui";
import { DataTable } from "../../../../shared/components/DataTable";
import { TableSplitButton } from "../../../../shared/components/TableSplitButton";
import { ConfirmModal } from "../../../../shared/components/ConfirmModal";
import {
  createSupplierContact,
  deleteSupplierContact,
  fetchSupplierContacts,
  fetchSuppliers,
  updateSupplierContact,
  updateSupplierContactPortalAccess,
  type SupplierContactRecord,
} from "@/lib/api";
import { getStoredUser } from "@/lib/session";

const ROLE_PRESETS = [
  "Account Manager",
  "Finance",
  "Sales",
  "Operations",
  "Warehouse",
  "General",
];

export function SupplierContactsSection({
  search,
  addSignal,
}: {
  search: string;
  addSignal: number;
}) {
  const queryClient = useQueryClient();
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<SupplierContactRecord | null>(null);
  const [viewTarget, setViewTarget] = useState<SupplierContactRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SupplierContactRecord | null>(null);

  const [supplierId, setSupplierId] = useState<string | null>(null);
  const [contactName, setContactName] = useState("");
  const [role, setRole] = useState("Account Manager");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [description, setDescription] = useState("");

  const suppliersQuery = useQuery({
    queryKey: ["suppliers"],
    queryFn: fetchSuppliers,
  });
  const contactsQuery = useQuery({
    queryKey: ["supplier-contacts"],
    queryFn: () => fetchSupplierContacts(),
  });

  const suppliers = suppliersQuery.data?.suppliers || [];
  const contacts = contactsQuery.data?.contacts || [];

  const supplierMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of suppliers) map.set(s.id, `${s.supplier_name} (${s.company_code})`);
    return map;
  }, [suppliers]);

  const supplierOptions = useMemo(
    () =>
      suppliers.map((s) => ({
        value: s.id,
        label: `${s.supplier_name} (${s.company_code})`,
      })),
    [suppliers]
  );

  const openAdd = () => {
    setEditing(null);
    setSupplierId(suppliers[0]?.id || null);
    setContactName("");
    setRole("Account Manager");
    setPhone("");
    setEmail("");
    setDescription("");
    setModalOpen(true);
  };

  useEffect(() => {
    if (addSignal > 0) {
      openAdd();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addSignal]);

  const openEdit = (c: SupplierContactRecord) => {
    setEditing(c);
    setSupplierId(c.supplier_id);
    setContactName(c.contact_name);
    setRole(c.role || "General");
    setPhone(c.phone || "");
    setEmail(c.email || "");
    setDescription(c.description || "");
    setModalOpen(true);
  };

  const saveMutation = useMutation({
    mutationFn: () => {
      if (!supplierId) throw new Error("Please select a Supplier.");
      if (!contactName.trim() && !email.trim()) {
        throw new Error("Contact Name or Email is required.");
      }
      if (editing) {
        return updateSupplierContact(editing.id, {
          contact_name: contactName.trim(),
          role: role.trim(),
          phone: phone.trim(),
          email: email.trim(),
          description: description.trim(),
        });
      }
      return createSupplierContact({
        supplier_id: supplierId,
        contact_name: contactName.trim(),
        role: role.trim(),
        phone: phone.trim(),
        email: email.trim(),
        description: description.trim(),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["supplier-contacts"] });
      setModalOpen(false);
      notifications.show({
        color: "green",
        title: editing ? "Contact Updated" : "Contact Added",
        message: "Supplier contact saved.",
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Save Failed", message: err.message });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteSupplierContact(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["supplier-contacts"] });
      setDeleteTarget(null);
      notifications.show({ color: "green", title: "Deleted", message: "Contact removed." });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Delete Failed", message: err.message });
    },
  });

  const portalMutation = useMutation({
    mutationFn: ({ id, action }: { id: string; action: "approve" | "revoke" }) => {
      const actor = getStoredUser();
      return updateSupplierContactPortalAccess(
        id,
        action,
        actor?.name || actor?.email || "Admin"
      );
    },
    onSuccess: (_res, vars) => {
      queryClient.invalidateQueries({ queryKey: ["supplier-contacts"] });
      notifications.show({
        color: vars.action === "approve" ? "green" : "orange",
        title: vars.action === "approve" ? "Trade Access Approved" : "Trade Access Revoked",
        message:
          vars.action === "approve"
            ? "Supplier contact can now log in to OrbitTrade."
            : "Supplier Trade portal access revoked.",
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Update Failed", message: err.message });
    },
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter((c) => {
      const supName = (supplierMap.get(c.supplier_id) || "").toLowerCase();
      return (
        c.contact_name.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.role.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        supName.includes(q)
      );
    });
  }, [contacts, search, supplierMap]);

  const [page, setPage] = useState(1);
  const [pageSizeStr, setPageSizeStr] = useState("15");
  const pageSize = Number(pageSizeStr) || 15;
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const pagedContacts = useMemo(() => {
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * pageSize;
    return filtered.slice(start, start + pageSize);
  }, [filtered, page, pageSize, totalPages]);

  return (
    <>
      <DataTable
        loading={contactsQuery.isLoading}
        empty={pagedContacts.length === 0}
        emptyText="No Supplier Contact Found"
        pagination={{
          page: Math.min(page, totalPages),
          totalPages,
          pageSize: pageSizeStr,
          onPageChange: setPage,
          onPageSizeChange: setPageSizeStr,
          totalCount: filtered.length,
          countLabel: "Contacts",
        }}
        header={
          <Table.Tr>
            <Table.Th>Contact Identity</Table.Th>
            <Table.Th w={170}>Contact Name</Table.Th>
            <Table.Th w={135}>Phone</Table.Th>
            <Table.Th w={140}>Role</Table.Th>
            <Table.Th w={110} ta="center">Portal Access</Table.Th>
            <Table.Th w={135}>Action</Table.Th>
          </Table.Tr>
        }
      >
        {pagedContacts.map((c) => {
          return (
            <Table.Tr key={c.id}>
              <Table.Td>
                <Text size="sm" fw={500} truncate>
                  {supplierMap.get(c.supplier_id) || c.supplier_id}
                </Text>
              </Table.Td>
              <Table.Td w={170}>
                <Text size="sm" fw={500} truncate>
                  {c.contact_name || "-"}
                </Text>
              </Table.Td>
              <Table.Td w={135}>
                <Text size="xs" truncate>
                  {c.phone || "-"}
                </Text>
              </Table.Td>
              <Table.Td w={140}>
                <Text size="xs" c="dimmed" truncate>
                  {c.role || "-"}
                </Text>
              </Table.Td>
              <Table.Td w={110} ta="center">
                {c.portal_status === "approved" ? (
                  <Tooltip label="Approved">
                    <IconCircleCheck size={18} color="#16A34A" stroke={1.8} style={{ verticalAlign: "middle" }} />
                  </Tooltip>
                ) : c.portal_status === "pending" ? (
                  <Tooltip label="Pending">
                    <IconClock size={18} color="#EA580C" stroke={1.8} style={{ verticalAlign: "middle" }} />
                  </Tooltip>
                ) : null}
              </Table.Td>
              <Table.Td w={135}>
                <TableSplitButton label="View" onClick={() => setViewTarget(c)}>
                  <Menu.Item
                    leftSection={<IconEdit size={14} />}
                    onClick={() => openEdit(c)}
                  >
                    Edit
                  </Menu.Item>
                  {c.portal_status !== "approved" ? (
                    <Menu.Item
                      color="green"
                      leftSection={<IconCheck size={14} />}
                      onClick={() =>
                        portalMutation.mutate({ id: c.id, action: "approve" })
                      }
                    >
                      Approve Trade Access
                    </Menu.Item>
                  ) : (
                    <Menu.Item
                      color="orange"
                      leftSection={<IconShieldOff size={14} />}
                      onClick={() =>
                        portalMutation.mutate({ id: c.id, action: "revoke" })
                      }
                    >
                      Revoke Trade Access
                    </Menu.Item>
                  )}
                  <Menu.Divider />
                  <Menu.Item
                    color="red"
                    leftSection={<IconTrash size={14} />}
                    onClick={() => setDeleteTarget(c)}
                  >
                    Delete
                  </Menu.Item>
                </TableSplitButton>
              </Table.Td>
            </Table.Tr>
          );
        })}
      </DataTable>

      {/* View Contact Details Modal */}
      <Modal
        opened={Boolean(viewTarget)}
        onClose={() => setViewTarget(null)}
        title="Contact Details"
        centered
      >
        {viewTarget && (
          <Stack gap="xs">
            <Group justify="space-between">
              <Text size="xs" c="dimmed" fw={600}>Supplier</Text>
              <Text size="sm" fw={600}>{supplierMap.get(viewTarget.supplier_id) || viewTarget.supplier_id}</Text>
            </Group>
            <Group justify="space-between">
              <Text size="xs" c="dimmed" fw={600}>Contact Name</Text>
              <Text size="sm">{viewTarget.contact_name || "-"}</Text>
            </Group>
            <Group justify="space-between">
              <Text size="xs" c="dimmed" fw={600}>Role</Text>
              <Text size="sm">{viewTarget.role || "-"}</Text>
            </Group>
            <Group justify="space-between">
              <Text size="xs" c="dimmed" fw={600}>Email</Text>
              <Text size="sm">{viewTarget.email || "-"}</Text>
            </Group>
            <Group justify="space-between">
              <Text size="xs" c="dimmed" fw={600}>Phone</Text>
              <Text size="sm">{viewTarget.phone || "-"}</Text>
            </Group>
            <Group justify="space-between">
              <Text size="xs" c="dimmed" fw={600}>Portal Access</Text>
              <Text size="sm" fw={600}>
                {viewTarget.portal_status === "approved"
                  ? "Active"
                  : viewTarget.portal_status === "pending"
                    ? "Pending"
                    : viewTarget.portal_status === "revoked"
                      ? "Revoked"
                      : "Not Requested"}
              </Text>
            </Group>
            {viewTarget.description && (
              <Stack gap={2} mt={4}>
                <Text size="xs" c="dimmed" fw={600}>Notes</Text>
                <Text size="sm">{viewTarget.description}</Text>
              </Stack>
            )}
          </Stack>
        )}
      </Modal>

      {/* Add / Edit Supplier Contact Modal */}
      <Modal
        opened={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? "Edit Supplier Contact" : "Add Supplier Contact"}
        centered
      >
        <Stack gap="sm">
          <Select
            label="Supplier"
            placeholder="Select supplier"
            searchable
            required
            disabled={Boolean(editing)}
            data={supplierOptions}
            value={supplierId}
            onChange={setSupplierId}
          />
          <TextInput
            label="Contact Name"
            required
            placeholder="e.g. Ahmad"
            value={contactName}
            onChange={(e) => setContactName(e.currentTarget.value)}
          />
          <Group grow>
            <Select
              label="Role"
              data={ROLE_PRESETS}
              value={role}
              onChange={(v) => setRole(v || "General")}
            />
            <TextInput
              label="Phone"
              placeholder="+65 9123 4567"
              value={phone}
              onChange={(e) => setPhone(e.currentTarget.value)}
            />
          </Group>
          <TextInput
            label="Email"
            required
            placeholder="contact@supplier.com"
            value={email}
            onChange={(e) => setEmail(e.currentTarget.value)}
          />
          <Textarea
            label="Notes"
            minRows={2}
            value={description}
            onChange={(e) => setDescription(e.currentTarget.value)}
          />
          <Group justify="flex-end" mt="xs">
            <Button variant="default" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button loading={saveMutation.isPending} onClick={() => saveMutation.mutate()}>
              Save Contact
            </Button>
          </Group>
        </Stack>
      </Modal>

      <ConfirmModal
        opened={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete Supplier Contact"
        message={
          <>
            Delete contact{" "}
            <b>{deleteTarget?.contact_name || deleteTarget?.email}</b>?
          </>
        }
        confirmLabel="Delete"
        confirmColor="red"
        loading={deleteMutation.isPending}
        onConfirm={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
      />
    </>
  );
}
