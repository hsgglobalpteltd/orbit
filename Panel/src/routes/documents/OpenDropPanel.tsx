import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  IconCopy,
  IconFile,
  IconFolderPlus,
  IconTrash,
  IconUpload,
  IconX,
} from "@tabler/icons-react";
import {
  Box,
  Button,
  Center,
  Group,
  Loader,
  Menu,
  Modal,
  MultiSelect,
  Paper,
  ScrollArea,
  Select,
  Stack,
  Text,
  Textarea,
  TextInput,
  notifications,
} from "@/ui";
import { SplitActionButton } from "../../../../shared/components/SplitActionButton";
import {
  assignOpenDropItem,
  deleteOpenDropItem,
  fetchOpenDropFileBlobUrl,
  fetchOpenDropItems,
  uploadOpenDropFile,
  uploadOpenDropText,
  type DocumentCategory,
  type OpenDropItem,
} from "@/lib/api";

const ROLE_OPTIONS = ["Director", "Manager", "Operator", "Worker"];

const CATEGORY_OPTIONS: Array<{ value: DocumentCategory; label: string }> = [
  { value: "company", label: "Company" },
  { value: "buyer", label: "Buyer" },
  { value: "supplier", label: "Supplier" },
  { value: "personal", label: "Personal" },
  { value: "my_document", label: "My Document" },
];

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatRemaining(expiresAt: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((expiresAt - nowMs) / 1000));
  if (diffSec <= 0) return "Expiring";
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  if (mins >= 1) return `${mins}m left`;
  return `${secs}s left`;
}

export interface OpenDropPanelProps {
  active?: boolean;
  onClose: () => void;
  buyerSelectData: Array<{ value: string; label: string }>;
  supplierSelectData: Array<{ value: string; label: string }>;
  staffTagOptions: Array<{ value: string; label: string }>;
  onAssigned: () => void;
  onPreviewFile: (title: string, url: string) => void;
}

export function OpenDropPanel({
  active = true,
  onClose,
  buyerSelectData,
  supplierSelectData,
  staffTagOptions,
  onAssigned,
  onPreviewFile,
}: OpenDropPanelProps) {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [openingId, setOpeningId] = useState<string | null>(null);

  // Assign modal state
  const [assignTarget, setAssignTarget] = useState<OpenDropItem | null>(null);
  const [assignCategory, setAssignCategory] =
    useState<DocumentCategory>("company");
  const [fileName, setFileName] = useState("");
  const [description, setDescription] = useState("");
  const [physicalLocation, setPhysicalLocation] = useState("");
  const [buyerId, setBuyerId] = useState<string | null>(null);
  const [supplierId, setSupplierId] = useState<string | null>(null);
  const [staffName, setStaffName] = useState("");
  const [allowedRoles, setAllowedRoles] = useState<string[]>([]);
  const [allowedUserIds, setAllowedUserIds] = useState<string[]>([]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 15000);
    return () => window.clearInterval(timer);
  }, []);

  const itemsQuery = useQuery({
    queryKey: ["open-drop-items"],
    queryFn: fetchOpenDropItems,
    enabled: active,
    refetchInterval: active ? 15000 : false,
  });

  const activeItems = (itemsQuery.data?.items || []).filter(
    (item) => Number(item.expires_at || 0) > nowMs
  );

  const uploadFilesMutation = useMutation({
    mutationFn: async (files: File[]) => {
      const results: OpenDropItem[] = [];
      for (const file of files) {
        const res = await uploadOpenDropFile(file);
        results.push(res.item);
      }
      return results;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["open-drop-items"] });
    },
    onError: (err: Error) => {
      notifications.show({
        color: "red",
        title: "Open Drop Failed",
        message: err.message,
      });
    },
  });

  const uploadTextMutation = useMutation({
    mutationFn: (text: string) => uploadOpenDropText(text),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["open-drop-items"] });
    },
    onError: (err: Error) => {
      notifications.show({
        color: "red",
        title: "Open Drop Failed",
        message: err.message,
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteOpenDropItem(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["open-drop-items"] });
    },
    onError: (err: Error) => {
      notifications.show({
        color: "red",
        title: "Delete Failed",
        message: err.message,
      });
    },
  });

  const assignMutation = useMutation({
    mutationFn: async () => {
      if (!assignTarget) return;
      if (assignCategory === "buyer" && !buyerId) {
        throw new Error("Please select a Buyer.");
      }
      if (assignCategory === "supplier" && !supplierId) {
        throw new Error("Please select a Supplier.");
      }
      return assignOpenDropItem(assignTarget.id, {
        category: assignCategory,
        file_name: fileName.trim() || undefined,
        description: description.trim(),
        physical_location: physicalLocation.trim(),
        buyer_id: assignCategory === "buyer" ? buyerId : null,
        supplier_id: assignCategory === "supplier" ? supplierId : null,
        staff_name:
          assignCategory === "personal" ? staffName.trim() || null : null,
        allowed_roles: allowedRoles,
        allowed_user_ids: allowedUserIds,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["open-drop-items"] });
      onAssigned();
      setAssignTarget(null);
      notifications.show({
        color: "green",
        title: "Assigned to Directory",
        message: "Item saved permanently to Files Directory.",
      });
    },
    onError: (err: Error) => {
      notifications.show({
        color: "red",
        title: "Assign Failed",
        message: err.message,
      });
    },
  });

  const handleClipboardData = (dt: DataTransfer | null) => {
    if (!dt) return;
    const files: File[] = [];
    if (dt.files && dt.files.length > 0) {
      files.push(...Array.from(dt.files));
    } else if (dt.items) {
      for (const item of Array.from(dt.items)) {
        if (item.kind === "file") {
          const f = item.getAsFile();
          if (f) files.push(f);
        }
      }
    }
    if (files.length > 0) {
      uploadFilesMutation.mutate(files);
      return;
    }
    const text = dt.getData("text/plain");
    if (text && text.trim()) {
      uploadTextMutation.mutate(text);
    }
  };

  useEffect(() => {
    if (!active) return;
    const onWindowPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (assignTarget) return;
      handleClipboardData(e.clipboardData);
    };
    window.addEventListener("paste", onWindowPaste);
    return () => window.removeEventListener("paste", onWindowPaste);
  });

  const openAssignModal = (item: OpenDropItem) => {
    setAssignTarget(item);
    setAssignCategory("company");
    setFileName(
      item.file_name ||
        (item.kind === "text" ? `note-${new Date(item.created_at).getHours()}.txt` : "document")
    );
    setDescription("");
    setPhysicalLocation("");
    setBuyerId(null);
    setSupplierId(null);
    setStaffName("");
    setAllowedRoles([]);
    setAllowedUserIds([]);
  };

  const handleOpenItem = async (item: OpenDropItem) => {
    if (item.kind === "text") {
      try {
        await navigator.clipboard.writeText(item.text_content || "");
        notifications.show({
          color: "green",
          title: "Copied",
          message: "Text copied to clipboard.",
        });
      } catch {
        notifications.show({
          color: "red",
          title: "Copy Failed",
          message: "Unable to access clipboard.",
        });
      }
      return;
    }
    setOpeningId(item.id);
    try {
      const url = await fetchOpenDropFileBlobUrl(item.id);
      const lower = (item.file_name || "").toLowerCase();
      const canPreviewInline =
        lower.endsWith(".pdf") ||
        lower.endsWith(".png") ||
        lower.endsWith(".jpg") ||
        lower.endsWith(".jpeg") ||
        lower.endsWith(".webp") ||
        lower.endsWith(".txt");
      if (!canPreviewInline) {
        const a = document.createElement("a");
        a.href = url;
        a.download = item.file_name || "drop-file";
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        return;
      }
      onPreviewFile(item.file_name || "Open Drop File", url);
    } catch (err) {
      notifications.show({
        color: "red",
        title: "Cannot Open File",
        message: err instanceof Error ? err.message : "Failed to load file.",
      });
    } finally {
      setOpeningId(null);
    }
  };

  const isUploading =
    uploadFilesMutation.isPending || uploadTextMutation.isPending;

  return (
    <>
      <Paper
        withBorder
        w={360}
        h="100%"
        style={{
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
          flexShrink: 0,
        }}
      >
        <Group
          px="md"
          py="sm"
          justify="space-between"
          wrap="nowrap"
          style={{
            borderBottom: "1px solid var(--mantine-color-default-border)",
          }}
        >
          <Box>
            <Text size="sm" fw={700}>
              Open Drop
            </Text>
            <Text size="xs" c="dimmed">
              Shared 1-hour space for all users
            </Text>
          </Box>
          <Button
            size="xs"
            variant="default"
            leftSection={<IconX size={14} />}
            onClick={onClose}
          >
            Close
          </Button>
        </Group>

        <Stack p="sm" gap="sm" flex={1} mih={0}>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            style={{ display: "none" }}
            onChange={(e) => {
              const picked = Array.from(e.currentTarget.files || []);
              if (picked.length > 0) uploadFilesMutation.mutate(picked);
              e.currentTarget.value = "";
            }}
          />

          <Paper
            p="md"
            radius="md"
            onClick={() => !isUploading && fileInputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              handleClipboardData(e.dataTransfer);
            }}
            style={{
              backgroundColor: isDragging ? "#1e2e1d" : "#111311",
              border: "1px dashed rgba(255, 255, 255, 0.28)",
              cursor: isUploading ? "wait" : "pointer",
              textAlign: "center",
            }}
          >
            <Stack gap={4} align="center">
              {isUploading ? (
                <Loader size="xs" color="white" />
              ) : (
                <IconUpload size={20} color="#ffffff" stroke={1.6} />
              )}
              <Text size="xs" fw={600} c="#ffffff">
                {isUploading
                  ? "Dropping..."
                  : "Drag & Drop or Ctrl+V Anything"}
              </Text>
              <Text size="xs" c="rgba(255,255,255,0.65)">
                Files, screenshots, or text · Auto-deletes in 1 hour
              </Text>
            </Stack>
          </Paper>

          <ScrollArea flex={1}>
            {itemsQuery.isLoading ? (
              <Center py="xl">
                <Loader size="xs" />
              </Center>
            ) : activeItems.length === 0 ? (
              <Center py="xl">
                <Text size="xs" c="dimmed">
                  Empty — drop or paste anything above
                </Text>
              </Center>
            ) : (
              <Stack gap="xs">
                {activeItems.map((item) => (
                  <Paper key={item.id} withBorder radius="sm" p="xs">
                    <Stack gap={6}>
                      <Group justify="space-between" wrap="nowrap" gap="xs">
                        <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
                          {item.kind === "text" ? (
                            <IconCopy size={14} style={{ flexShrink: 0 }} />
                          ) : (
                            <IconFile size={14} style={{ flexShrink: 0 }} />
                          )}
                          <Text size="xs" fw={600} truncate>
                            {item.kind === "text"
                              ? "Pasted Text"
                              : item.file_name || "File"}
                          </Text>
                        </Group>
                        <Text size="xs" c="dimmed" style={{ flexShrink: 0 }}>
                          {formatRemaining(item.expires_at, nowMs)}
                        </Text>
                      </Group>

                      {item.kind === "text" && item.text_content && (
                        <Text
                          size="xs"
                          c="dimmed"
                          lineClamp={2}
                          style={{ wordBreak: "break-word" }}
                        >
                          {item.text_content}
                        </Text>
                      )}

                      <Group justify="space-between" align="center" gap="xs">
                        <Text size="xs" c="dimmed" truncate>
                          {item.uploaded_by} · {formatBytes(item.file_size)}
                        </Text>
                        <SplitActionButton
                          size="xs"
                          label={item.kind === "text" ? "Copy" : "Open"}
                          loading={openingId === item.id}
                          onClick={() => void handleOpenItem(item)}
                        >
                          <Menu.Item
                            leftSection={<IconFolderPlus size={14} />}
                            onClick={() => openAssignModal(item)}
                          >
                            Assign to Folder
                          </Menu.Item>
                          <Menu.Item
                            color="red"
                            leftSection={<IconTrash size={14} />}
                            onClick={() => deleteMutation.mutate(item.id)}
                          >
                            Delete
                          </Menu.Item>
                        </SplitActionButton>
                      </Group>
                    </Stack>
                  </Paper>
                ))}
              </Stack>
            )}
          </ScrollArea>
        </Stack>
      </Paper>

      <Modal
        opened={Boolean(assignTarget)}
        onClose={() => {
          if (!assignMutation.isPending) setAssignTarget(null);
        }}
        title="Assign to Files Directory"
        centered
        size="md"
      >
        <Stack gap="sm">
          <Select
            label="Category"
            data={CATEGORY_OPTIONS}
            value={assignCategory}
            onChange={(val) =>
              setAssignCategory((val as DocumentCategory) || "company")
            }
            required
          />

          {assignCategory === "buyer" && (
            <Select
              label="Buyer"
              placeholder="Select buyer"
              searchable
              data={buyerSelectData}
              value={buyerId}
              onChange={setBuyerId}
              required
            />
          )}

          {assignCategory === "supplier" && (
            <Select
              label="Supplier"
              placeholder="Select supplier"
              searchable
              data={supplierSelectData}
              value={supplierId}
              onChange={setSupplierId}
              required
            />
          )}

          {assignCategory === "personal" && (
            <TextInput
              label="Staff Name"
              placeholder="e.g. Sarah Tan"
              value={staffName}
              onChange={(e) => setStaffName(e.currentTarget.value)}
            />
          )}

          <TextInput
            label="File Name"
            required
            value={fileName}
            onChange={(e) => setFileName(e.currentTarget.value)}
          />

          <Textarea
            label="Description (Optional)"
            placeholder="Optional notes..."
            minRows={2}
            value={description}
            onChange={(e) => setDescription(e.currentTarget.value)}
          />

          <TextInput
            label="Physical Copy Location"
            placeholder="e.g. File A - Shelf 2 / Locker B3"
            value={physicalLocation}
            onChange={(e) => setPhysicalLocation(e.currentTarget.value)}
          />

          {assignCategory !== "my_document" && (
            <>
              <MultiSelect
                label="Allowed Roles (empty = Admin/Director only)"
                placeholder="Pick roles..."
                data={ROLE_OPTIONS}
                value={allowedRoles}
                onChange={setAllowedRoles}
                searchable
                clearable
              />

              <MultiSelect
                label="Allowed Staff (empty = Admin/Director only)"
                placeholder="Search staff name..."
                data={staffTagOptions}
                value={allowedUserIds}
                onChange={setAllowedUserIds}
                searchable
                clearable
              />
            </>
          )}

          <Group justify="flex-end" mt="xs">
            <Button
              variant="default"
              size="xs"
              disabled={assignMutation.isPending}
              onClick={() => setAssignTarget(null)}
            >
              Cancel
            </Button>
            <Button
              size="xs"
              loading={assignMutation.isPending}
              onClick={() => assignMutation.mutate()}
            >
              Save to Directory
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
