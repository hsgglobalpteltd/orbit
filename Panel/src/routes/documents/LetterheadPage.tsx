import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Popover } from "@mantine/core";
import { RichTextEditor } from "@mantine/tiptap";
import { Mark, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Underline from "@tiptap/extension-underline";
import TextAlign from "@tiptap/extension-text-align";
import { TableKit } from "@tiptap/extension-table";
import {
  IconCheck,
  IconChevronDown,
  IconDeviceFloppy,
  IconEye,
  IconTrash,
  IconUpload,
} from "@tabler/icons-react";
import {
  Box,
  Button,
  Divider,
  Group,
  Loader,
  Menu,
  Modal,
  Paper,
  ScrollArea,
  Select,
  Stack,
  Switch,
  Text,
  Textarea,
  TextInput,
  notifications,
} from "@/ui";
import { PdfModule } from "../../../../shared/components/PdfModule";
import {
  allocateLetterheadNumber,
  extractLetterheadPdfHtml,
  fetchNextLetterheadNumber,
  uploadDocument,
  type DocumentCategory,
} from "@/lib/api";
import { formatDateDMY } from "../../../../shared/lib/pdfGenerator";
import {
  buildLetterheadPdfBlob,
  computeSha256Hex,
  extractFileToHtml,
  type LetterheadDraft,
  type LetterheadSignatureMode,
} from "../../../../shared/lib/pdfGenerator";
import { getPagePermission, getStoredUser } from "@/lib/session";

const DRAFT_STORAGE_KEY = "orbit_panel_letterhead_draft_v1";

const FontSizeMark = Mark.create({
  name: "fontSize",
  addAttributes() {
    return {
      size: {
        default: null,
        parseHTML: (el) => {
          const raw = (el as HTMLElement).style?.fontSize || "";
          const m = raw.match(/^([\d.]+)\s*(pt|px)?$/i);
          if (!m) return null;
          const v = Number(m[1]);
          if (!Number.isFinite(v) || v <= 0) return null;
          return String(Math.round((m[2] || "pt").toLowerCase() === "px" ? v * 0.75 : v));
        },
        renderHTML: (attrs) =>
          attrs.size ? { style: `font-size: ${attrs.size}pt` } : {},
      },
    };
  },
  parseHTML() {
    return [
      {
        tag: "span[style]",
        getAttrs: (el) =>
          (el as HTMLElement).style?.fontSize ? {} : false,
      },
    ];
  },
  renderHTML({ HTMLAttributes }) {
    return ["span", HTMLAttributes, 0];
  },
});

function createEmptyDraft(): LetterheadDraft {
  return {
    docNumber: "",
    headerBoxTitle: "OFFICIAL LETTER",
    docDate: formatDateDMY(Date.now()),
    refNo: "",
    recipient: "",
    receivedName: "",
    recipientAddress: "",
    subject: "",
    confidential: false,
    signatureMode: "none",
    includeFirstPageInitial: false,
    signatoryName: "",
    signatoryRole: "",
    signatureDate: formatDateDMY(Date.now()),
    participantName: "",
    participantRole: "",
    participantDate: formatDateDMY(Date.now()),
    htmlContent: "<p>Dear Sir / Madam,</p><p><br></p><p>Write or upload your document content here.</p>",
    sourceFileName: "",
    fontSize: 12,
  };
}

function loadDraftFromStorage(): LetterheadDraft {
  try {
    const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return createEmptyDraft();
    const parsed = JSON.parse(raw) as Partial<LetterheadDraft>;
    return { ...createEmptyDraft(), ...parsed };
  } catch {
    return createEmptyDraft();
  }
}

export function LetterheadPage() {
  const queryClient = useQueryClient();
  const user = getStoredUser();
  const canEdit = getPagePermission(user, "/document/generate-letter") === "edit";

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<LetterheadDraft>(() => loadDraftFromStorage());
  const [importing, setImporting] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [pdfPreview, setPdfPreview] = useState<{
    title: string;
    url: string;
    blob: Blob;
  } | null>(null);

  const [saveOpen, setSaveOpen] = useState(false);
  const [saveCategory, setSaveCategory] = useState<DocumentCategory>("my_document");
  const [saveTitle, setSaveTitle] = useState("");
  const [saveDescription, setSaveDescription] = useState("");
  const [savingDoc, setSavingDoc] = useState(false);

  const editor = useEditor({
    extensions: [
      StarterKit,
      Underline,
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      TableKit.configure({
        table: { resizable: true },
      }),
      FontSizeMark,
    ],
    content: draft.htmlContent,
    onUpdate: ({ editor: ed }) => {
      const html = ed.getHTML();
      setDraft((prev) => ({ ...prev, htmlContent: html }));
    },
  });

  const nextNumberQuery = useQuery({
    queryKey: ["letterhead", "next-number"],
    queryFn: fetchNextLetterheadNumber,
  });

  useEffect(() => {
    try {
      localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft));
    } catch {
      // Ignore quota exceeded
    }
  }, [draft]);

  const handleFileUpload = async (file: File | null) => {
    if (!file) return;
    setImporting(true);
    try {
      let html = "";
      if (file.name.toLowerCase().endsWith(".pdf")) {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ""));
          reader.onerror = () => reject(new Error("Failed to read PDF file."));
          reader.readAsDataURL(file);
        });
        const res = await extractLetterheadPdfHtml(dataUrl);
        html = res.html;
      } else {
        html = await extractFileToHtml(file);
      }
      const baseName = file.name.replace(/\.(docx|pdf)$/i, "");
      setDraft((prev) => ({
        ...prev,
        htmlContent: html,
        sourceFileName: file.name,
        subject: prev.subject || baseName,
      }));
      editor?.commands.setContent(html);
      notifications.show({
        color: "green",
        title: "Document Imported",
        message: `Loaded content from ${file.name} into the editor.`,
      });
    } catch (err) {
      notifications.show({
        color: "red",
        title: "Import Failed",
        message: err instanceof Error ? err.message : "Could not read file.",
      });
    } finally {
      setImporting(false);
    }
  };

  const handlePreviewPdf = async () => {
    setGenerating(true);
    try {
      const blob = await buildLetterheadPdfBlob(draft, { isDraft: true });
      if (pdfPreview?.url) URL.revokeObjectURL(pdfPreview.url);
      const url = URL.createObjectURL(blob);
      setPdfPreview({
        title: `DRAFT — ${draft.subject.trim() || draft.headerBoxTitle || "Letterhead"}`,
        url,
        blob,
      });
    } catch (err) {
      notifications.show({
        color: "red",
        title: "Preview Failed",
        message: err instanceof Error ? err.message : "Could not generate PDF.",
      });
    } finally {
      setGenerating(false);
    }
  };

  const handleClear = () => {
    const fresh = createEmptyDraft();
    setDraft(fresh);
    editor?.commands.setContent(fresh.htmlContent);
    try {
      localStorage.removeItem(DRAFT_STORAGE_KEY);
    } catch {
      // ignore
    }
    if (pdfPreview?.url) {
      URL.revokeObjectURL(pdfPreview.url);
    }
    setPdfPreview(null);
    notifications.show({
      color: "gray",
      title: "Cleared",
      message: "Letterhead editor has been reset.",
    });
  };

  const openSaveModal = () => {
    const label = nextNumberQuery.data?.doc_number || "DOC-0001";
    setSaveCategory("my_document");
    setSaveTitle(
      draft.subject.trim()
        ? `${label} - ${draft.subject.trim()}.pdf`
        : `${label}.pdf`
    );
    setSaveDescription(draft.subject.trim() || draft.headerBoxTitle || "");
    setSaveOpen(true);
  };

  const handleSaveToDocuments = async () => {
    if (!saveTitle.trim()) return;
    setSavingDoc(true);
    try {
      const allocated = await allocateLetterheadNumber();
      const docNumber = allocated.doc_number;
      const publishedDraft: LetterheadDraft = { ...draft, docNumber };
      const contentHash = await computeSha256Hex(
        JSON.stringify({
          docNumber,
          headerBoxTitle: publishedDraft.headerBoxTitle,
          docDate: publishedDraft.docDate,
          refNo: publishedDraft.refNo,
          recipient: publishedDraft.recipient,
          receivedName: publishedDraft.receivedName,
          recipientAddress: publishedDraft.recipientAddress,
          subject: publishedDraft.subject,
          htmlContent: publishedDraft.htmlContent,
          signatoryName: publishedDraft.signatoryName,
          participantName: publishedDraft.participantName,
        })
      );
      const blob = await buildLetterheadPdfBlob(publishedDraft, {
        isDraft: false,
        contentHash,
      });
      const fileHash = await computeSha256Hex(await blob.arrayBuffer());
      const fileName = saveTitle.trim().toLowerCase().endsWith(".pdf")
        ? saveTitle.trim()
        : `${saveTitle.trim()}.pdf`;
      const pdfFile = new File([blob], fileName, { type: "application/pdf" });
      const fd = new FormData();
      fd.append("file", pdfFile);
      fd.append("category", saveCategory);
      fd.append("file_name", fileName);
      fd.append(
        "description",
        `${saveDescription.trim() || docNumber} (Published · ${docNumber} · SHA-256: ${fileHash.slice(0, 16)})`
      );
      fd.append("is_locked", "true");
      fd.append("file_hash", fileHash);
      fd.append("doc_number", docNumber);

      await uploadDocument(fd);
      queryClient.invalidateQueries({ queryKey: ["documents"] });
      queryClient.invalidateQueries({ queryKey: ["letterhead", "next-number"] });
      setSaveOpen(false);
      handleClear();
      notifications.show({
        color: "green",
        title: "Document Published",
        message: `${docNumber} (${fileName}) published & locked.`,
      });
    } catch (err) {
      notifications.show({
        color: "red",
        title: "Publish Failed",
        message: err instanceof Error ? err.message : "Could not publish document.",
      });
    } finally {
      setSavingDoc(false);
    }
  };

  const displayDocNo =
    draft.docNumber || nextNumberQuery.data?.doc_number || "DOC-0001";

  const [tableMenuOpen, setTableMenuOpen] = useState(false);
  const [tableHover, setTableHover] = useState<{ rows: number; cols: number }>({ rows: 3, cols: 3 });
  const activeFontSize =
    parseInt(String(editor?.getAttributes("fontSize")?.size || "12"), 10) || 12;

  const updateSelectionFontSize = (nextSize: number) => {
    if (!editor) return;
    const clamped = Math.min(36, Math.max(8, nextSize));
    if (clamped === 12) {
      editor.chain().focus().unsetMark("fontSize").run();
    } else {
      editor.chain().focus().setMark("fontSize", { size: String(clamped) }).run();
    }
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
              Letterhead
            </Text>
            <Text size="xs" c="dimmed">
              Upload .docx or .pdf, edit content in the editor, and preview or save on official HSG Global letterhead.
            </Text>
          </Box>

          <Button.Group>
            <Button
              size="sm"
              loading={generating}
              leftSection={<IconEye size={14} />}
              onClick={() => void handlePreviewPdf()}
            >
              Preview Draft
            </Button>
            <Menu position="bottom-end" withinPortal>
              <Menu.Target>
                <Button size="sm" px={8} aria-label="Preview actions">
                  <IconChevronDown size={14} stroke={1.6} />
                </Button>
              </Menu.Target>
              <Menu.Dropdown>
                {canEdit && (
                  <Menu.Item
                    leftSection={<IconDeviceFloppy size={14} />}
                    onClick={openSaveModal}
                  >
                    Publish Document
                  </Menu.Item>
                )}
                <Menu.Item
                  color="red"
                  leftSection={<IconTrash size={14} />}
                  onClick={handleClear}
                >
                  Clear
                </Menu.Item>
              </Menu.Dropdown>
            </Menu>
          </Button.Group>
        </Group>

        <Group
          flex={1}
          mih={0}
          align="stretch"
          gap={0}
          wrap="nowrap"
          style={{ overflow: "hidden" }}
        >
          {/* Left: Mantine RichTextEditor (Tiptap + Table Support) */}
          <Stack
            flex={1}
            miw={0}
            h="100%"
            gap={0}
            style={{
              borderRight: "1px solid var(--mantine-color-default-border)",
              overflow: "hidden",
            }}
          >
            <RichTextEditor
              editor={editor}
              style={{
                display: "flex",
                flexDirection: "column",
                flex: 1,
                minHeight: 0,
                border: "none",
                borderRadius: 0,
              }}
            >
              <RichTextEditor.Toolbar sticky stickyOffset={0}>
                {/* Font Size (- | 12 | +) for selected text */}
                <Group gap={2} wrap="nowrap">
                  <Button
                    size="xs"
                    h={26}
                    variant="default"
                    px={8}
                    disabled={activeFontSize <= 8}
                    onClick={() => updateSelectionFontSize(activeFontSize - 1)}
                  >
                    -
                  </Button>
                  <Text
                    size="xs"
                    fw={600}
                    w={28}
                    ta="center"
                    style={{ fontVariantNumeric: "tabular-nums" }}
                  >
                    {activeFontSize}
                  </Text>
                  <Button
                    size="xs"
                    h={26}
                    variant="default"
                    px={8}
                    disabled={activeFontSize >= 36}
                    onClick={() => updateSelectionFontSize(activeFontSize + 1)}
                  >
                    +
                  </Button>
                </Group>

                <RichTextEditor.ControlsGroup>
                  <RichTextEditor.Bold />
                  <RichTextEditor.Italic />
                  <RichTextEditor.Underline />
                </RichTextEditor.ControlsGroup>

                <RichTextEditor.ControlsGroup>
                  <RichTextEditor.AlignLeft />
                  <RichTextEditor.AlignCenter />
                  <RichTextEditor.AlignRight />
                  <RichTextEditor.AlignJustify />
                </RichTextEditor.ControlsGroup>

                <RichTextEditor.ControlsGroup>
                  <RichTextEditor.BulletList />
                  <RichTextEditor.OrderedList />
                </RichTextEditor.ControlsGroup>

                <Group gap={4} wrap="nowrap">
                  <Popover
                    opened={tableMenuOpen}
                    onChange={setTableMenuOpen}
                    position="bottom-start"
                    withArrow
                    shadow="sm"
                  >
                    <Popover.Target>
                      <Button
                        size="xs"
                        h={26}
                        variant="default"
                        onClick={() => setTableMenuOpen((o) => !o)}
                      >
                        Insert Table
                      </Button>
                    </Popover.Target>
                    <Popover.Dropdown p="xs">
                      <Stack gap={6}>
                        <Text size="xs" fw={600} ta="center">
                          {tableHover.rows} × {tableHover.cols} Table
                        </Text>
                        <Box
                          style={{
                            display: "grid",
                            gridTemplateColumns: "repeat(6, 18px)",
                            gap: 3,
                          }}
                        >
                          {Array.from({ length: 36 }).map((_, idx) => {
                            const r = Math.floor(idx / 6) + 1;
                            const c = (idx % 6) + 1;
                            const active = r <= tableHover.rows && c <= tableHover.cols;
                            return (
                              <Box
                                key={`${r}-${c}`}
                                w={18}
                                h={18}
                                style={{
                                  cursor: "pointer",
                                  borderRadius: 2,
                                  border: active
                                    ? "1px solid #1C2B1B"
                                    : "1px solid var(--mantine-color-default-border)",
                                  backgroundColor: active ? "#DCE7DC" : "transparent",
                                }}
                                onMouseEnter={() => setTableHover({ rows: r, cols: c })}
                                onClick={() => {
                                  editor
                                    ?.chain()
                                    .focus()
                                    .insertTable({
                                      rows: r,
                                      cols: c,
                                      withHeaderRow: true,
                                    })
                                    .run();
                                  setTableMenuOpen(false);
                                }}
                              />
                            );
                          })}
                        </Box>
                      </Stack>
                    </Popover.Dropdown>
                  </Popover>

                  {editor?.isActive("table") && (
                    <>
                      <Button
                        size="xs"
                        h={26}
                        variant="default"
                        onClick={() => editor.chain().focus().addRowAfter().run()}
                      >
                        + Row
                      </Button>
                      <Button
                        size="xs"
                        h={26}
                        variant="default"
                        onClick={() => editor.chain().focus().addColumnAfter().run()}
                      >
                        + Col
                      </Button>
                      <Button
                        size="xs"
                        h={26}
                        variant="default"
                        color="red"
                        onClick={() => editor.chain().focus().deleteTable().run()}
                      >
                        Delete Table
                      </Button>
                    </>
                  )}
                </Group>

                {draft.sourceFileName && (
                  <Text size="xs" c="dimmed" ml="auto">
                    Source: {draft.sourceFileName}
                  </Text>
                )}
              </RichTextEditor.Toolbar>

              <ScrollArea flex={1} p="md" bg="var(--mantine-color-default-hover)">
                <style>{`
                  .letterhead-word-sheet .ProseMirror {
                    outline: none;
                    min-height: 680px;
                  }
                  .letterhead-word-sheet .ProseMirror table {
                    border-collapse: collapse;
                    width: 100%;
                    margin: 8px 0;
                    table-layout: fixed;
                  }
                  .letterhead-word-sheet .ProseMirror th,
                  .letterhead-word-sheet .ProseMirror td {
                    border: 1px solid #cbd5e1;
                    padding: 6px 8px;
                    vertical-align: top;
                    min-width: 40px;
                  }
                  .letterhead-word-sheet .ProseMirror th {
                    background-color: #f1f5f9;
                    font-weight: 700;
                  }
                `}</style>
                <Box
                  className="letterhead-word-sheet"
                  maw={794}
                  mx="auto"
                  mih={740}
                  p="xl"
                  style={{
                    border: "1px solid var(--mantine-color-default-border)",
                    borderRadius: "var(--mantine-radius-sm)",
                    backgroundColor: "#FFFFFF",
                    color: "#111827",
                  }}
                >
                  <RichTextEditor.Content
                    style={{
                      minHeight: 680,
                      fontSize: "12pt",
                      lineHeight: 1.55,
                    }}
                  />
                </Box>
              </ScrollArea>
            </RichTextEditor>
          </Stack>

          {/* Right: Header Box, Confidential & Signature Settings */}
          <ScrollArea w={340} h="100%" p="md" style={{ flexShrink: 0 }}>
            <Stack gap="sm">
              <Group justify="space-between" align="center">
                <Text size="xs" fw={700} tt="uppercase" c="dimmed">
                  Document Tracking
                </Text>
                <Text size="xs" fw={700}>
                  {displayDocNo}
                </Text>
              </Group>
              <Text size="xs" c="dimmed">
                Preview uses DRAFT watermark. Running number ({displayDocNo}) is assigned only when you Publish Document.
              </Text>

              <input
                ref={fileInputRef}
                type="file"
                hidden
                accept=".docx,.pdf,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                onChange={(e) => {
                  const file = e.currentTarget.files?.[0] || null;
                  e.currentTarget.value = "";
                  void handleFileUpload(file);
                }}
              />
              <Box
                role="button"
                tabIndex={0}
                onClick={() => {
                  if (!importing) fileInputRef.current?.click();
                }}
                onKeyDown={(e) => {
                  if ((e.key === "Enter" || e.key === " ") && !importing) {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (!dragActive) setDragActive(true);
                }}
                onDragLeave={(e) => {
                  if (e.currentTarget.contains(e.relatedTarget as Node)) return;
                  setDragActive(false);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragActive(false);
                  if (importing) return;
                  const file = e.dataTransfer.files?.[0] || null;
                  if (!file) return;
                  if (!/\.(docx|pdf)$/i.test(file.name)) {
                    notifications.show({
                      color: "red",
                      title: "Unsupported File",
                      message: "Please drop a .docx or .pdf file.",
                    });
                    return;
                  }
                  void handleFileUpload(file);
                }}
                style={{
                  border: `1px dashed ${
                    dragActive
                      ? "var(--mantine-color-green-6)"
                      : "var(--mantine-color-default-border)"
                  }`,
                  borderRadius: "var(--mantine-radius-sm)",
                  padding: "12px",
                  textAlign: "center",
                  cursor: importing ? "wait" : "pointer",
                  backgroundColor: dragActive
                    ? "var(--mantine-color-green-light)"
                    : "transparent",
                  transition: "border-color 150ms ease, background-color 150ms ease",
                }}
              >
                <Stack gap={4} align="center">
                  {importing ? (
                    <Loader size="xs" />
                  ) : (
                    <IconUpload size={16} stroke={1.6} />
                  )}
                  <Text size="xs" fw={500}>
                    {importing
                      ? "Importing document..."
                      : "Drop DOCX or PDF here, or click to upload"}
                  </Text>
                  {draft.sourceFileName && (
                    <Text size="xs" c="dimmed" truncate maw="100%">
                      Loaded: {draft.sourceFileName}
                    </Text>
                  )}
                </Stack>
              </Box>

              <Divider my={4} />

              <Text size="xs" fw={700} tt="uppercase" c="dimmed">
                Header Box
              </Text>
              <TextInput
                label="Header Box Title"
                size="xs"
                placeholder="OFFICIAL LETTER"
                value={draft.headerBoxTitle}
                onChange={(e) => {
                  const v = e.currentTarget.value.toUpperCase();
                  setDraft((p) => ({ ...p, headerBoxTitle: v }));
                }}
              />
              <Switch
                label="Confidential Mark"
                description="Stamp CONFIDENTIAL mark and watermark"
                size="xs"
                checked={draft.confidential}
                onChange={(e) => {
                  const checked = e.currentTarget.checked;
                  setDraft((p) => ({ ...p, confidential: checked }));
                }}
              />

              <Divider my={4} />

              <Text size="xs" fw={700} tt="uppercase" c="dimmed">
                Sub Header
              </Text>
              <TextInput
                label="To (Received Name)"
                size="xs"
                placeholder="Recipient person name"
                value={draft.receivedName}
                onChange={(e) => {
                  const v = e.currentTarget.value;
                  setDraft((p) => ({ ...p, receivedName: v }));
                }}
              />
              <TextInput
                label="Company / Attention"
                size="xs"
                placeholder="Recipient company (optional)"
                value={draft.recipient}
                onChange={(e) => {
                  const v = e.currentTarget.value;
                  setDraft((p) => ({ ...p, recipient: v }));
                }}
              />
              <Textarea
                label="Address"
                size="xs"
                minRows={2}
                placeholder="Recipient address"
                value={draft.recipientAddress}
                onChange={(e) => {
                  const v = e.currentTarget.value;
                  setDraft((p) => ({ ...p, recipientAddress: v }));
                }}
              />
              <TextInput
                label="Subject"
                size="xs"
                placeholder="Document subject"
                value={draft.subject}
                onChange={(e) => {
                  const v = e.currentTarget.value;
                  setDraft((p) => ({ ...p, subject: v }));
                }}
              />
              <TextInput
                label="Date"
                size="xs"
                placeholder="dd/mm/yyyy"
                value={draft.docDate}
                onChange={(e) => {
                  const v = e.currentTarget.value;
                  setDraft((p) => ({ ...p, docDate: v }));
                }}
              />
              <TextInput
                label="Ref No."
                size="xs"
                placeholder="Optional reference"
                value={draft.refNo}
                onChange={(e) => {
                  const v = e.currentTarget.value;
                  setDraft((p) => ({ ...p, refNo: v }));
                }}
              />

              <Divider my={4} />

              <Text size="xs" fw={700} tt="uppercase" c="dimmed">
                Signature Box
              </Text>
              <Select
                label="Signature Mode"
                size="xs"
                data={[
                  { value: "none", label: "No Signature" },
                  { value: "letter", label: "Regards / Prepared Letter (1 Box)" },
                  { value: "contract", label: "Participant Contract (2 Boxes)" },
                ]}
                value={draft.signatureMode}
                onChange={(val) =>
                  setDraft((p) => ({
                    ...p,
                    signatureMode: (val as LetterheadSignatureMode) || "none",
                  }))
                }
              />
              {draft.signatureMode !== "none" && (
                <>
                  <Switch
                    label="Small Signature Box on Page 1"
                    description="Shown at bottom-right of Page 1 when document has > 1 page"
                    size="xs"
                    checked={draft.includeFirstPageInitial}
                    onChange={(e) => {
                      const checked = e.currentTarget.checked;
                      setDraft((p) => ({ ...p, includeFirstPageInitial: checked }));
                    }}
                  />
                  <TextInput
                    label="Signatory Name"
                    size="xs"
                    placeholder="Authorized Signatory"
                    value={draft.signatoryName}
                    onChange={(e) => {
                      const v = e.currentTarget.value;
                      setDraft((p) => ({ ...p, signatoryName: v }));
                    }}
                  />
                  <TextInput
                    label="Role Name"
                    size="xs"
                    placeholder="e.g. Director"
                    value={draft.signatoryRole}
                    onChange={(e) => {
                      const v = e.currentTarget.value;
                      setDraft((p) => ({ ...p, signatoryRole: v }));
                    }}
                  />
                  <TextInput
                    label="Date"
                    size="xs"
                    placeholder="dd/mm/yyyy"
                    value={draft.signatureDate}
                    onChange={(e) => {
                      const v = e.currentTarget.value;
                      setDraft((p) => ({ ...p, signatureDate: v }));
                    }}
                  />
                  {draft.signatureMode === "contract" && (
                    <>
                      <Divider my={2} label="Participant Signature" labelPosition="left" />
                      <TextInput
                        label="Participant Name"
                        size="xs"
                        placeholder="Participant full name"
                        value={draft.participantName}
                        onChange={(e) => {
                          const v = e.currentTarget.value;
                          setDraft((p) => ({ ...p, participantName: v }));
                        }}
                      />
                      <TextInput
                        label="Participant Role / Company"
                        size="xs"
                        placeholder="e.g. Manager / Company"
                        value={draft.participantRole}
                        onChange={(e) => {
                          const v = e.currentTarget.value;
                          setDraft((p) => ({ ...p, participantRole: v }));
                        }}
                      />
                      <TextInput
                        label="Participant Date"
                        size="xs"
                        placeholder="dd/mm/yyyy"
                        value={draft.participantDate}
                        onChange={(e) => {
                          const v = e.currentTarget.value;
                          setDraft((p) => ({ ...p, participantDate: v }));
                        }}
                      />
                    </>
                  )}
                </>
              )}
            </Stack>
          </ScrollArea>
        </Group>
      </Paper>

      <PdfModule
        opened={Boolean(pdfPreview)}
        onClose={() => {
          if (pdfPreview?.url) URL.revokeObjectURL(pdfPreview.url);
          setPdfPreview(null);
        }}
        title={pdfPreview?.title || "Letterhead Preview"}
        pdfUrl={pdfPreview?.url}
      />

      <Modal
        opened={saveOpen}
        onClose={() => setSaveOpen(false)}
        title="Publish Document"
        size="sm"
        centered
      >
        <Stack gap="sm">
          <Text size="xs" c="dimmed">
            Next running number: <strong>{displayDocNo}</strong>. Once published, this document is locked with a SHA-256 hash and cannot be edited.
          </Text>
          <Select
            label="Save Location (Documents)"
            data={[
              { value: "my_document", label: "My Document (Private)" },
              { value: "company", label: "Company Documents" },
              { value: "personal", label: "Personal Documents" },
              { value: "buyer", label: "Buyer Documents" },
              { value: "supplier", label: "Supplier Documents" },
            ]}
            value={saveCategory}
            onChange={(v) => setSaveCategory((v as DocumentCategory) || "my_document")}
          />
          <TextInput
            label="File Name"
            required
            value={saveTitle}
            onChange={(e) => setSaveTitle(e.currentTarget.value)}
          />
          <Textarea
            label="Description"
            minRows={2}
            value={saveDescription}
            onChange={(e) => setSaveDescription(e.currentTarget.value)}
          />
          <Group justify="flex-end" mt="xs">
            <Button
              variant="default"
              size="xs"
              onClick={() => setSaveOpen(false)}
              disabled={savingDoc}
            >
              Cancel
            </Button>
            <Button
              size="xs"
              loading={savingDoc}
              leftSection={<IconCheck size={14} />}
              onClick={() => void handleSaveToDocuments()}
            >
              Publish & Lock PDF
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
