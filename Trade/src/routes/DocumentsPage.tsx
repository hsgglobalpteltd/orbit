import { useEffect, useMemo, useState } from "react";
import {
  Anchor,
  Box,
  Button,
  Center,
  Group,
  Loader,
  Paper,
  ScrollArea,
  Stack,
  Table,
  Text,
  TextInput,
} from "@mantine/core";
import { IconFileText, IconSearch } from "@tabler/icons-react";
import { PdfModule } from "../../../shared/components/PdfModule";
import { PageContainer as PageShell } from "../../../shared/components/PageContainer";
import {
  type PortalDocumentRecord,
  type VerifiedBuyerSession,
  fetchPortalDocumentBlobUrl,
  fetchPortalDocuments,
} from "../api";

function formatDmy(value?: number | string | null): string {
  if (value === null || value === undefined || value === "") return "-";
  const s = String(value).trim();
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(s)) return s;
  const num = Number(s);
  const d =
    /^\d{10,13}$/.test(s) && Number.isFinite(num)
      ? new Date(s.length === 10 ? num * 1000 : num)
      : new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  return `${String(d.getDate()).padStart(2, "0")}/${String(
    d.getMonth() + 1
  ).padStart(2, "0")}/${d.getFullYear()}`;
}

export function DocumentsPage({
  session,
  isMobile,
}: {
  session: VerifiedBuyerSession;
  isMobile: boolean;
}) {
  const [docs, setDocs] = useState<PortalDocumentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [pdfViewer, setPdfViewer] = useState<{
    title: string;
    url: string;
  } | null>(null);

  const loadDocs = async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchPortalDocuments(
        session.buyer.id,
        session.contact.id
      );
      setDocs(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load documents.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDocs();
    const onGlobalRefresh = () => void loadDocs();
    window.addEventListener("db-refresh", onGlobalRefresh);
    return () => window.removeEventListener("db-refresh", onGlobalRefresh);
  }, [session.buyer.id, session.contact.id]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return docs;
    return docs.filter(
      (d) =>
        d.file_name.toLowerCase().includes(q) ||
        d.description.toLowerCase().includes(q)
    );
  }, [docs, search]);

  const handleOpenDoc = async (doc: PortalDocumentRecord) => {
    setOpeningId(doc.id);
    try {
      if (pdfViewer?.url) URL.revokeObjectURL(pdfViewer.url);
      const url = await fetchPortalDocumentBlobUrl(
        doc.id,
        session.buyer.id,
        session.contact.id
      );
      setPdfViewer({ title: doc.file_name, url });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to open PDF.");
    } finally {
      setOpeningId(null);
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
              {`${session.buyer.buyer_name} — Account Documents & Receipts`}
            </Text>
          </Box>

          <TextInput
            value={search}
            onChange={(e) => setSearch(e.currentTarget.value)}
            placeholder="Search documents..."
            leftSection={<IconSearch size={16} stroke={1.6} />}
            w={isMobile ? "100%" : 260}
          />
        </Group>

        <Stack flex={1} mih={0} p="md" gap="md">
          {error && (
            <Text size="xs" c="red.7" fw={600}>
              {error}
            </Text>
          )}

          {loading ? (
            <Paper withBorder radius="md" flex={1} mih={220}>
              <Center h="100%">
                <Loader size="sm" />
              </Center>
            </Paper>
          ) : filtered.length === 0 ? (
            <Paper withBorder radius="md" flex={1} mih={220}>
              <Center h="100%">
                <Stack gap="xs" align="center">
                  <IconFileText size={32} stroke={1.5} style={{ opacity: 0.55 }} />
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
                    <Table.Th w={240}>File Name</Table.Th>
                    <Table.Th>Description</Table.Th>
                    <Table.Th w={140}>Upload Date</Table.Th>
                    <Table.Th w={110} ta="right" pr={20}>
                      Action
                    </Table.Th>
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
                    {filtered.map((doc) => (
                      <Table.Tr key={doc.id}>
                        <Table.Td w={240}>
                          <Text size="xs" fw={600} truncate>
                            {doc.file_name}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs" c="dimmed" truncate>
                            {doc.description || "-"}
                          </Text>
                        </Table.Td>
                        <Table.Td w={140}>
                          <Text size="xs">{formatDmy(doc.created_at)}</Text>
                        </Table.Td>
                        <Table.Td w={110} ta="right" pr={20}>
                          <Button
                            size="xs"
                            variant="default"
                            loading={openingId === doc.id}
                            onClick={() => void handleOpenDoc(doc)}
                          >
                            Open
                          </Button>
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

      <PdfModule
        opened={Boolean(pdfViewer)}
        onClose={() => {
          if (pdfViewer?.url) URL.revokeObjectURL(pdfViewer.url);
          setPdfViewer(null);
        }}
        title={pdfViewer?.title || "Document"}
        pdfUrl={pdfViewer?.url}
        fullScreen={isMobile}
      />
    </>
  );
}

