import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  IconChevronDown,
  IconChevronRight,
  IconDownload,
  IconTrash,
  IconUpload,
} from "@tabler/icons-react";
import { Card, Collapse } from "@mantine/core";
import {
  Box,
  Button,
  Divider,
  Group,
  Loader,
  ScrollArea,
  Stack,
  Table,
  Text,
  TextInput,
  notifications,
} from "@/ui";
import { PdfModule } from "../../../../shared/components/PdfModule";
import {
  deleteCompanyStamp,
  fetchCompanyStamps,
  uploadCompanyStamp,
} from "@/lib/api";
import { removeWhiteBackgroundToPng } from "@/lib/imageBgRemove";

function formatGmt8(ts: number): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Singapore",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(ts));
}

export function CompanyStampsCard() {
  const queryClient = useQueryClient();
  const [opened, setOpened] = useState(false);
  const [stampLabel, setStampLabel] = useState("");
  const [uploading, setUploading] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<{ title: string; url: string } | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const stampsQuery = useQuery({
    queryKey: ["sign-stamp", "company-stamps"],
    queryFn: fetchCompanyStamps,
    enabled: opened,
  });

  const stamps = stampsQuery.data?.stamps || [];
  const logs = stampsQuery.data?.logs || [];

  const handleUpload = async (file: File | null) => {
    if (!file) return;
    setUploading(true);
    try {
      const label = stampLabel.trim() || `Company Stamp ${stamps.length + 1}`;
      const processed = await removeWhiteBackgroundToPng(file, label);
      URL.revokeObjectURL(processed.previewUrl);

      const fd = new FormData();
      fd.append("label", label);
      fd.append("file", processed.file);

      await uploadCompanyStamp(fd);
      setStampLabel("");
      if (fileRef.current) fileRef.current.value = "";
      queryClient.invalidateQueries({ queryKey: ["sign-stamp"] });
      notifications.show({
        color: "green",
        title: "Stamp Uploaded",
        message: `"${label}" saved with background removed.`,
      });
    } catch (err) {
      notifications.show({
        color: "red",
        title: "Upload Failed",
        message: err instanceof Error ? err.message : "Could not upload company stamp.",
      });
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteCompanyStamp(id);
      queryClient.invalidateQueries({ queryKey: ["sign-stamp"] });
      notifications.show({
        color: "green",
        title: "Stamp Removed",
        message: "Company stamp deleted.",
      });
    } catch (err) {
      notifications.show({
        color: "red",
        title: "Delete Failed",
        message: err instanceof Error ? err.message : "Could not delete company stamp.",
      });
    }
  };

  return (
    <>
      <Card withBorder radius="md" p="md" style={{ alignSelf: "start" }}>
        <Stack gap="sm">
          <Group
            justify="space-between"
            wrap="nowrap"
            style={{ cursor: "pointer" }}
            onClick={() => setOpened((v) => !v)}
          >
            <Group gap="xs" wrap="nowrap">
              {opened ? <IconChevronDown size={16} /> : <IconChevronRight size={16} />}
              <Box>
                <Text size="sm" fw={600}>
                  Company Stamps
                </Text>
                <Text size="xs" c="dimmed">
                  Upload up to 5 company stamps (Manager &amp; above) and view stamp usage logs.
                </Text>
              </Box>
            </Group>
          </Group>

          <Collapse expanded={opened}>
            <Stack gap="md" pt="xs">
              <Divider />
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                style={{ display: "none" }}
                onChange={(e) => {
                  const f = e.currentTarget.files?.[0] || null;
                  void handleUpload(f);
                }}
              />

              <Group gap="xs" align="flex-end">
                <TextInput
                  size="xs"
                  label={`Stamp Label (${stamps.length} / 5)`}
                  placeholder="e.g. HSG Official Stamp"
                  value={stampLabel}
                  onChange={(e) => setStampLabel(e.currentTarget.value)}
                  w={220}
                  disabled={stamps.length >= 5 || uploading}
                />
                <Button
                  size="xs"
                  leftSection={<IconUpload size={14} />}
                  loading={uploading}
                  disabled={stamps.length >= 5}
                  onClick={() => fileRef.current?.click()}
                >
                  Upload Stamp
                </Button>
              </Group>

              {stampsQuery.isLoading ? (
                <Group justify="center" p="md">
                  <Loader size="xs" />
                </Group>
              ) : stamps.length === 0 ? (
                <Text size="xs" c="dimmed">
                  No company stamps uploaded yet.
                </Text>
              ) : (
                <Stack gap="xs">
                  {stamps.map((st) => (
                    <Group
                      key={st.id}
                      justify="space-between"
                      p="xs"
                      style={{
                        border: "1px solid var(--mantine-color-default-border)",
                        borderRadius: "var(--mantine-radius-sm)",
                      }}
                    >
                      <Group gap="sm">
                        <Box
                          p={4}
                          style={{
                            width: 72,
                            height: 44,
                            backgroundColor: "#ffffff",
                            border: "1px solid var(--mantine-color-default-border)",
                            borderRadius: 4,
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                          }}
                        >
                          <img
                            src={st.image_url}
                            alt={st.label}
                            style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain" }}
                          />
                        </Box>
                        <Box>
                          <Text size="xs" fw={600}>
                            {st.label}
                          </Text>
                          <Text size="11px" c="dimmed">
                            Uploaded by {st.uploaded_by}
                          </Text>
                        </Box>
                      </Group>
                      <Button
                        size="xs"
                        variant="subtle"
                        color="red"
                        leftSection={<IconTrash size={13} />}
                        onClick={() => void handleDelete(st.id)}
                      >
                        Delete
                      </Button>
                    </Group>
                  ))}
                </Stack>
              )}

              <Divider />
              <Stack gap="xs">
                <Text size="xs" fw={600}>
                  Company Stamp Usage Logs
                </Text>
                <ScrollArea mah={260}>
                  <Table striped highlightOnHover verticalSpacing="xs">
                    <Table.Thead bg="var(--mantine-color-body)">
                      <Table.Tr>
                        <Table.Th>Date</Table.Th>
                        <Table.Th>Stamp</Table.Th>
                        <Table.Th>Used By</Table.Th>
                        <Table.Th>Document</Table.Th>
                        <Table.Th ta="right">Action</Table.Th>
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {logs.length === 0 ? (
                        <Table.Tr>
                          <Table.Td colSpan={5}>
                            <Text size="xs" c="dimmed" ta="center" py="sm">
                              No stamp usage recorded yet.
                            </Text>
                          </Table.Td>
                        </Table.Tr>
                      ) : (
                        logs.map((log) => (
                          <Table.Tr key={log.id}>
                            <Table.Td>
                              <Text size="xs">{formatGmt8(log.created_at)}</Text>
                            </Table.Td>
                            <Table.Td>
                              <Text size="xs" fw={500}>
                                {log.asset_label}
                              </Text>
                            </Table.Td>
                            <Table.Td>
                              <Text size="xs">{log.used_by_name}</Text>
                            </Table.Td>
                            <Table.Td>
                              <Text size="xs">{log.document_title}</Text>
                            </Table.Td>
                            <Table.Td ta="right">
                              <Button
                                size="xs"
                                variant="default"
                                leftSection={<IconDownload size={12} />}
                                onClick={() =>
                                  setPreviewDoc({
                                    title: log.document_title || "Stamped Document",
                                    url: log.file_url,
                                  })
                                }
                              >
                                Download
                              </Button>
                            </Table.Td>
                          </Table.Tr>
                        ))
                      )}
                    </Table.Tbody>
                  </Table>
                </ScrollArea>
              </Stack>
            </Stack>
          </Collapse>
        </Stack>
      </Card>

      <PdfModule
        opened={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        title={previewDoc?.title || "Stamped Document"}
        pdfUrl={previewDoc?.url}
      />
    </>
  );
}
