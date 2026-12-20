import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  IconEdit,
  IconEye,
  IconEyeOff,
  IconPlus,
  IconSearch,
  IconTrash,
} from "@tabler/icons-react";
import {
  ActionIcon,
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
  Stack,
  Table,
  Text,
  TextInput,
  notifications,
} from "@/ui";
import { TablePaginationFooter } from "../../../../shared/components/DataTable";
import { TableSplitButton } from "../../../../shared/components/TableSplitButton";
import {
  createTiktokTerminal,
  deleteTiktokTerminal,
  fetchTiktokTerminals,
  updateTiktokTerminal,
  type TiktokTerminalRecord,
} from "@/lib/api";

const TERMINAL_PAGES = ["Orders"];

function parseAllowedPages(raw?: string): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return Array.from(
        new Set(parsed.map((p) => (String(p) === "Scan Handover" ? "Handover Parcel" : String(p))))
      );
    }
  } catch {
    // ignore malformed JSON
  }
  return [];
}

export function TerminalRegistrySection() {
  const queryClient = useQueryClient();
  const [searchQuery, setSearchQuery] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState("15");
  const [revealedPins, setRevealedPins] = useState<Record<string, boolean>>({});

  const [modalOpen, setModalOpen] = useState(false);
  const [editingTerminal, setEditingTerminal] = useState<TiktokTerminalRecord | null>(null);
  const [formIp, setFormIp] = useState("");
  const [formName, setFormName] = useState("");
  const [formPin, setFormPin] = useState("");
  const [formAllowedPages, setFormAllowedPages] = useState<string[]>(["Orders"]);
  const [deletingTerminal, setDeletingTerminal] = useState<TiktokTerminalRecord | null>(null);

  const terminalsQuery = useQuery({
    queryKey: ["tiktok-terminals"],
    queryFn: fetchTiktokTerminals,
  });

  const terminals = terminalsQuery.data?.terminals || [];

  const filteredTerminals = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return terminals;
    return terminals.filter((t) => {
      const pages = parseAllowedPages(t.allowed_pages).join(", ").toLowerCase();
      return (
        t.ip.toLowerCase().includes(q) ||
        t.name.toLowerCase().includes(q) ||
        pages.includes(q)
      );
    });
  }, [terminals, searchQuery]);

  const pageSizeNum = Math.max(1, Number(pageSize) || 15);
  const totalPages = Math.max(1, Math.ceil(filteredTerminals.length / pageSizeNum));
  const safePage = Math.min(page, totalPages);
  const pagedTerminals = useMemo(() => {
    const start = (safePage - 1) * pageSizeNum;
    return filteredTerminals.slice(start, start + pageSizeNum);
  }, [filteredTerminals, safePage, pageSizeNum]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      const ip = formIp.trim();
      const name = formName.trim();
      const pin = formPin.trim();
      if (!ip || !name || !pin) {
        throw new Error("Please fill in IP Address, Terminal Name, and PIN.");
      }
      if (!/^\d{4}$/.test(pin)) {
        throw new Error("PIN must be exactly a 4-digit number.");
      }
      if (editingTerminal) {
        return updateTiktokTerminal(editingTerminal.ip, {
          name,
          pin,
          allowed_pages: formAllowedPages,
        });
      }
      return createTiktokTerminal({
        ip,
        name,
        pin,
        allowed_pages: formAllowedPages,
      });
    },
    onSuccess: () => {
      notifications.show({
        color: "teal",
        title: editingTerminal ? "Terminal updated" : "Terminal added",
        message: `${formName.trim()} (${formIp.trim()}) saved.`,
      });
      setModalOpen(false);
      setEditingTerminal(null);
      void queryClient.invalidateQueries({ queryKey: ["tiktok-terminals"] });
    },
    onError: (err) => {
      notifications.show({
        color: "red",
        title: "Save failed",
        message: err instanceof Error ? err.message : "Failed to save terminal.",
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (ip: string) => deleteTiktokTerminal(ip),
    onSuccess: () => {
      notifications.show({
        color: "teal",
        title: "Terminal deleted",
        message: `${deletingTerminal?.name || deletingTerminal?.ip || "Terminal"} removed.`,
      });
      setDeletingTerminal(null);
      void queryClient.invalidateQueries({ queryKey: ["tiktok-terminals"] });
    },
    onError: (err) => {
      notifications.show({
        color: "red",
        title: "Delete failed",
        message: err instanceof Error ? err.message : "Failed to delete terminal.",
      });
    },
  });

  const openAddModal = () => {
    setEditingTerminal(null);
    setFormIp("");
    setFormName("");
    setFormPin("");
    setFormAllowedPages(["Orders"]);
    setModalOpen(true);
  };

  const openEditModal = (t: TiktokTerminalRecord) => {
    const pages = parseAllowedPages(t.allowed_pages).filter((p) =>
      TERMINAL_PAGES.includes(p)
    );
    setEditingTerminal(t);
    setFormIp(t.ip);
    setFormName(t.name);
    setFormPin(t.pin || "");
    setFormAllowedPages(pages);
    setModalOpen(true);
  };

  return (
    <Stack gap="xs">
      <Group justify="space-between" gap="xs" wrap="nowrap">
        <Text size="xs" fw={600}>
          Terminal Registry
        </Text>
        <Group gap="xs" wrap="nowrap">
          <TextInput
            size="xs"
            w={240}
            placeholder="Search IP or terminal name..."
            leftSection={<IconSearch size={14} />}
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.currentTarget.value);
              setPage(1);
            }}
          />
          <Button size="xs" leftSection={<IconPlus size={14} />} onClick={openAddModal}>
            Add Terminal
          </Button>
        </Group>
      </Group>

      <Box
        style={{
          border: "1px solid var(--mantine-color-default-border)",
          borderRadius: "var(--mantine-radius-default)",
          overflow: "hidden",
          display: "flex",
          flexDirection: "column",
          backgroundColor: "var(--mantine-color-body)",
        }}
      >
        <ScrollArea mah={340}>
          {terminalsQuery.isLoading ? (
            <Center py="xl">
              <Loader size="sm" />
            </Center>
          ) : pagedTerminals.length === 0 ? (
            <Center py="xl">
              <Text size="xs" c="dimmed">
                No terminals registered.
              </Text>
            </Center>
          ) : (
            <Table striped highlightOnHover stickyHeader verticalSpacing="xs">
              <Table.Thead bg="var(--mantine-color-body)">
                <Table.Tr>
                  <Table.Th>IP Address</Table.Th>
                  <Table.Th>Terminal Name</Table.Th>
                  <Table.Th>PIN Code</Table.Th>
                  <Table.Th>Allowed Pages</Table.Th>
                  <Table.Th w={130}>Action</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {pagedTerminals.map((t) => {
                  const allowedList = parseAllowedPages(t.allowed_pages);
                  const isPinShown = Boolean(revealedPins[t.ip]);
                  return (
                    <Table.Tr key={t.ip}>
                      <Table.Td>
                        <Text
                          size="xs"
                          ff="monospace"
                          fw={500}
                          style={{ fontVariantNumeric: "tabular-nums" }}
                        >
                          {t.ip}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs" fw={500}>
                          {t.name}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Group gap="xs" wrap="nowrap">
                          <Text
                            size="xs"
                            ff="monospace"
                            c={isPinShown ? undefined : "dimmed"}
                            style={{ fontVariantNumeric: "tabular-nums", minWidth: 38 }}
                          >
                            {isPinShown ? t.pin || "-" : "••••"}
                          </Text>
                          <ActionIcon
                            size="sm"
                            variant="transparent"
                            color="gray"
                            aria-label={isPinShown ? "Hide PIN" : "Show PIN"}
                            onClick={() =>
                              setRevealedPins((prev) => ({
                                ...prev,
                                [t.ip]: !prev[t.ip],
                              }))
                            }
                          >
                            {isPinShown ? <IconEyeOff size={15} /> : <IconEye size={15} />}
                          </ActionIcon>
                        </Group>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs" c="dimmed">
                          {allowedList.length === 0 ? "-" : allowedList.join(", ")}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <TableSplitButton
                          label="Edit"
                          leftSection={<IconEdit size={13} />}
                          onClick={() => openEditModal(t)}
                        >
                          <Menu.Item
                            color="red"
                            leftSection={<IconTrash size={13} />}
                            onClick={() => setDeletingTerminal(t)}
                          >
                            Delete
                          </Menu.Item>
                        </TableSplitButton>
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          )}
        </ScrollArea>

        <TablePaginationFooter
          page={safePage}
          totalPages={totalPages}
          pageSize={pageSize}
          totalCount={filteredTerminals.length}
          countLabel="terminals"
          onPageChange={setPage}
          onPageSizeChange={(nextSize) => {
            setPageSize(nextSize);
            setPage(1);
          }}
        />
      </Box>

      {/* Add / Edit Terminal Modal */}
      <Modal
        opened={modalOpen}
        onClose={() => {
          setModalOpen(false);
          setEditingTerminal(null);
        }}
        title={editingTerminal ? "Edit Terminal Configuration" : "Register New Terminal"}
        size="md"
        centered
      >
        <Stack gap="sm">
          <Group grow align="flex-start">
            <TextInput
              label="IP Address"
              placeholder="e.g. 192.168.1.100"
              value={formIp}
              onChange={(e) => setFormIp(e.currentTarget.value)}
              disabled={Boolean(editingTerminal)}
              required
              styles={{ input: { fontFamily: "monospace" } }}
            />
            <TextInput
              label="Terminal Name"
              placeholder="e.g. Packing Station 1"
              value={formName}
              onChange={(e) => setFormName(e.currentTarget.value)}
              required
            />
          </Group>

          <TextInput
            label="PIN Code (4-digit)"
            placeholder="e.g. 1234"
            maxLength={4}
            value={formPin}
            onChange={(e) => setFormPin(e.currentTarget.value.replace(/\D/g, "").slice(0, 4))}
            required
            styles={{ input: { fontFamily: "monospace" } }}
          />

          <Divider />

          <Stack gap="xs">
            <Text size="xs" fw={600}>
              Allowed Pages
            </Text>
            <Group gap="md">
              {TERMINAL_PAGES.map((pg) => (
                <Checkbox
                  key={pg}
                  size="xs"
                  label={pg}
                  checked={formAllowedPages.includes(pg)}
                  onChange={() =>
                    setFormAllowedPages((prev) =>
                      prev.includes(pg) ? prev.filter((item) => item !== pg) : [...prev, pg]
                    )
                  }
                />
              ))}
            </Group>
          </Stack>

          <Group justify="flex-end" mt="sm">
            <Button
              variant="default"
              size="xs"
              onClick={() => {
                setModalOpen(false);
                setEditingTerminal(null);
              }}
            >
              Cancel
            </Button>
            <Button
              size="xs"
              loading={saveMutation.isPending}
              onClick={() => saveMutation.mutate()}
            >
              {editingTerminal ? "Save Changes" : "Add Terminal"}
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        opened={Boolean(deletingTerminal)}
        onClose={() => setDeletingTerminal(null)}
        title="Delete Terminal"
        size="sm"
        centered
      >
        <Stack gap="sm">
          <Text size="xs">
            Are you sure you want to remove terminal{" "}
            <Text span fw={700}>
              {deletingTerminal?.name} ({deletingTerminal?.ip})
            </Text>
            ?
          </Text>
          <Group justify="flex-end" mt="xs">
            <Button variant="default" size="xs" onClick={() => setDeletingTerminal(null)}>
              Cancel
            </Button>
            <Button
              size="xs"
              color="red"
              loading={deleteMutation.isPending}
              onClick={() => deletingTerminal && deleteMutation.mutate(deletingTerminal.ip)}
            >
              Delete
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
