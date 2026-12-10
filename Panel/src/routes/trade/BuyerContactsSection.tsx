import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  IconCheck,
  IconChevronDown,
  IconEdit,
  IconShieldOff,
  IconTrash,
} from "@tabler/icons-react";
import {
  Box,
  Button,
  Center,
  Group,
  Loader,
  Menu,
  Modal,
  Paper,
  Select,
  Stack,
  Table,
  Text,
  Textarea,
  TextInput,
  notifications,
} from "@/ui";
import {
  createBuyerContact,
  deleteBuyerContact,
  fetchBuyerContacts,
  fetchBuyerLocations,
  fetchBuyers,
  updateBuyerContact,
  updateBuyerContactPortalAccess,
  type BuyerAddressRecord,
  type BuyerContactRecord,
} from "@/lib/api";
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
    queryKey: ["buyer-addresses-all", buyerId],
    queryFn: () =>
      buyerId ? fetchBuyerLocations(buyerId) : Promise.resolve({ addresses: [] as BuyerAddressRecord[] }),
  });

  const buyers = buyersQuery.data?.buyers || [];
  const contacts = contactsQuery.data?.contacts || [];
  const addresses = addressesQuery.data?.addresses || [];

  const buyerMap = useMemo(() => new Map(buyers.map((b) => [b.id, b])), [buyers]);
  const addressMap = useMemo(() => new Map(addresses.map((a) => [a.id, a])), [addresses]);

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
            ? "Contact can now log in to full B2B Portal."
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
      <Paper withBorder radius="md" flex={1} mih={0} style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}>
        <Table style={{ tableLayout: "fixed", width: "100%" }}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th w={180}>Buyer</Table.Th>
              <Table.Th w={150}>Scope / Outlet</Table.Th>
              <Table.Th w={150}>Contact Name</Table.Th>
              <Table.Th w={130}>Role</Table.Th>
              <Table.Th w={150}>Description</Table.Th>
              <Table.Th w={185}>Email</Table.Th>
              <Table.Th w={120}>Phone</Table.Th>
              <Table.Th w={105}>Portal Access</Table.Th>
              <Table.Th w={110} ta="right">
                Action
              </Table.Th>
            </Table.Tr>
          </Table.Thead>
        </Table>

        {contactsQuery.isLoading ? (
          <Center flex={1}>
            <Loader size="sm" />
          </Center>
        ) : filtered.length === 0 ? (
          <Center flex={1}>
            <Text size="sm" c="dimmed">
              No Contacts Found
            </Text>
          </Center>
        ) : (
          <Box flex={1} style={{ overflowY: "auto" }}>
            <Table striped highlightOnHover style={{ tableLayout: "fixed", width: "100%" }}>
              <Table.Tbody>
                {filtered.map((c) => {
                  const buyer = buyerMap.get(c.buyer_id);
                  const addr = c.address_id ? addressMap.get(c.address_id) : undefined;
                  return (
                    <Table.Tr key={c.id}>
                      <Table.Td w={180}>
                        <Text size="sm" fw={600} truncate>
                          {buyer?.buyer_name || c.buyer_id}
                        </Text>
                      </Table.Td>
                      <Table.Td w={150}>
                        <Text size="xs" c={addr ? "dark" : "dimmed"} truncate>
                          {addr ? addr.location_name : "Company-wide"}
                        </Text>
                      </Table.Td>
                      <Table.Td w={150}>
                        <Text size="sm" truncate>
                          {c.contact_name || "-"}
                        </Text>
                      </Table.Td>
                      <Table.Td w={130}>
                        <Text size="xs" fw={500} truncate>
                          {c.role || "-"}
                        </Text>
                      </Table.Td>
                      <Table.Td w={150}>
                        <Text size="xs" c="dimmed" truncate>
                          {c.description || "-"}
                        </Text>
                      </Table.Td>
                      <Table.Td w={185}>
                        <Text size="xs" truncate>
                          {c.email || "-"}
                        </Text>
                      </Table.Td>
                      <Table.Td w={120}>
                        <Text size="xs" truncate>
                          {c.phone || "-"}
                        </Text>
                      </Table.Td>
                      <Table.Td w={105}>
                        {(() => {
                          const st = c.portal_status || "none";
                          return (
                            <Text
                              size="xs"
                              fw={600}
                              c={
                                st === "approved"
                                  ? "green.7"
                                  : st === "pending"
                                    ? "orange.7"
                                    : st === "revoked"
                                      ? "red.7"
                                      : "dimmed"
                              }
                            >
                              {st === "approved"
                                ? "Approved"
                                : st === "pending"
                                  ? "Pending"
                                  : st === "revoked"
                                    ? "Revoked"
                                    : "Basic"}
                            </Text>
                          );
                        })()}
                      </Table.Td>
                      <Table.Td w={110} ta="right">
                        {(() => {
                          const st = c.portal_status || "none";
                          const hasAccessRequest =
                            st === "pending" || st === "approved" || st === "revoked";
                          return (
                            <Group gap={0} justify="flex-end" wrap="nowrap">
                              <Button
                                size="compact-xs"
                                variant="default"
                                leftSection={<IconEdit size={13} stroke={1.6} />}
                                onClick={() => openEdit(c)}
                                style={{
                                  borderTopRightRadius: 0,
                                  borderBottomRightRadius: 0,
                                }}
                              >
                                Edit
                              </Button>
                              <Menu position="bottom-end" withinPortal>
                                <Menu.Target>
                                  <Button
                                    size="compact-xs"
                                    variant="default"
                                    px={6}
                                    style={{
                                      borderTopLeftRadius: 0,
                                      borderBottomLeftRadius: 0,
                                      borderLeft: 0,
                                    }}
                                  >
                                    <IconChevronDown size={13} />
                                  </Button>
                                </Menu.Target>
                                <Menu.Dropdown>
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
                                </Menu.Dropdown>
                              </Menu>
                            </Group>
                          );
                        })()}
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </Box>
        )}
      </Paper>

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

      <Modal
        opened={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete Contact"
        size="sm"
        centered
      >
        <Stack gap="md">
          <Text size="sm">
            Remove contact <strong>{deleteTarget?.contact_name || deleteTarget?.email}</strong>?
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
    </>
  );
}
