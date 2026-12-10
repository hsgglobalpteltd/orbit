import { useState } from "react";
import {
  ActionIcon,
  Box,
  Button,
  Center,
  Divider,
  Group,
  Menu,
  Modal,
  Paper,
  ScrollArea,
  Stack,
  Table,
  Text,
  Textarea,
  TextInput,
} from "@mantine/core";
import {
  IconChevronDown,
  IconEdit,
  IconMapPin,
  IconPlus,
} from "@tabler/icons-react";
import {
  PortalBuyerAddress,
  VerifiedBuyerSession,
  createPortalOutlet,
  updatePortalOutlet,
} from "../api";

export function OutletAddressPage({
  session,
  isMobile,
  onAddressesUpdated,
}: {
  session: VerifiedBuyerSession;
  isMobile: boolean;
  onAddressesUpdated: (nextAddresses: PortalBuyerAddress[]) => void;
}) {
  const isScoped = Boolean(session.scoped_address_id);
  const visibleAddresses = isScoped
    ? session.addresses.filter((a) => a.id === session.scoped_address_id)
    : session.addresses;

  const [previewOutlet, setPreviewOutlet] = useState<PortalBuyerAddress | null>(
    null
  );
  const [modalOpen, setModalOpen] = useState(false);
  const [editingOutlet, setEditingOutlet] = useState<PortalBuyerAddress | null>(
    null
  );
  const [locationName, setLocationName] = useState("");
  const [address, setAddress] = useState("");
  const [postalCode, setPostalCode] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const openCreate = () => {
    setEditingOutlet(null);
    setLocationName("");
    setAddress("");
    setPostalCode("");
    setError(null);
    setModalOpen(true);
  };

  const openEdit = (outlet: PortalBuyerAddress) => {
    setEditingOutlet(outlet);
    setLocationName(outlet.location_name || "");
    setAddress(outlet.address || "");
    setPostalCode(outlet.postal_code || "");
    setError(null);
    setModalOpen(true);
  };

  const handleSave = async () => {
    if (!locationName.trim() || !address.trim()) {
      setError("Outlet name and delivery address are required.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      if (editingOutlet) {
        const updated = await updatePortalOutlet(editingOutlet.id, {
          buyer_id: session.buyer.id,
          contact_id: session.contact.id,
          location_name: locationName.trim(),
          address: address.trim(),
          postal_code: postalCode.trim(),
        });
        onAddressesUpdated(
          session.addresses.map((a) => (a.id === updated.id ? updated : a))
        );
      } else {
        const created = await createPortalOutlet({
          buyer_id: session.buyer.id,
          contact_id: session.contact.id,
          location_name: locationName.trim(),
          address: address.trim(),
          postal_code: postalCode.trim(),
        });
        onAddressesUpdated([...session.addresses, created]);
      }
      setModalOpen(false);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to save outlet address."
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Paper
        withBorder
        h="100%"
        className="p11-page-shell"
        style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}
      >
        <Group
          px="md"
          py="sm"
          justify="space-between"
          style={{
            borderBottom: "1px solid var(--mantine-color-default-border)",
          }}
        >
          <Box>
            <Text size="md" fw={700}>
              Outlet Address
            </Text>
            <Text size="xs" c="dimmed">
              {isScoped
                ? "Manage your assigned outlet delivery address"
                : `${session.buyer.buyer_name} — Manage all delivery outlets`}
            </Text>
          </Box>

          {!isScoped && (
            <Button
              size="xs"
              leftSection={<IconPlus size={14} />}
              onClick={openCreate}
            >
              Add Outlet
            </Button>
          )}
        </Group>

        <Stack flex={1} mih={0} p="md" gap="md">
          {visibleAddresses.length === 0 ? (
            <Paper withBorder radius="md" flex={1} mih={220}>
              <Center h="100%">
                <Stack gap="xs" align="center">
                  <IconMapPin size={28} stroke={1.5} style={{ opacity: 0.55 }} />
                  <Text size="sm" c="dimmed">
                    No outlet addresses found.
                  </Text>
                </Stack>
              </Center>
            </Paper>
          ) : isMobile ? (
            <ScrollArea flex={1}>
              <div className="divide-y divide-slate-200">
                {visibleAddresses.map((outlet) => (
                  <div
                    key={outlet.id}
                    className="py-3 flex items-start justify-between gap-3"
                  >
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <Text fw={700} size="sm">
                        {outlet.location_name || "Unnamed Outlet"}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {outlet.address || "-"}
                      </Text>
                      {outlet.postal_code && (
                        <Text size="xs" c="dimmed">
                          Postal Code: {outlet.postal_code}
                        </Text>
                      )}
                    </div>

                    <Group gap={0} wrap="nowrap">
                      <Button
                        size="compact-xs"
                        variant="default"
                        onClick={() => setPreviewOutlet(outlet)}
                        style={{
                          borderTopRightRadius: 0,
                          borderBottomRightRadius: 0,
                        }}
                      >
                        Preview
                      </Button>
                      <Menu position="bottom-end" withinPortal>
                        <Menu.Target>
                          <ActionIcon
                            size={24}
                            variant="default"
                            aria-label="Outlet actions"
                            style={{
                              borderTopLeftRadius: 0,
                              borderBottomLeftRadius: 0,
                              borderLeft: 0,
                            }}
                          >
                            <IconChevronDown size={12} />
                          </ActionIcon>
                        </Menu.Target>
                        <Menu.Dropdown>
                          <Menu.Item
                            leftSection={<IconEdit size={14} />}
                            onClick={() => openEdit(outlet)}
                          >
                            Edit
                          </Menu.Item>
                        </Menu.Dropdown>
                      </Menu>
                    </Group>
                  </div>
                ))}
              </div>
            </ScrollArea>
          ) : (
            <Paper
              withBorder
              radius="md"
              flex={1}
              mih={0}
              style={{
                display: "flex",
                flexDirection: "column",
                overflow: "hidden",
              }}
            >
              <Table style={{ tableLayout: "fixed", width: "100%" }}>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th w={230}>Outlet Name</Table.Th>
                    <Table.Th>Delivery Address</Table.Th>
                    <Table.Th w={130}>Postal Code</Table.Th>
                    <Table.Th w={135}>Action</Table.Th>
                  </Table.Tr>
                </Table.Thead>
              </Table>

              <ScrollArea flex={1}>
                <Table
                  striped
                  highlightOnHover
                  style={{ tableLayout: "fixed", width: "100%" }}
                >
                  <Table.Tbody>
                    {visibleAddresses.map((outlet) => (
                      <Table.Tr key={outlet.id}>
                        <Table.Td w={230}>
                          <Text size="xs" fw={600} truncate>
                            {outlet.location_name || "Unnamed Outlet"}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs" truncate>
                            {outlet.address || "-"}
                          </Text>
                        </Table.Td>
                        <Table.Td w={130}>
                          <Text size="xs">{outlet.postal_code || "-"}</Text>
                        </Table.Td>
                        <Table.Td w={135}>
                          <Group gap={0} wrap="nowrap">
                            <Button
                              size="xs"
                              variant="default"
                              onClick={() => setPreviewOutlet(outlet)}
                              style={{
                                borderTopRightRadius: 0,
                                borderBottomRightRadius: 0,
                              }}
                            >
                              Preview
                            </Button>
                            <Menu position="bottom-end" withinPortal>
                              <Menu.Target>
                                <ActionIcon
                                  size={30}
                                  variant="default"
                                  aria-label="Outlet actions"
                                  style={{
                                    borderTopLeftRadius: 0,
                                    borderBottomLeftRadius: 0,
                                    borderLeft: 0,
                                  }}
                                >
                                  <IconChevronDown size={14} stroke={1.6} />
                                </ActionIcon>
                              </Menu.Target>
                              <Menu.Dropdown>
                                <Menu.Item
                                  leftSection={<IconEdit size={14} />}
                                  onClick={() => openEdit(outlet)}
                                >
                                  Edit
                                </Menu.Item>
                              </Menu.Dropdown>
                            </Menu>
                          </Group>
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </ScrollArea>
            </Paper>
          )}
        </Stack>
      </Paper>

      {/* Outlet Preview Modal */}
      <Modal
        opened={Boolean(previewOutlet)}
        onClose={() => setPreviewOutlet(null)}
        title="Outlet Details"
        centered
        size="sm"
        fullScreen={isMobile}
      >
        {previewOutlet && (
          <Stack gap="sm">
            <Box>
              <Text size="xs" c="dimmed" fw={600}>
                Outlet Name
              </Text>
              <Text size="sm" fw={600}>
                {previewOutlet.location_name || "-"}
              </Text>
            </Box>
            <Divider />
            <Box>
              <Text size="xs" c="dimmed" fw={600}>
                Delivery Address
              </Text>
              <Text size="sm">{previewOutlet.address || "-"}</Text>
            </Box>
            <Divider />
            <Group grow>
              <Box>
                <Text size="xs" c="dimmed" fw={600}>
                  Postal Code
                </Text>
                <Text size="sm">{previewOutlet.postal_code || "-"}</Text>
              </Box>
              <Box>
                <Text size="xs" c="dimmed" fw={600}>
                  Location Type
                </Text>
                <Text size="sm">{previewOutlet.location_type || "Outlet"}</Text>
              </Box>
            </Group>
            <Group justify="flex-end" mt="xs">
              <Button
                variant="default"
                size="xs"
                onClick={() => {
                  const target = previewOutlet;
                  setPreviewOutlet(null);
                  openEdit(target);
                }}
              >
                Edit
              </Button>
              <Button size="xs" onClick={() => setPreviewOutlet(null)}>
                Close
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      {/* Add / Edit Outlet Modal */}
      <Modal
        opened={modalOpen}
        onClose={() => {
          if (!saving) setModalOpen(false);
        }}
        title={editingOutlet ? "Edit Outlet Address" : "Add Outlet Address"}
        centered
        fullScreen={isMobile}
      >
        <Stack gap="sm">
          <TextInput
            label="Outlet Name"
            placeholder="e.g. Jurong Point #02-11"
            value={locationName}
            onChange={(e) => setLocationName(e.currentTarget.value)}
            required
          />
          <Textarea
            label="Delivery Address"
            placeholder="Full street address and unit number"
            value={address}
            onChange={(e) => setAddress(e.currentTarget.value)}
            minRows={2}
            required
          />
          <TextInput
            label="Postal Code"
            placeholder="e.g. 648886"
            value={postalCode}
            onChange={(e) => setPostalCode(e.currentTarget.value)}
          />
          {error && (
            <Text size="xs" c="red.7" fw={600}>
              {error}
            </Text>
          )}
          <Group justify="flex-end" mt="xs">
            <Button
              variant="default"
              size="xs"
              disabled={saving}
              onClick={() => setModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="xs"
              loading={saving}
              onClick={() => void handleSave()}
            >
              Save Outlet
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
