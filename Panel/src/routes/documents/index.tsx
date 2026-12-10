import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  IconChevronDown,
  IconEdit,
  IconFiles,
  IconPlus,
  IconSearch,
  IconTrash,
  IconUpload,
} from "@tabler/icons-react";
import {
  ActionIcon,
  Box,
  Button,
  Center,
  FileInput,
  Group,
  Loader,
  Menu,
  Modal,
  MultiSelect,
  Paper,
  ScrollArea,
  Select,
  Stack,
  Table,
  Text,
  Textarea,
  TextInput,
  notifications,
} from "@/ui";
import {
  deleteDocument,
  fetchAuthAccounts,
  fetchBuyers,
  fetchDocumentPdfBlobUrl,
  fetchDocuments,
  fetchSuppliers,
  updateDocument,
  uploadDocument,
  type DocumentCategory,
  type DocumentRecord,
} from "@/lib/api";
import { getPagePermission, getStoredUser } from "@/lib/session";
import { formatDateDMY } from "@/lib/b2bPdf";

const CATEGORY_META: Record<
  DocumentCategory,
  { title: string; subtitle: string; path: string }
> = {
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
    subtitle: "Payment receipts, fee vouchers, and buyer PDFs synced to the B2B Portal.",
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

function DocumentsCategoryPage({ category }: { category: DocumentCategory }) {
  const queryClient = useQueryClient();
  const meta = CATEGORY_META[category];
  const user = getStoredUser();
  const perm = getPagePermission(user, meta.path);
  const canEdit = perm === "edit";

  const [search, setSearch] = useState("");
  const [uploadOpen, setUploadOpen] = useState(false);
  const [editingDoc, setEditingDoc] = useState<DocumentRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DocumentRecord | null>(null);
  const [pdfViewer, setPdfViewer] = useState<{
    title: string;
    url: string;
  } | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);

  // Form states (shared for Upload & Edit)
  const [pdfFile, setPdfFile] = useState<File | null>(null);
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
    enabled: category === "buyer",
  });

  const suppliersQuery = useQuery({
    queryKey: ["suppliers"],
    queryFn: fetchSuppliers,
    enabled: category === "supplier",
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
        category === "buyer"
          ? d.buyer_id === "ALL"
            ? "all buyers"
            : (buyerMap.get(d.buyer_id || "") || "").toLowerCase()
          : category === "supplier"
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
  }, [documents, search, category, buyerMap, supplierMap]);

  const openUploadModal = () => {
    setPdfFile(null);
    setFileName("");
    setDescription("");
    setPhysicalLocation("");
    setBuyerId(category === "buyer" ? "ALL" : null);
    setSupplierId(null);
    setStaffName("");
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
      if (pdfViewer?.url) URL.revokeObjectURL(pdfViewer.url);
      const url = await fetchDocumentPdfBlobUrl(doc.id);
      setPdfViewer({ title: doc.file_name, url });
    } catch (err) {
      notifications.show({
        color: "red",
        title: "Cannot Open PDF",
        message: err instanceof Error ? err.message : "Failed to load PDF.",
      });
    } finally {
      setOpeningId(null);
    }
  };

  const uploadMutation = useMutation({
    mutationFn: async () => {
      if (!pdfFile) throw new Error("Please select a PDF file.");
      if (!fileName.trim()) throw new Error("File name is required.");
      if (!description.trim()) throw new Error("Description is required.");
      const formData = new FormData();
      formData.append("file", pdfFile);
      formData.append("category", category);
      formData.append("file_name", fileName.trim());
      formData.append("description", description.trim());
      if (physicalLocation.trim()) {
        formData.append("physical_location", physicalLocation.trim());
      }
      if (category === "buyer" && buyerId) formData.append("buyer_id", buyerId);
      if (category === "supplier" && supplierId) {
        formData.append("supplier_id", supplierId);
      }
      if (category === "personal" && staffName.trim()) {
        formData.append("staff_name", staffName.trim());
      }
      formData.append("allowed_roles", JSON.stringify(allowedRoles));
      formData.append("allowed_user_ids", JSON.stringify(allowedUserIds));
      return uploadDocument(formData);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["documents", category] });
      setUploadOpen(false);
      notifications.show({
        color: "green",
        title: "Document Uploaded",
        message: "PDF uploaded and saved.",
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
      if (!description.trim()) throw new Error("Description is required.");
      return updateDocument(editingDoc.id, {
        file_name: fileName.trim(),
        description: description.trim(),
        physical_location: physicalLocation.trim(),
        buyer_id: category === "buyer" ? buyerId : null,
        supplier_id: category === "supplier" ? supplierId : null,
        staff_name: category === "personal" ? staffName.trim() || null : null,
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

  const formatAccessSummary = (doc: DocumentRecord) => {
    const roles = Array.isArray(doc.allowed_roles) ? doc.allowed_roles : [];
    const users = (Array.isArray(doc.allowed_user_ids) ? doc.allowed_user_ids : [])
      .map((uid) => accountMap.get(uid) || uid);
    if (roles.length === 0 && users.length === 0) return "All Permitted";
    return [...roles, ...users].join(", ");
  };

  return (
    <>
      <Paper
        withBorder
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
              {meta.title}
            </Text>
            <Text size="xs" c="dimmed">
              {meta.subtitle}
            </Text>
          </Box>

          <Group gap="xs" wrap="nowrap">
            <TextInput
              placeholder="Search documents..."
              leftSection={<IconSearch size={16} stroke={1.6} />}
              value={search}
              onChange={(e) => setSearch(e.currentTarget.value)}
              w={240}
            />
            {canEdit && (
              <Button
                size="xs"
                leftSection={<IconPlus size={14} />}
                onClick={openUploadModal}
              >
                Upload PDF
              </Button>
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
          ) : filteredDocs.length === 0 ? (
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
                    {filteredDocs.map((doc) => (
                      <Table.Tr key={doc.id}>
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
                          <Group gap={0} wrap="nowrap">
                            <Button
                              size="xs"
                              variant="default"
                              loading={openingId === doc.id}
                              onClick={() => void handleOpenPdf(doc)}
                              style={
                                canEdit
                                  ? {
                                      borderTopRightRadius: 0,
                                      borderBottomRightRadius: 0,
                                    }
                                  : undefined
                              }
                            >
                              Open
                            </Button>
                            {canEdit && (
                              <Menu position="bottom-end" withinPortal>
                                <Menu.Target>
                                  <ActionIcon
                                    size={30}
                                    variant="default"
                                    aria-label="Document actions"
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
                                    onClick={() => openEditModal(doc)}
                                  >
                                    Edit
                                  </Menu.Item>
                                  <Menu.Item
                                    color="red"
                                    leftSection={<IconTrash size={14} />}
                                    onClick={() => setDeleteTarget(doc)}
                                  >
                                    Delete
                                  </Menu.Item>
                                </Menu.Dropdown>
                              </Menu>
                            )}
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

      {/* Upload PDF Modal */}
      <Modal
        opened={uploadOpen}
        onClose={() => {
          if (!uploadMutation.isPending) setUploadOpen(false);
        }}
        title={`Upload PDF — ${meta.title}`}
        centered
        size="md"
      >
        <Stack gap="sm">
          <FileInput
            label="PDF File"
            placeholder="Select PDF file (max 25 MB)"
            accept="application/pdf"
            leftSection={<IconUpload size={14} />}
            required
            value={pdfFile}
            onChange={(file) => {
              setPdfFile(file);
              if (file) {
                setFileName(file.name.replace(/\.pdf$/i, "") + ".pdf");
              }
            }}
          />

          <TextInput
            label="File Name"
            placeholder="Enter document name"
            required
            value={fileName}
            onChange={(e) => setFileName(e.currentTarget.value)}
          />

          <Textarea
            label="Description"
            placeholder="Explain what this document is about..."
            required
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

          {category === "buyer" && (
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

          {category === "supplier" && (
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

          {category === "personal" && (
            <TextInput
              label="Staff Name"
              placeholder="e.g. Sarah Tan"
              value={staffName}
              onChange={(e) => setStaffName(e.currentTarget.value)}
            />
          )}

          <MultiSelect
            label="Allowed Roles (leave empty for all permitted)"
            placeholder="Pick roles..."
            data={ROLE_OPTIONS}
            value={allowedRoles}
            onChange={setAllowedRoles}
            searchable
            clearable
          />

          <MultiSelect
            label="Allowed Staff (leave empty for all permitted)"
            placeholder="Search staff name..."
            data={staffTagOptions}
            value={allowedUserIds}
            onChange={setAllowedUserIds}
            searchable
            clearable
          />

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
            label="Description"
            required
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

          {category === "buyer" && (
            <Select
              label="Buyer"
              searchable
              data={buyerSelectData}
              value={buyerId}
              onChange={setBuyerId}
            />
          )}

          {category === "supplier" && (
            <Select
              label="Supplier"
              searchable
              data={supplierSelectData}
              value={supplierId}
              onChange={setSupplierId}
            />
          )}

          {category === "personal" && (
            <TextInput
              label="Staff Name"
              value={staffName}
              onChange={(e) => setStaffName(e.currentTarget.value)}
            />
          )}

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

      {/* PDF Blob Viewer Modal */}
      <Modal
        opened={Boolean(pdfViewer)}
        onClose={() => {
          if (pdfViewer?.url) URL.revokeObjectURL(pdfViewer.url);
          setPdfViewer(null);
        }}
        title={pdfViewer?.title || "Document"}
        size="xl"
        centered
        padding={0}
        styles={{
          content: { overflow: "hidden" },
          header: {
            borderBottom: "1px solid var(--mantine-color-default-border)",
            padding: "10px 16px",
          },
          body: {
            padding: 0,
            height: "80vh",
            overflow: "hidden",
          },
        }}
      >
        {pdfViewer && (
          <iframe
            src={pdfViewer.url}
            title={pdfViewer.title}
            style={{
              width: "100%",
              height: "100%",
              border: 0,
              display: "block",
            }}
          />
        )}
      </Modal>
    </>
  );
}

export function CompanyDocumentsPage() {
  return <DocumentsCategoryPage category="company" />;
}
export function PersonalDocumentsPage() {
  return <DocumentsCategoryPage category="personal" />;
}
export function BuyerDocumentsPage() {
  return <DocumentsCategoryPage category="buyer" />;
}
export function SupplierDocumentsPage() {
  return <DocumentsCategoryPage category="supplier" />;
}
