import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Card, Collapse, Menu, MultiSelect, Table, TextInput } from "@mantine/core";
import { IconChevronDown, IconChevronRight } from "@tabler/icons-react";
import {
  Box,
  Button,
  Divider,
  Group,
  Modal,
  Stack,
  Text,
  notifications,
} from "@/ui";
import { TableSplitButton } from "../../../../shared/components/TableSplitButton";
import {
  createPublicApiKey,
  deletePublicApiKey,
  fetchPublicApiKeys,
  updatePublicApiKey,
  type PublicApiKeyRecord,
} from "@/lib/api";

const PUBLIC_BASE_URL = "https://orbit.hsgglobalpteltd.workers.dev/api/public";
const ALL_SCOPES = [
  { value: "buyers:read", label: "Buyers (Registry, Chains, Addresses, Contacts, Listings)" },
  { value: "suppliers:read", label: "Suppliers (Registry, Brands, Addresses, Contacts, Listings)" },
  { value: "catalog:read", label: "Catalog Goods (catalog_products)" },
];

export function PublicApiKeysCard({ canEdit }: { canEdit: boolean }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [keyName, setKeyName] = useState("");
  const [selectedScopes, setSelectedScopes] = useState<string[]>([
    "buyers:read",
    "suppliers:read",
    "catalog:read",
  ]);
  const [newRawKey, setNewRawKey] = useState<string | null>(null);
  const [viewKey, setViewKey] = useState<PublicApiKeyRecord | null>(null);

  const keysQuery = useQuery({
    queryKey: ["public-api-keys"],
    queryFn: fetchPublicApiKeys,
    enabled: open,
  });

  const createMutation = useMutation({
    mutationFn: () =>
      createPublicApiKey({
        name: keyName.trim(),
        scopes: selectedScopes,
      }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["public-api-keys"] });
      setNewRawKey(res.raw_key);
      setKeyName("");
      setCreateOpen(false);
      notifications.show({
        color: "green",
        title: "API Key Generated",
        message: "Copy your new API key now — it will not be shown again.",
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Failed", message: err.message });
    },
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, is_active }: { id: string; is_active: boolean }) =>
      updatePublicApiKey(id, { is_active }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["public-api-keys"] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deletePublicApiKey(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["public-api-keys"] });
      notifications.show({ color: "gray", title: "Deleted", message: "API key removed." });
    },
  });

  const copyText = async (txt: string, label: string) => {
    await navigator.clipboard.writeText(txt);
    notifications.show({ color: "green", title: "Copied", message: `${label} copied to clipboard.` });
  };

  return (
    <>
      <Card withBorder radius="sm" p="md">
        <Stack gap="sm">
          <Group
            justify="space-between"
            align="center"
            style={{ cursor: "pointer" }}
            onClick={() => setOpen((o) => !o)}
          >
            <Box>
              <Group gap="xs" align="center">
                {open ? <IconChevronDown size={15} /> : <IconChevronRight size={15} />}
                <Text size="sm" fw={700}>
                  Public API & Keys
                </Text>
              </Group>
              <Text size="xs" c="dimmed" mt={2}>
                Manage API keys and scopes for external platforms.
              </Text>
            </Box>
          </Group>

          <Collapse expanded={open}>
            <Stack gap="sm" pt="xs">
              <Divider />
              <Group gap="xs" align="flex-end" wrap="nowrap">
                <TextInput
                  label="Endpoint URL"
                  flex={1}
                  size="xs"
                  ff="monospace"
                  disabled
                  value={PUBLIC_BASE_URL}
                />
                <Button
                  size="xs"
                  variant="default"
                  onClick={() => void copyText(PUBLIC_BASE_URL, "Endpoint URL")}
                >
                  Copy
                </Button>
              </Group>

              <Divider />

              <Group justify="space-between">
                <Text size="xs" fw={600}>
                  API Keys ({(keysQuery.data?.keys || []).length})
                </Text>
                {canEdit && (
                  <Button size="xs" onClick={() => setCreateOpen(true)}>
                    Generate API Key
                  </Button>
                )}
              </Group>

              <Table striped verticalSpacing="xs">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Name / Key</Table.Th>
                    <Table.Th ta="right">Scopes</Table.Th>
                    <Table.Th ta="right">Requests</Table.Th>
                    <Table.Th>Status</Table.Th>
                    {canEdit && <Table.Th w={135}>Action</Table.Th>}
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {(keysQuery.data?.keys || []).length === 0 ? (
                    <Table.Tr>
                      <Table.Td colSpan={canEdit ? 5 : 4}>
                        <Text size="xs" c="dimmed" ta="center" py="xs">
                          No API keys generated yet.
                        </Text>
                      </Table.Td>
                    </Table.Tr>
                  ) : (
                    (keysQuery.data?.keys || []).map((k) => (
                      <Table.Tr key={k.id}>
                        <Table.Td>
                          <Stack gap={0}>
                            <Text size="xs" fw={600}>
                              {k.name}
                            </Text>
                            <Text size="11px" ff="monospace" c="dimmed">
                              {k.key_prefix}...
                            </Text>
                          </Stack>
                        </Table.Td>
                        <Table.Td ta="right">
                          <Text size="xs" style={{ fontVariantNumeric: "tabular-nums" }}>
                            {(k.scopes || []).length}
                          </Text>
                        </Table.Td>
                        <Table.Td ta="right">
                          <Text size="xs" style={{ fontVariantNumeric: "tabular-nums" }}>
                            {k.request_count || 0}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs" fw={600} c={k.is_active ? "green.7" : "red.7"}>
                            {k.is_active ? "Active" : "Revoked"}
                          </Text>
                        </Table.Td>
                        {canEdit && (
                          <Table.Td>
                            <TableSplitButton
                              label="View"
                              onClick={() => setViewKey(k)}
                            >
                              <Menu.Item
                                onClick={() =>
                                  toggleMutation.mutate({ id: k.id, is_active: !k.is_active })
                                }
                              >
                                {k.is_active ? "Revoke" : "Enable"}
                              </Menu.Item>
                              <Menu.Item
                                color="red"
                                onClick={() => deleteMutation.mutate(k.id)}
                              >
                                Delete
                              </Menu.Item>
                            </TableSplitButton>
                          </Table.Td>
                        )}
                      </Table.Tr>
                    ))
                  )}
                </Table.Tbody>
              </Table>
            </Stack>
          </Collapse>
        </Stack>
      </Card>

      <Modal
        opened={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Generate Public API Key"
        size="md"
        centered
      >
        <Stack gap="sm">
          <TextInput
            label="Platform / Partner Name"
            placeholder="e.g. ERP Sync, PowerBI, Partner Portal"
            required
            value={keyName}
            onChange={(e) => setKeyName(e.currentTarget.value)}
          />
          <MultiSelect
            label="Scopes"
            placeholder="Select scopes..."
            searchable
            clearable
            required
            data={ALL_SCOPES}
            value={selectedScopes}
            onChange={setSelectedScopes}
          />
          <Group justify="flex-end" mt="xs">
            <Button size="xs" variant="default" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              size="xs"
              loading={createMutation.isPending}
              disabled={!keyName.trim() || selectedScopes.length === 0}
              onClick={() => createMutation.mutate()}
            >
              Generate Key
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal
        opened={Boolean(newRawKey)}
        onClose={() => setNewRawKey(null)}
        title="Copy Your New API Key"
        size="md"
        centered
      >
        <Stack gap="sm">
          <Text size="xs" c="dimmed">
            Save this key securely now. For security, it cannot be viewed again after you close this window.
          </Text>
          <TextInput readOnly value={newRawKey || ""} ff="monospace" />
          <Group justify="flex-end">
            <Button
              size="xs"
              variant="default"
              onClick={() => newRawKey && void copyText(newRawKey, "API Key")}
            >
              Copy Key
            </Button>
            <Button size="xs" onClick={() => setNewRawKey(null)}>
              Done
            </Button>
          </Group>
        </Stack>
      </Modal>
      <Modal
        opened={Boolean(viewKey)}
        onClose={() => setViewKey(null)}
        title={`API Key — ${viewKey?.name || ""}`}
        size="md"
        centered
      >
        {viewKey && (
          <Stack gap="xs">
            <Text size="xs">
              <strong>Prefix:</strong>{" "}
              <Text span ff="monospace">
                {viewKey.key_prefix}...
              </Text>
            </Text>
            <Text size="xs">
              <strong>Status:</strong> {viewKey.is_active ? "Active" : "Revoked"}
            </Text>
            <Text size="xs">
              <strong>Requests:</strong> {viewKey.request_count || 0}
            </Text>
            <Text size="xs">
              <strong>Last Used:</strong>{" "}
              {viewKey.last_used_at ? new Date(viewKey.last_used_at).toLocaleString() : "Never"}
            </Text>
            <Divider />
            <Text size="xs" fw={600}>
              Scopes ({(viewKey.scopes || []).length})
            </Text>
            <Stack gap={4}>
              {(viewKey.scopes || []).map((sc) => (
                <Text key={sc} size="xs" ff="monospace">
                  • {sc}
                </Text>
              ))}
            </Stack>
          </Stack>
        )}
      </Modal>
    </>
  );
}
