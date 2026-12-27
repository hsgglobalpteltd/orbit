import { useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  IconArrowLeft,
  IconCheckbox,
  IconChevronDown,
  IconCloudUpload,
  IconEdit,
  IconFiles,
  IconFolder,
  IconPlus,
  IconSearch,
  IconShieldCheck,
  IconTrash,
  IconUpload,
  IconX,
} from "@tabler/icons-react";
import {
  ActionIcon,
  Box,
  Button,
  Center,
  Checkbox,
  Group,
  Loader,
  Menu,
  Modal,
  MultiSelect,
  Paper,
  ScrollArea,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Tabs,
  Text,
  Textarea,
  TextInput,
  UnstyledButton,
  notifications,
} from "@/ui";
import { PdfModule } from "../../../../shared/components/PdfModule";
import { SplitActionButton } from "../../../../shared/components/SplitActionButton";
import { OpenDropPanel } from "./OpenDropPanel";
import {
  deleteDocument,
  fetchAuthAccounts,
  fetchBuyers,
  fetchDocumentPdfBlobUrl,
  fetchDocuments,
  fetchSuppliers,
  updateDocument,
  uploadDocument,
  uploadDocumentMultipart,
  type DocumentCategory,
  type DocumentRecord,
} from "@/lib/api";
import { getPagePermission, getStoredUser } from "@/lib/session";
import { formatDateDMY } from "../../../../shared/lib/pdfGenerator";

type DocumentsTabKey = "all" | DocumentCategory;

const CATEGORY_META: Record<
  DocumentsTabKey,
  { title: string; subtitle: string; path: string }
> = {
  all: {
    title: "All Documents",
    subtitle: "All folders and documents you have access to.",
    path: "/documents",
  },
  my_document: {
    title: "My Document",
    subtitle: "Your private personal documents (not shared with other users).",
    path: "/documents",
  },
  company: {
    title: "Company Documents",
    subtitle: "HSG Global company certificates, licenses, policies, and internal files.",
    path: "/documents/company",
  },
  personal: {
    title: "Personal Documents",
    subtitle: "Staff resumes, job applications, and employee document records.",
    path: "/documents/personal",
  },
  buyer: {
    title: "Buyer Documents",
    subtitle: "Payment receipts, fee vouchers, and buyer PDFs synced to the Trade Portal.",
    path: "/documents/buyer",
  },
  supplier: {
    title: "Supplier Documents",
    subtitle: "Supplier agreements, fee vouchers, and vendor PDF records.",
    path: "/documents/supplier",
  },
};

const ROLE_OPTIONS = ["Director", "Manager", "Operator", "Worker"];

function formatDateTime(epochMs: number): string {
  if (!epochMs) return "-";
  const d = new Date(epochMs);
  if (Number.isNaN(d.getTime())) return "-";
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${formatDateDMY(epochMs)} ${hh}:${mm}`;
}

const OPEN_DROP_STORAGE_KEY = "ib_documents_open_drop";

function DocumentsCategoryPage({
  initialCategory = "all",
}: {
  initialCategory?: DocumentsTabKey;
}) {
  const queryClient = useQueryClient();
  const [category, setCategory] = useState<DocumentsTabKey>(initialCategory);
  const meta = CATEGORY_META[category];
  const user = getStoredUser();
  const perm = getPagePermission(user, "/documents");
  const canEdit = perm === "edit";

  const [search, setSearch] = useState("");
  const [viewMode, setViewMode] = useState<"folder" | "file">("folder");
  const [activeFolderKey, setActiveFolderKey] = useState<string | null>(null);
  const [openDropOpen, setOpenDropOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem(OPEN_DROP_STORAGE_KEY) === "1";
    } catch {
      return false;
    }
  });
  const setOpenDropPersisted = (next: boolean) => {
    setOpenDropOpen(next);
    try {
      localStorage.setItem(OPEN_DROP_STORAGE_KEY, next ? "1" : "0");
    } catch {
      // ignore storage errors
    }
  };
  const [uploadOpen, setUploadOpen] = useState(false);
  const [editingDoc, setEditingDoc] = useState<DocumentRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DocumentRecord | null>(null);
  const [pdfViewer, setPdfViewer] = useState<{
    title: string;
    url: string;
  } | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkAccessOpen, setBulkAccessOpen] = useState(false);
  const [bulkAllowedRoles, setBulkAllowedRoles] = useState<string[]>([]);
  const [bulkAllowedUserIds, setBulkAllowedUserIds] = useState<string[]>([]);

  // Form states (shared for Upload & Edit)
  const [uploadFiles, setUploadFiles] = useState<File[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [fileName, setFileName] = useState("");
  const [description, setDescription] = useState("");
  const [physicalLocation, setPhysicalLocation] = useState("");
  const [buyerId, setBuyerId] = useState<string | null>(null);
  const [supplierId, setSupplierId] = useState<string | null>(null);
  const [staffName, setStaffName] = useState("");
  const [allowedRoles, setAllowedRoles] = useState<string[]>([]);
  const [allowedUserIds, setAllowedUserIds] = useState<string[]>([]);

  const docsQuery = useQuery({
    queryKey: ["documents", category],
    queryFn: () => fetchDocuments(category),
  });

  const buyersQuery = useQuery({
    queryKey: ["buyers"],
    queryFn: fetchBuyers,
    enabled: category === "buyer" || category === "all",
  });

  const suppliersQuery = useQuery({
    queryKey: ["suppliers"],
    queryFn: fetchSuppliers,
    enabled: category === "supplier" || category === "all",
  });

  const accountsQuery = useQuery({
    queryKey: ["auth-accounts"],
    queryFn: fetchAuthAccounts,
  });

  const documents = docsQuery.data?.documents || [];
  const buyers = buyersQuery.data?.buyers || [];
  const suppliers = suppliersQuery.data?.suppliers || [];
  const accounts = accountsQuery.data?.accounts || [];

  const buyerMap = useMemo(
    () => new Map(buyers.map((b) => [b.id, b.buyer_name])),
    [buyers]
  );
  const supplierMap = useMemo(
    () => new Map(suppliers.map((s) => [s.id, s.supplier_name])),
    [suppliers]
  );
  const accountMap = useMemo(
    () => new Map(accounts.map((a) => [a.id, a.name])),
    [accounts]
  );

  const staffTagOptions = useMemo(
    () =>
      accounts
        .filter((a) => a.active !== false)
        .map((a) => ({ value: a.id, label: `${a.name} (${a.role})` })),
    [accounts]
  );

  const buyerSelectData = useMemo(
    () => [
      { value: "ALL", label: "All Buyers" },
      ...buyers.map((b) => ({
        value: b.id,
        label: b.company_code ? `${b.buyer_name} (${b.company_code})` : b.buyer_name,
      })),
    ],
    [buyers]
  );

  const supplierSelectData = useMemo(
    () =>
      suppliers.map((s) => ({
        value: s.id,
        label: s.supplier_name,
      })),
    [suppliers]
  );

  const filteredDocs = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return documents;
    return documents.filter((d) => {
      const entityLabel =
        d.category === "buyer"
          ? d.buyer_id === "ALL"
            ? "all buyers"
            : (buyerMap.get(d.buyer_id || "") || "").toLowerCase()
          : d.category === "supplier"
            ? (supplierMap.get(d.supplier_id || "") || "").toLowerCase()
            : (d.staff_name || "").toLowerCase();
      return (
        d.file_name.toLowerCase().includes(q) ||
        d.description.toLowerCase().includes(q) ||
        (d.physical_location || "").toLowerCase().includes(q) ||
        d.uploaded_by.toLowerCase().includes(q) ||
        entityLabel.includes(q)
      );
    });
  }, [documents, search, buyerMap, supplierMap]);

  const folders = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        rawKey: string;
        docCategory: DocumentCategory;
        label: string;
        docs: DocumentRecord[];
      }
    >();
    for (const d of filteredDocs) {
      let rawKey = "__general__";
      let label = d.category === "my_document" ? "My Documents" : "General";
      if (d.category === "supplier") {
        rawKey = d.supplier_id || "__unassigned__";
        label = d.supplier_id
          ? supplierMap.get(d.supplier_id) || d.supplier_id
          : "Unassigned";
      } else if (d.category === "buyer") {
        rawKey = d.buyer_id || "__unassigned__";
        label =
          d.buyer_id === "ALL"
            ? "All Buyers"
            : d.buyer_id
              ? buyerMap.get(d.buyer_id) || d.buyer_id
              : "Unassigned";
      } else if (d.category === "personal") {
        rawKey = (d.staff_name || "").trim() || "__unassigned__";
        label = (d.staff_name || "").trim() || "Unassigned";
      } else if ((d.physical_location || "").trim()) {
        rawKey = (d.physical_location || "").trim();
        label = rawKey;
      }
      const key = `${d.category}:${rawKey}`;
      const existing = map.get(key);
      if (existing) {
        existing.docs.push(d);
      } else {
        map.set(key, { key, rawKey, docCategory: d.category, label, docs: [d] });
      }
    }
    return Array.from(map.values()).sort((a, b) =>
      a.label.localeCompare(b.label)
    );
  }, [filteredDocs, buyerMap, supplierMap]);

  const activeFolder = useMemo(
    () =>
      activeFolderKey
        ? folders.find((f) => f.key === activeFolderKey) || null
        : null,
    [folders, activeFolderKey]
  );

  const displayedDocs = useMemo(
    () => (viewMode === "folder" && activeFolderKey ? activeFolder?.docs || [] : filteredDocs),
    [viewMode, activeFolderKey, activeFolder, filteredDocs]
  );

  const uploadCategory: DocumentCategory =
    category === "all" ? activeFolder?.docCategory || "company" : category;

  const openUploadModal = () => {
    setUploadFiles([]);
    setIsDragging(false);
    setFileName("");
    setDescription("");
    setPhysicalLocation("");
    const rawKey = activeFolder?.rawKey || null;
    setBuyerId(
      uploadCategory === "buyer"
        ? rawKey && rawKey !== "__unassigned__"
          ? rawKey
          : "ALL"
        : null
    );
    setSupplierId(
      uploadCategory === "supplier" && rawKey && rawKey !== "__unassigned__"
        ? rawKey
        : null
    );
    setStaffName(
      uploadCategory === "personal" && rawKey && rawKey !== "__unassigned__"
        ? rawKey
        : ""
    );
    setAllowedRoles([]);
    setAllowedUserIds([]);
    setUploadOpen(true);
  };

  const openEditModal = (doc: DocumentRecord) => {
    setEditingDoc(doc);
    setFileName(doc.file_name);
    setDescription(doc.description);
    setPhysicalLocation(doc.physical_location || "");
    setBuyerId(doc.buyer_id);
    setSupplierId(doc.supplier_id);
    setStaffName(doc.staff_name || "");
    setAllowedRoles(Array.isArray(doc.allowed_roles) ? doc.allowed_roles : []);
    setAllowedUserIds(
      Array.isArray(doc.allowed_user_ids) ? doc.allowed_user_ids : []
    );
  };

  const handleOpenPdf = async (doc: DocumentRecord) => {
    setOpeningId(doc.id);
    try {
      const url = await fetchDocumentPdfBlobUrl(doc.id);
      const lower = (doc.file_name || "").toLowerCase();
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
        a.download = doc.file_name || "document";
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        return;
      }
      if (pdfViewer?.url) URL.revokeObjectURL(pdfViewer.url);
      setPdfViewer({ title: doc.file_name, url });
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

  const uploadMutation = useMutation({
    mutationFn: async () => {
      if (uploadFiles.length === 0) throw new Error("Please drop or select at least one file.");
      if (uploadCategory === "buyer" && !buyerId) throw new Error("Please select a Buyer.");
      if (uploadCategory === "supplier" && !supplierId) throw new Error("Please select a Supplier.");
      const results = [];
      for (const file of uploadFiles) {
        const resolvedName =
          uploadFiles.length === 1 && fileName.trim() ? fileName.trim() : file.name;
        if (file.size > 20 * 1024 * 1024) {
          results.push(
            await uploadDocumentMultipart({
              file,
              category: uploadCategory,
              file_name: resolvedName,
              description: description.trim(),
              physical_location: physicalLocation.trim(),
              buyer_id: uploadCategory === "buyer" ? buyerId : null,
              supplier_id: uploadCategory === "supplier" ? supplierId : null,
              staff_name: uploadCategory === "personal" ? staffName.trim() || null : null,
              allowed_roles: allowedRoles,
              allowed_user_ids: allowedUserIds,
            })
          );
          continue;
        }
        const formData = new FormData();
        formData.append("file", file);
        formData.append("category", uploadCategory);
        formData.append("file_name", resolvedName);
        if (description.trim()) {
          formData.append("description", description.trim());
        }
        if (physicalLocation.trim()) {
          formData.append("physical_location", physicalLocation.trim());
        }
        if (uploadCategory === "buyer" && buyerId) formData.append("buyer_id", buyerId);
        if (uploadCategory === "supplier" && supplierId) {
          formData.append("supplier_id", supplierId);
        }
        if (uploadCategory === "personal" && staffName.trim()) {
          formData.append("staff_name", staffName.trim());
        }
        formData.append("allowed_roles", JSON.stringify(allowedRoles));
        formData.append("allowed_user_ids", JSON.stringify(allowedUserIds));
        results.push(await uploadDocument(formData));
      }
      return results;
    },
    onSuccess: (results) => {
      queryClient.invalidateQueries({ queryKey: ["documents", category] });
      setUploadOpen(false);
      notifications.show({
        color: "green",
        title: "Uploaded",
        message: `${results.length} file${results.length === 1 ? "" : "s"} uploaded and saved.`,
      });
    },
    onError: (err: Error) => {
      notifications.show({
        color: "red",
        title: "Upload Failed",
        message: err.message,
      });
    },
  });

  const editMutation = useMutation({
    mutationFn: async () => {
      if (!editingDoc) return;
      if (!fileName.trim()) throw new Error("File name is required.");
      return updateDocument(editingDoc.id, {
        file_name: fileName.trim(),
        description: description.trim(),
        physical_location: physicalLocation.trim(),
        buyer_id: editingDoc.category === "buyer" ? buyerId : null,
        supplier_id: editingDoc.category === "supplier" ? supplierId : null,
        staff_name: editingDoc.category === "personal" ? staffName.trim() || null : null,
        allowed_roles: allowedRoles,
        allowed_user_ids: allowedUserIds,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["documents", category] });
      setEditingDoc(null);
      notifications.show({
        color: "green",
        title: "Document Updated",
        message: "Document details saved.",
      });
    },
    onError: (err: Error) => {
      notifications.show({
        color: "red",
        title: "Update Failed",
        message: err.message,
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteDocument(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["documents", category] });
      setDeleteTarget(null);
      notifications.show({
        color: "green",
        title: "Document Deleted",
        message: "Document removed from storage.",
      });
    },
    onError: (err: Error) => {
      notifications.show({
        color: "red",
        title: "Delete Failed",
        message: err.message,
      });
    },
  });

  const bulkAccessMutation = useMutation({
    mutationFn: async () => {
      if (selectedIds.length === 0) return [];
      return Promise.all(
        selectedIds.map((id) =>
          updateDocument(id, {
            allowed_roles: bulkAllowedRoles,
            allowed_user_ids: bulkAllowedUserIds,
          })
        )
      );
    },
    onSuccess: (results) => {
      queryClient.invalidateQueries({ queryKey: ["documents", category] });
      setBulkAccessOpen(false);
      setSelectionMode(false);
      setSelectedIds([]);
      notifications.show({
        color: "green",
        title: "Access Updated",
        message: `Updated access for ${results.length} document${results.length === 1 ? "" : "s"}.`,
      });
    },
    onError: (err: Error) => {
      notifications.show({
        color: "red",
        title: "Update Access Failed",
        message: err.message,
      });
    },
  });

  const allFilteredSelected =
    displayedDocs.length > 0 &&
    displayedDocs.every((doc) => selectedIds.includes(doc.id));
  const someFilteredSelected =
    displayedDocs.some((doc) => selectedIds.includes(doc.id)) &&
    !allFilteredSelected;

  const toggleSelectAll = () => {
    if (allFilteredSelected) {
      const visibleSet = new Set(displayedDocs.map((d) => d.id));
      setSelectedIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      const merged = new Set([...selectedIds, ...displayedDocs.map((d) => d.id)]);
      setSelectedIds(Array.from(merged));
    }
  };

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const openBulkAccessModal = () => {
    if (selectedIds.length === 1) {
      const single = documents.find((d) => d.id === selectedIds[0]);
      setBulkAllowedRoles(
        Array.isArray(single?.allowed_roles) ? single.allowed_roles : []
      );
      setBulkAllowedUserIds(
        Array.isArray(single?.allowed_user_ids) ? single.allowed_user_ids : []
      );
    } else {
      setBulkAllowedRoles([]);
      setBulkAllowedUserIds([]);
    }
    setBulkAccessOpen(true);
  };

  const formatAccessSummary = (doc: DocumentRecord) => {
    if (doc.category === "my_document") return "Private (Owner Only)";
    const roles = Array.isArray(doc.allowed_roles) ? doc.allowed_roles : [];
    const users = (Array.isArray(doc.allowed_user_ids) ? doc.allowed_user_ids : [])
      .map((uid) => accountMap.get(uid) || uid);
    if (roles.length === 0 && users.length === 0) return "Restricted (Admin Only)";
    return [...roles, ...users].join(", ");
  };

  return (
    <>
      <Group align="stretch" gap={0} h="100%" wrap="nowrap">
        <Paper
          withBorder
          flex={1}
          miw={0}
          h="100%"
          style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}
        >
        <Group
          px="md"
          py="sm"
          justify="space-between"
          wrap="wrap"
          gap="sm"
          style={{
            borderBottom: "1px solid var(--mantine-color-default-border)",
          }}
        >
          <Box>
            <Text size="md" fw={700}>
              Documents
            </Text>
            <Text size="xs" c="dimmed">
              {meta.subtitle}
            </Text>
          </Box>

          <Tabs
            value={category}
            onChange={(val) => {
              const next = (val as DocumentsTabKey) || "all";
              setCategory(next);
              setSearch("");
              setActiveFolderKey(null);
              setSelectionMode(false);
              setSelectedIds([]);
            }}
          >
            <Tabs.List>
              <Tabs.Tab value="all">All</Tabs.Tab>
              <Tabs.Tab value="my_document">My Document</Tabs.Tab>
              <Tabs.Tab value="company">Company</Tabs.Tab>
              <Tabs.Tab value="personal">Personal</Tabs.Tab>
              <Tabs.Tab value="buyer">Buyer</Tabs.Tab>
              <Tabs.Tab value="supplier">Supplier</Tabs.Tab>
            </Tabs.List>
          </Tabs>
        </Group>

        <Group px="md" pt="sm" justify="space-between" gap="xs" wrap="wrap">
          <Group gap="xs">
            {viewMode === "folder" && activeFolderKey && (
              <>
                <Button
                  size="sm"
                  variant="default"
                  leftSection={<IconArrowLeft size={14} />}
                  onClick={() => {
                    setActiveFolderKey(null);
                    setSelectionMode(false);
                    setSelectedIds([]);
                  }}
                >
                  Folders
                </Button>
                <Text size="sm" fw={600}>
                  {activeFolder?.label || activeFolderKey}
                </Text>
              </>
            )}
          </Group>

          <Group gap="xs" wrap="nowrap">
            <Button.Group>
              <Button
                size="sm"
                variant={viewMode === "folder" ? "filled" : "default"}
                leftSection={<IconFolder size={14} />}
                onClick={() => {
                  setViewMode("folder");
                  setActiveFolderKey(null);
                  setSelectionMode(false);
                  setSelectedIds([]);
                }}
              >
                Folder
              </Button>
              <Button
                size="sm"
                variant={viewMode === "file" ? "filled" : "default"}
                leftSection={<IconFiles size={14} />}
                onClick={() => {
                  setViewMode("file");
                  setActiveFolderKey(null);
                }}
              >
                File
              </Button>
            </Button.Group>

            <TextInput
              placeholder="Search documents..."
              leftSection={<IconSearch size={16} stroke={1.6} />}
              value={search}
              onChange={(e) => setSearch(e.currentTarget.value)}
              w={240}
            />
            {canEdit &&
              (viewMode === "file" || Boolean(activeFolderKey)) &&
              selectionMode &&
              selectedIds.length > 0 && (
                <Button
                  size="sm"
                  leftSection={<IconShieldCheck size={14} />}
                  onClick={openBulkAccessModal}
                >
                  Update Access
                </Button>
              )}
            {canEdit &&
              (viewMode === "file" || Boolean(activeFolderKey)) &&
              selectionMode && (
                <Button
                  size="sm"
                  variant="default"
                  onClick={() => {
                    setSelectionMode(false);
                    setSelectedIds([]);
                  }}
                >
                  Cancel
                </Button>
              )}
            {canEdit && (
              <SplitActionButton
                size="sm"
                label="Upload File"
                leftSection={<IconPlus size={14} />}
                onClick={openUploadModal}
              >
                {category !== "my_document" &&
                  (viewMode === "file" || Boolean(activeFolderKey)) &&
                  (selectionMode ? (
                    <Menu.Item
                      leftSection={<IconX size={14} />}
                      onClick={() => {
                        setSelectionMode(false);
                        setSelectedIds([]);
                      }}
                    >
                      Cancel Select
                    </Menu.Item>
                  ) : (
                    <Menu.Item
                      leftSection={<IconCheckbox size={14} />}
                      onClick={() => {
                        setSelectionMode(true);
                        setSelectedIds([]);
                      }}
                    >
                      Select
                    </Menu.Item>
                  ))}
                <Menu.Item
                  leftSection={<IconCloudUpload size={14} />}
                  onClick={() => setOpenDropPersisted(!openDropOpen)}
                >
                  {openDropOpen ? "Close Open Drop" : "Open Drop"}
                </Menu.Item>
              </SplitActionButton>
            )}
          </Group>
        </Group>

        <Stack flex={1} mih={0} p="md" gap="md">
          {docsQuery.isLoading ? (
            <Paper withBorder radius="md" flex={1} mih={240}>
              <Center h="100%">
                <Loader size="sm" />
              </Center>
            </Paper>
          ) : viewMode === "folder" && !activeFolderKey ? (
            folders.length === 0 ? (
              <Paper withBorder radius="md" flex={1} mih={240}>
                <Center h="100%">
                  <Stack gap="xs" align="center">
                    <IconFolder size={28} stroke={1.5} style={{ opacity: 0.55 }} />
                    <Text size="sm" c="dimmed">
                      No Folders Found
                    </Text>
                  </Stack>
                </Center>
              </Paper>
            ) : (
              <ScrollArea flex={1}>
                <SimpleGrid cols={{ base: 2, sm: 3, md: 4, lg: 5 }} spacing="sm">
                  {folders.map((folder) => (
                    <UnstyledButton
                      key={folder.key}
                      onClick={() => {
                        setActiveFolderKey(folder.key);
                        setSelectionMode(false);
                        setSelectedIds([]);
                      }}
                    >
                      <Paper
                        withBorder
                        radius="md"
                        p="md"
                        style={{ cursor: "pointer" }}
                      >
                        <Group gap="sm" wrap="nowrap">
                          <IconFolder
                            size={28}
                            stroke={1.6}
                            style={{ flexShrink: 0 }}
                          />
                          <Box style={{ minWidth: 0 }}>
                            <Text size="sm" fw={600} truncate>
                              {folder.label}
                            </Text>
                            <Text size="xs" c="dimmed">
                              {folder.docs.length}{" "}
                              {folder.docs.length === 1 ? "file" : "files"}
                            </Text>
                          </Box>
                        </Group>
                      </Paper>
                    </UnstyledButton>
                  ))}
                </SimpleGrid>
              </ScrollArea>
            )
          ) : displayedDocs.length === 0 ? (
            <Paper withBorder radius="md" flex={1} mih={240}>
              <Center h="100%">
                <Stack gap="xs" align="center">
                  <IconFiles size={28} stroke={1.5} style={{ opacity: 0.55 }} />
                  <Text size="sm" c="dimmed">
                    No Documents Found
                  </Text>
                </Stack>
              </Center>
            </Paper>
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
                    {selectionMode && (
                      <Table.Th w={40}>
                        <Checkbox
                          size="xs"
                          checked={allFilteredSelected}
                          indeterminate={someFilteredSelected}
                          onChange={toggleSelectAll}
                          aria-label="Select all documents"
                        />
                      </Table.Th>
                    )}
                    <Table.Th w={210}>File Name</Table.Th>
                    <Table.Th>Description</Table.Th>
                    <Table.Th w={165}>Physical Copy</Table.Th>
                    {category === "buyer" && <Table.Th w={170}>Buyer</Table.Th>}
                    {category === "supplier" && (
                      <Table.Th w={180}>Supplier</Table.Th>
                    )}
                    {category === "personal" && (
                      <Table.Th w={160}>Staff</Table.Th>
                    )}
                    <Table.Th w={155}>Access</Table.Th>
                    <Table.Th w={145}>Upload Timestamp</Table.Th>
                    <Table.Th w={130}>Action</Table.Th>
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
                    {displayedDocs.map((doc) => (
                      <Table.Tr key={doc.id}>
                        {selectionMode && (
                          <Table.Td w={40}>
                            <Checkbox
                              size="xs"
                              checked={selectedIds.includes(doc.id)}
                              onChange={() => toggleSelectOne(doc.id)}
                              aria-label={`Select ${doc.file_name}`}
                            />
                          </Table.Td>
                        )}
                        <Table.Td w={210}>
                          <Text size="xs" fw={600} truncate>
                            {doc.file_name}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs" c="dimmed" truncate>
                            {doc.description || "-"}
                          </Text>
                        </Table.Td>
                        <Table.Td w={165}>
                          <Text size="xs" truncate>
                            {doc.physical_location || "-"}
                          </Text>
                        </Table.Td>
                        {category === "buyer" && (
                          <Table.Td w={170}>
                            <Text size="xs" truncate>
                              {doc.buyer_id === "ALL"
                                ? "All Buyers"
                                : buyerMap.get(doc.buyer_id || "") || "-"}
                            </Text>
                          </Table.Td>
                        )}
                        {category === "supplier" && (
                          <Table.Td w={180}>
                            <Text size="xs" truncate>
                              {supplierMap.get(doc.supplier_id || "") || "-"}
                            </Text>
                          </Table.Td>
                        )}
                        {category === "personal" && (
                          <Table.Td w={160}>
                            <Text size="xs" truncate>
                              {doc.staff_name || "-"}
                            </Text>
                          </Table.Td>
                        )}
                        <Table.Td w={155}>
                          <Text size="xs" c="dimmed" truncate>
                            {formatAccessSummary(doc)}
                          </Text>
                        </Table.Td>
                        <Table.Td w={145}>
                          <Text size="xs">{formatDateTime(doc.created_at)}</Text>
                        </Table.Td>
                        <Table.Td w={130}>
                          <SplitActionButton
                            label="Open"
                            loading={openingId === doc.id}
                            onClick={() => void handleOpenPdf(doc)}
                          >
                            {canEdit && (
                              <>
                                {!doc.is_locked && (
                                  <Menu.Item
                                    leftSection={<IconEdit size={14} />}
                                    onClick={() => openEditModal(doc)}
                                  >
                                    Edit
                                  </Menu.Item>
                                )}
                                <Menu.Item
                                  color="red"
                                  leftSection={<IconTrash size={14} />}
                                  onClick={() => setDeleteTarget(doc)}
                                >
                                  Delete
                                </Menu.Item>
                              </>
                            )}
                          </SplitActionButton>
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

      <Box
        style={{
          width: openDropOpen ? 360 : 0,
          marginLeft: openDropOpen ? 16 : 0,
          opacity: openDropOpen ? 1 : 0,
          overflow: "hidden",
          flexShrink: 0,
          height: "100%",
          transition:
            "width 280ms ease-in-out, margin-left 280ms ease-in-out, opacity 220ms ease-in-out",
          pointerEvents: openDropOpen ? "auto" : "none",
        }}
      >
        <OpenDropPanel
          active={openDropOpen}
          onClose={() => setOpenDropPersisted(false)}
          buyerSelectData={buyerSelectData}
          supplierSelectData={supplierSelectData}
          staffTagOptions={staffTagOptions}
          onAssigned={() =>
            queryClient.invalidateQueries({ queryKey: ["documents"] })
          }
          onPreviewFile={(title, url) => {
            if (pdfViewer?.url) URL.revokeObjectURL(pdfViewer.url);
            setPdfViewer({ title, url });
          }}
        />
      </Box>
      </Group>

      {/* Upload File Modal */}
      <Modal
        opened={uploadOpen}
        onClose={() => {
          if (!uploadMutation.isPending) setUploadOpen(false);
        }}
        title={`Upload File — ${meta.title}`}
        centered
        size="md"
      >
        <Stack gap="sm">
          {uploadCategory === "buyer" && (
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

          {uploadCategory === "supplier" && (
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

          {uploadCategory === "personal" && (
            <TextInput
              label="Staff Name"
              placeholder="e.g. Sarah Tan"
              value={staffName}
              onChange={(e) => setStaffName(e.currentTarget.value)}
            />
          )}

          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".pdf,.doc,.docx,.xls,.xlsx,.csv,.ppt,.pptx,.txt,.png,.jpg,.jpeg,.webp"
            style={{ display: "none" }}
            onChange={(e) => {
              const picked = Array.from(e.currentTarget.files || []);
              if (picked.length > 0) {
                setUploadFiles(picked);
                if (picked.length === 1) setFileName(picked[0].name);
                else setFileName("");
              }
              e.currentTarget.value = "";
            }}
          />

          <Box
            p="md"
            style={{
              border: `1.5px dashed ${
                isDragging
                  ? "var(--mantine-primary-color-filled)"
                  : "var(--mantine-color-default-border)"
              }`,
              borderRadius: "var(--mantine-radius-default)",
              backgroundColor: isDragging ? "var(--mantine-color-default-hover)" : undefined,
              cursor: "pointer",
              textAlign: "center",
            }}
            onClick={() => fileInputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setIsDragging(true);
            }}
            onDragLeave={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setIsDragging(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setIsDragging(false);
              const dropped = Array.from(e.dataTransfer.files || []);
              if (dropped.length > 0) {
                setUploadFiles(dropped);
                if (dropped.length === 1) setFileName(dropped[0].name);
                else setFileName("");
              }
            }}
          >
            <Stack gap={4} align="center">
              <IconUpload size={22} stroke={1.6} />
              <Text size="xs" fw={600}>
                Drag &amp; drop files here, or click to browse
              </Text>
              <Text fz={11} c="dimmed">
                PDF, Word (.doc/.docx), Excel (.xls/.xlsx/.csv), PowerPoint, TXT, Images (max 500 MB each)
              </Text>
            </Stack>
          </Box>

          {uploadFiles.length > 0 && (
            <Stack gap={4}>
              {uploadFiles.map((f, idx) => (
                <Group
                  key={`${f.name}-${idx}`}
                  justify="space-between"
                  px="xs"
                  py={4}
                  style={{
                    border: "1px solid var(--mantine-color-default-border)",
                    borderRadius: "var(--mantine-radius-sm)",
                  }}
                >
                  <Text size="xs" truncate flex={1}>
                    {f.name} ({(f.size / 1024 / 1024).toFixed(2)} MB)
                  </Text>
                  <Button
                    size="compact-xs"
                    variant="subtle"
                    color="red"
                    onClick={() => {
                      const next = uploadFiles.filter((_, i) => i !== idx);
                      setUploadFiles(next);
                      if (next.length === 1) setFileName(next[0].name);
                      else if (next.length === 0) setFileName("");
                    }}
                  >
                    Remove
                  </Button>
                </Group>
              ))}
            </Stack>
          )}

          {uploadFiles.length <= 1 && (
            <TextInput
              label="File Name"
              placeholder="Auto-filled from file"
              value={fileName}
              onChange={(e) => setFileName(e.currentTarget.value)}
            />
          )}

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

          {uploadCategory !== "my_document" && (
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
              disabled={uploadMutation.isPending}
              onClick={() => setUploadOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="xs"
              loading={uploadMutation.isPending}
              onClick={() => uploadMutation.mutate()}
            >
              Upload
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Edit Document Modal */}
      <Modal
        opened={Boolean(editingDoc)}
        onClose={() => {
          if (!editMutation.isPending) setEditingDoc(null);
        }}
        title="Edit Document"
        centered
        size="md"
      >
        <Stack gap="sm">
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

          {editingDoc?.category === "buyer" && (
            <Select
              label="Buyer"
              searchable
              data={buyerSelectData}
              value={buyerId}
              onChange={setBuyerId}
            />
          )}

          {editingDoc?.category === "supplier" && (
            <Select
              label="Supplier"
              searchable
              data={supplierSelectData}
              value={supplierId}
              onChange={setSupplierId}
            />
          )}

          {editingDoc?.category === "personal" && (
            <TextInput
              label="Staff Name"
              value={staffName}
              onChange={(e) => setStaffName(e.currentTarget.value)}
            />
          )}

          {editingDoc?.category !== "my_document" && (
            <>
              <MultiSelect
                label="Allowed Roles"
                placeholder="Pick roles..."
                data={ROLE_OPTIONS}
                value={allowedRoles}
                onChange={setAllowedRoles}
                searchable
                clearable
              />

              <MultiSelect
                label="Allowed Staff"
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
              disabled={editMutation.isPending}
              onClick={() => setEditingDoc(null)}
            >
              Cancel
            </Button>
            <Button
              size="xs"
              loading={editMutation.isPending}
              onClick={() => editMutation.mutate()}
            >
              Save Changes
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Delete Confirm Modal */}
      <Modal
        opened={Boolean(deleteTarget)}
        onClose={() => {
          if (!deleteMutation.isPending) setDeleteTarget(null);
        }}
        title="Delete Document"
        centered
        size="sm"
      >
        <Stack gap="md">
          <Text size="sm">
            Delete <strong>{deleteTarget?.file_name}</strong>? This permanently
            removes the PDF file.
          </Text>
          <Group justify="flex-end">
            <Button
              variant="default"
              size="xs"
              disabled={deleteMutation.isPending}
              onClick={() => setDeleteTarget(null)}
            >
              Cancel
            </Button>
            <Button
              color="red"
              size="xs"
              loading={deleteMutation.isPending}
              onClick={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
            >
              Delete
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Bulk Update Access Modal */}
      <Modal
        opened={bulkAccessOpen}
        onClose={() => {
          if (!bulkAccessMutation.isPending) setBulkAccessOpen(false);
        }}
        title="Update Access"
        centered
        size="md"
      >
        <Stack gap="sm">
          <Text size="xs" c="dimmed">
            Updating access for {selectedIds.length} selected document
            {selectedIds.length === 1 ? "" : "s"}.
          </Text>

          <MultiSelect
            label="Allowed Roles (empty = Admin/Director only)"
            placeholder="Pick roles..."
            data={ROLE_OPTIONS}
            value={bulkAllowedRoles}
            onChange={setBulkAllowedRoles}
            searchable
            clearable
          />

          <MultiSelect
            label="Allowed Staff (empty = Admin/Director only)"
            placeholder="Search staff name..."
            data={staffTagOptions}
            value={bulkAllowedUserIds}
            onChange={setBulkAllowedUserIds}
            searchable
            clearable
          />

          <Group justify="flex-end" mt="xs">
            <Button
              variant="default"
              size="xs"
              disabled={bulkAccessMutation.isPending}
              onClick={() => setBulkAccessOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="xs"
              loading={bulkAccessMutation.isPending}
              onClick={() => bulkAccessMutation.mutate()}
            >
              Save Changes
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* PDF Blob Viewer Modal */}
      <PdfModule
        opened={Boolean(pdfViewer)}
        onClose={() => {
          if (pdfViewer?.url) URL.revokeObjectURL(pdfViewer.url);
          setPdfViewer(null);
        }}
        title={pdfViewer?.title || "Document"}
        pdfUrl={pdfViewer?.url}
      />
    </>
  );
}

export function DocumentsPage() {
  return <DocumentsCategoryPage initialCategory="all" />;
}
export function CompanyDocumentsPage() {
  return <DocumentsCategoryPage initialCategory="company" />;
}
export function PersonalDocumentsPage() {
  return <DocumentsCategoryPage initialCategory="personal" />;
}
export function BuyerDocumentsPage() {
  return <DocumentsCategoryPage initialCategory="buyer" />;
}
export function SupplierDocumentsPage() {
  return <DocumentsCategoryPage initialCategory="supplier" />;
}
