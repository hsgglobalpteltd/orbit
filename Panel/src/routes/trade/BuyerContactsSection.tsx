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
import {
  createBuyerContact,
  deleteBuyerContact,
  fetchAllBuyerLocations,
  fetchBuyerChains,
  fetchBuyerContacts,
  fetchBuyers,
  updateBuyerContact,
  updateBuyerContactPortalAccess,
  type BuyerAddressRecord,
  type BuyerContactRecord,
} from "@/lib/api";
import { DataTable } from "../../../../shared/components/DataTable";
import { TableSplitButton } from "../../../../shared/components/TableSplitButton";
import { ConfirmModal } from "../../../../shared/components/ConfirmModal";
import { getStoredUser } from "@/lib/session";

const ROLE_PRESETS = [
  "Finance",
  "Team Leader",
  "Outlet Manager",
  "Brand Manager",
  "Buyer / Purchasing",
  "Receiving / Warehouse",
  "General",
];

export function BuyerContactsSection({
  search,
  addSignal,
}: {
  search: string;
  addSignal: number;
}) {
  const queryClient = useQueryClient();
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<BuyerContactRecord | null>(null);
  const [viewTarget, setViewTarget] = useState<BuyerContactRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<BuyerContactRecord | null>(null);

  const [buyerId, setBuyerId] = useState<string | null>(null);
  const [addressId, setAddressId] = useState<string | null>(null);
  const [contactName, setContactName] = useState("");
  const [role, setRole] = useState("");
  const [description, setDescription] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");

  const buyersQuery = useQuery({
    queryKey: ["buyers-all"],
    queryFn: () => fetchBuyers(),
  });
  const contactsQuery = useQuery({
    queryKey: ["buyer-contacts"],
    queryFn: () => fetchBuyerContacts(),
  });
  const addressesQuery = useQuery({
    queryKey: ["buyer-addresses-all"],
    queryFn: () => fetchAllBuyerLocations(),
  });
  const chainsQuery = useQuery({
    queryKey: ["buyer-chains-all"],
    queryFn: () => fetchBuyerChains(),
  });

  const buyers = buyersQuery.data?.buyers || [];
  const contacts = contactsQuery.data?.contacts || [];
  const addresses = addressesQuery.data?.addresses || [];
  const chains = chainsQuery.data?.chains || [];

  const buyerMap = useMemo(() => new Map(buyers.map((b) => [b.id, b])), [buyers]);
  const addressMap = useMemo(() => new Map(addresses.map((a) => [a.id, a])), [addresses]);
  const chainMap = useMemo(() => new Map(chains.map((ch) => [ch.id, ch])), [chains]);

  const formatIdentity = (c: BuyerContactRecord): string => {
    const buyer = buyerMap.get(c.buyer_id);
    const addr = c.address_id ? addressMap.get(c.address_id) : undefined;
    if (!addr) return buyer?.buyer_name || c.buyer_id;
    const chainName = addr.chain_id ? chainMap.get(addr.chain_id)?.chain_name || "" : "";
    const outletLabel = [addr.outlet_id, addr.location_name].filter(Boolean).join(" - ");
    return [chainName, outletLabel].filter(Boolean).join(" | ") || buyer?.buyer_name || c.buyer_id;
  };

  useEffect(() => {
    if (addSignal > 0) {
      setEditing(null);
      setBuyerId(null);
      setAddressId(null);
      setContactName("");
      setRole("Buyer / Purchasing");
      setDescription("");
      setPhone("");
      setEmail("");
      setModalOpen(true);
    }
  }, [addSignal]);

  const openEdit = (c: BuyerContactRecord) => {
    setEditing(c);
    setBuyerId(c.buyer_id);
    setAddressId(c.address_id || null);
    setContactName(c.contact_name);
    setRole(c.role || "");
    setDescription(c.description || "");
    setPhone(c.phone || "");
    setEmail(c.email || "");
    setModalOpen(true);
  };

  const saveMutation = useMutation({
    mutationFn: () => {
      if (!buyerId) throw new Error("Select a Buyer first.");
      if (editing) {
        return updateBuyerContact(editing.id, {
          address_id: addressId || null,
          contact_name: contactName.trim(),
          role: role.trim(),
          description: description.trim(),
          phone: phone.trim(),
          email: email.trim(),
        });
      }
      return createBuyerContact({
        buyer_id: buyerId,
        address_id: addressId || null,
        contact_name: contactName.trim(),
        role: role.trim(),
        description: description.trim(),
        phone: phone.trim(),
        email: email.trim(),
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["buyer-contacts"] });
      setModalOpen(false);
      notifications.show({
        color: "green",
        title: "Saved",
        message: editing ? "Contact updated." : "Contact created.",
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Save Failed", message: err.message });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteBuyerContact(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["buyer-contacts"] });
      setDeleteTarget(null);
      notifications.show({ color: "green", title: "Deleted", message: "Contact removed." });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Delete Failed", message: err.message });
    },
  });

  const actorName = getStoredUser()?.name || getStoredUser()?.email || "Admin";
  const portalMutation = useMutation({
    mutationFn: (payload: { id: string; action: "approve" | "revoke" }) =>
      updateBuyerContactPortalAccess(payload.id, payload.action, actorName),
    onMutate: async (vars) => {
      await queryClient.cancelQueries({ queryKey: ["buyer-contacts"] });
      const prev = queryClient.getQueriesData<{ contacts: BuyerContactRecord[] }>({
        queryKey: ["buyer-contacts"],
      });
      queryClient.setQueriesData<{ contacts: BuyerContactRecord[] }>(
        { queryKey: ["buyer-contacts"] },
        (old) =>
          old && Array.isArray(old.contacts)
            ? {
                ...old,
                contacts: old.contacts.map((ct) =>
                  ct.id === vars.id
                    ? {
                        ...ct,
                        portal_status: vars.action === "approve" ? "approved" : "revoked",
                      }
                    : ct
                ),
              }
            : old
      );
      return { prev };
    },
    onSuccess: (_res, vars) => {
      void queryClient.invalidateQueries({ queryKey: ["buyer-contacts"] });
      notifications.show({
        color: vars.action === "approve" ? "green" : "orange",
        title: vars.action === "approve" ? "Portal Approved" : "Portal Revoked",
        message:
          vars.action === "approve"
            ? "Contact can now log in to full Trade Portal."
            : "Contact portal access revoked.",
      });
    },
    onError: (err: Error, _vars, ctx) => {
      if (ctx?.prev) ctx.prev.forEach(([k, d]) => queryClient.setQueryData(k, d));
      notifications.show({ color: "red", title: "Update Failed", message: err.message });
    },
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter((c) => {
      const buyerName = buyerMap.get(c.buyer_id)?.buyer_name || "";
      const addrName = c.address_id ? addressMap.get(c.address_id)?.location_name || "" : "company";
      return (
        c.contact_name.toLowerCase().includes(q) ||
        c.role.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q) ||
        buyerName.toLowerCase().includes(q) ||
        addrName.toLowerCase().includes(q)
      );
    });
  }, [contacts, search, buyerMap, addressMap]);

  const [page, setPage] = useState(1);
  const [pageSizeStr, setPageSizeStr] = useState("15");
  const pageSize = Number(pageSizeStr) || 15;
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const pagedContacts = useMemo(() => {
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * pageSize;
    return filtered.slice(start, start + pageSize);
  }, [filtered, page, pageSize, totalPages]);

  const scopedAddressOptions = useMemo(() => {
    if (!buyerId) return [];
    const list: BuyerAddressRecord[] = addresses.filter((a) => a.buyer_id === buyerId);
    return list.map((a) => ({
      value: a.id,
      label: `${a.location_name} (${a.postal_code || a.location_type})`,
    }));
  }, [buyerId, addresses]);

  return (
    <>
      <DataTable
        loading={contactsQuery.isLoading}
        empty={pagedContacts.length === 0}
        emptyText="No Contacts Found"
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
          const st = c.portal_status || "none";
          const hasAccessRequest =
            st === "pending" || st === "approved" || st === "revoked";
          return (
            <Table.Tr key={c.id}>
              <Table.Td>
                <Text size="sm" fw={500} truncate>
                  {formatIdentity(c)}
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
                {st === "approved" ? (
                  <Tooltip label="Approved">
                    <IconCircleCheck size={18} color="#16A34A" stroke={1.8} style={{ verticalAlign: "middle" }} />
                  </Tooltip>
                ) : st === "pending" ? (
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
                  {hasAccessRequest && st !== "approved" && (
                    <Menu.Item
                      color="green"
                      leftSection={<IconCheck size={14} />}
                      onClick={() =>
                        portalMutation.mutate({
                          id: c.id,
                          action: "approve",
                        })
                      }
                    >
                      Give Access
                    </Menu.Item>
                  )}
                  {hasAccessRequest && st === "approved" && (
                    <Menu.Item
                      color="orange"
                      leftSection={<IconShieldOff size={14} />}
                      onClick={() =>
                        portalMutation.mutate({
                          id: c.id,
                          action: "revoke",
                        })
                      }
                    >
                      Revoke Access
                    </Menu.Item>
                  )}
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
              <Text size="xs" c="dimmed" fw={600}>Buyer</Text>
              <Text size="sm" fw={600}>{buyerMap.get(viewTarget.buyer_id)?.buyer_name || viewTarget.buyer_id}</Text>
            </Group>
            <Group justify="space-between">
              <Text size="xs" c="dimmed" fw={600}>Scope / Outlet</Text>
              <Text size="sm">{viewTarget.address_id ? addressMap.get(viewTarget.address_id)?.location_name || viewTarget.address_id : "Company-wide"}</Text>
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
                  ? "Approved"
                  : viewTarget.portal_status === "pending"
                    ? "Pending"
                    : viewTarget.portal_status === "revoked"
                      ? "Revoked"
                      : "Basic"}
              </Text>
            </Group>
            {viewTarget.description && (
              <Stack gap={2} mt={4}>
                <Text size="xs" c="dimmed" fw={600}>Description</Text>
                <Text size="sm">{viewTarget.description}</Text>
              </Stack>
            )}
          </Stack>
        )}
      </Modal>

      <Modal
        opened={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? "Edit Contact" : "Add Buyer Contact"}
        size="md"
        centered
      >
        <Stack gap="sm">
          <Select
            label="Buyer (Company)"
            placeholder="Select buyer..."
            searchable
            required
            disabled={Boolean(editing)}
            data={buyers.map((b) => ({
              value: b.id,
              label: `${b.buyer_name} (${b.company_code})`,
            }))}
            value={buyerId}
            onChange={(val) => {
              setBuyerId(val);
              setAddressId(null);
            }}
          />
          <Select
            label="Outlet / Address (Optional — leave blank for Company-wide)"
            placeholder="Company-wide (All Addresses)"
            searchable
            clearable
            disabled={!buyerId}
            data={scopedAddressOptions}
            value={addressId}
            onChange={setAddressId}
          />
          <Group grow>
            <TextInput
              label="Contact Name"
              placeholder="e.g. Sarah Tan"
              required
              value={contactName}
              onChange={(e) => setContactName(e.currentTarget.value)}
            />
            <Select
              label="Role"
              placeholder="Select or type role"
              searchable
              data={ROLE_PRESETS}
              value={ROLE_PRESETS.includes(role) ? role : null}
              onChange={(v) => setRole(v || "")}
              onSearchChange={(q) => {
                if (q) setRole(q);
              }}
            />
          </Group>
          <TextInput
            label="Custom Role (if not in list)"
            placeholder="e.g. Finance, Team Leader, Outlet Manager"
            value={role}
            onChange={(e) => setRole(e.currentTarget.value)}
          />
          <Group grow>
            <TextInput
              label="Email"
              placeholder="name@company.com"
              value={email}
              onChange={(e) => setEmail(e.currentTarget.value)}
            />
            <TextInput
              label="Phone"
              placeholder="+65 9123 4567"
              value={phone}
              onChange={(e) => setPhone(e.currentTarget.value)}
            />
          </Group>
          <Textarea
            label="Description / Notes"
            placeholder="e.g. Handles monthly PO & billing for North outlets"
            minRows={2}
            value={description}
            onChange={(e) => setDescription(e.currentTarget.value)}
          />
          <Group justify="flex-end" mt="xs">
            <Button variant="default" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button
              loading={saveMutation.isPending}
              disabled={!buyerId || (!contactName.trim() && !email.trim())}
              onClick={() => saveMutation.mutate()}
            >
              Save Contact
            </Button>
          </Group>
        </Stack>
      </Modal>

      <ConfirmModal
        opened={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete Contact"
        message={
          <>
            Remove contact{" "}
            <strong>{deleteTarget?.contact_name || deleteTarget?.email}</strong>?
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
