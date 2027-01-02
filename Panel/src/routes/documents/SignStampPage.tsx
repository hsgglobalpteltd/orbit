import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  IconCalendar,
  IconCheck,
  IconChevronDown,
  IconCircleCheck,
  IconDownload,
  IconEye,
  IconFileUpload,
  IconPlus,
  IconRubberStamp,
  IconSignature,
  IconTrash,
  IconTypography,
  IconUpload,
  IconUserPlus,
} from "@tabler/icons-react";
import {
  Box,
  Button,
  Divider,
  Group,
  Loader,
  Menu,
  Modal,
  NumberInput,
  Paper,
  ScrollArea,
  Select,
  Stack,
  Table,
  Tabs,
  Text,
  TextInput,
  notifications,
} from "@/ui";
import { PageContainer } from "../../../../shared/components/PageContainer";
import { PdfModule } from "../../../../shared/components/PdfModule";
import {
  deleteMySignature,
  fetchMySignatures,
  fetchSignStampAvailable,
  revokeSignatureGrant,
  submitSignedDocument,
  uploadMySignature,
  upsertSignatureGrant,
  type DelegatedSignatureOption,
  type PersonalSignatureRecord,
  type SignStampLogRecord,
} from "@/lib/api";
import { getStoredUser } from "@/lib/session";
import { removeWhiteBackgroundToPng } from "@/lib/imageBgRemove";
import {
  buildSignedPdfBlob,
  renderPdfPagesForEditor,
  type RenderedDocPage,
  type SignStampOverlay,
} from "@/lib/signStampPdf";

function formatGmt8DateOnly(ts = Date.now()): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Singapore",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).formatToParts(new Date(ts));
  const get = (t: string) => parts.find((p) => p.type === t)?.value || "";
  return `${get("day")}/${get("month")}/${get("year")}`;
}

function formatGmt8DateTime(ts: number): string {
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

function uid(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function SignStampPage() {
  const queryClient = useQueryClient();
  const currentUser = getStoredUser();
  const [activeTab, setActiveTab] = useState<string>("insert");

  // ── Editor state (Insert Sign & Stamp) ────────────────────────────────────
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pageContainerRef = useRef<HTMLDivElement | null>(null);

  const [sourceBytes, setSourceBytes] = useState<ArrayBuffer | null>(null);
  const [documentTitle, setDocumentTitle] = useState<string>("");
  const [pages, setPages] = useState<RenderedDocPage[]>([]);
  const [currentPageIdx, setCurrentPageIdx] = useState<number>(0);
  const [loadingDoc, setLoadingDoc] = useState<boolean>(false);
  const [overlays, setOverlays] = useState<SignStampOverlay[]>([]);
  const [selectedOverlayId, setSelectedOverlayId] = useState<string | null>(null);
  const [isDraggingOverDropzone, setIsDraggingOverDropzone] = useState<boolean>(false);

  // Delegated signature confirmation modal
  const [pendingDelegated, setPendingDelegated] = useState<DelegatedSignatureOption | null>(null);

  // Preview / Submit state
  const [buildingPreview, setBuildingPreview] = useState<boolean>(false);
  const [submittingDoc, setSubmittingDoc] = useState<boolean>(false);
  const [previewModal, setPreviewModal] = useState<{ title: string; url: string; revokeOnClose?: boolean } | null>(null);
  const [submittedResult, setSubmittedResult] = useState<{
    file_url: string;
    file_name: string;
    document_title: string;
  } | null>(null);

  // Drag / Resize interaction state
  const interactionRef = useRef<{
    mode: "drag" | "resize";
    overlayId: string;
    startX: number;
    startY: number;
    origXPct: number;
    origYPct: number;
    origWPct: number;
    origHPct: number;
    containerW: number;
    containerH: number;
  } | null>(null);

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const state = interactionRef.current;
      if (!state || state.containerW <= 0 || state.containerH <= 0) return;

      const dxPct = (e.clientX - state.startX) / state.containerW;
      const dyPct = (e.clientY - state.startY) / state.containerH;

      setOverlays((prev) =>
        prev.map((ov) => {
          if (ov.id !== state.overlayId) return ov;
          if (state.mode === "drag") {
            const nextX = Math.max(0, Math.min(1 - ov.wPct, state.origXPct + dxPct));
            const nextY = Math.max(0, Math.min(1 - ov.hPct, state.origYPct + dyPct));
            return { ...ov, xPct: nextX, yPct: nextY };
          } else {
            const minW = 0.06;
            const minH = 0.025;
            const nextW = Math.max(minW, Math.min(1 - ov.xPct, state.origWPct + dxPct));
            const nextH = Math.max(minH, Math.min(1 - ov.yPct, state.origHPct + dyPct));
            return { ...ov, wPct: nextW, hPct: nextH };
          }
        })
      );
    };

    const onPointerUp = () => {
      interactionRef.current = null;
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    };
  }, []);

  const availableQuery = useQuery({
    queryKey: ["sign-stamp", "available"],
    queryFn: fetchSignStampAvailable,
  });

  const mySignaturesQuery = useQuery({
    queryKey: ["sign-stamp", "my-signatures"],
    queryFn: fetchMySignatures,
    enabled: activeTab === "my-signature",
  });

  const handleLoadDocumentFile = async (file: File) => {
    if (!file) return;
    if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
      notifications.show({
        color: "red",
        title: "Unsupported File",
        message: "Please select a valid document file.",
      });
      return;
    }
    setLoadingDoc(true);
    try {
      const buf = await file.arrayBuffer();
      const rendered = await renderPdfPagesForEditor(buf);
      setSourceBytes(buf);
      setPages(rendered.pages);
      setCurrentPageIdx(0);
      setOverlays([]);
      setSelectedOverlayId(null);
      setSubmittedResult(null);
      setDocumentTitle(file.name.replace(/\.pdf$/i, "") || "Signed Document");
    } catch (err) {
      notifications.show({
        color: "red",
        title: "Load Failed",
        message: err instanceof Error ? err.message : "Could not open document.",
      });
    } finally {
      setLoadingDoc(false);
    }
  };

  const handleClearEditor = () => {
    setSourceBytes(null);
    setPages([]);
    setCurrentPageIdx(0);
    setOverlays([]);
    setSelectedOverlayId(null);
    setDocumentTitle("");
    setSubmittedResult(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const insertSignatureOverlay = (sig: {
    id: string;
    label: string;
    image_url: string;
    owner_user_id: string;
    owner_name: string;
    grant_id?: string | null;
  }) => {
    const newOv: SignStampOverlay = {
      id: uid("ov"),
      kind: "signature",
      pageIndex: currentPageIdx,
      xPct: 0.62,
      yPct: 0.72,
      wPct: 0.24,
      hPct: 0.1,
      assetId: sig.id,
      grantId: sig.grant_id || null,
      ownerUserId: sig.owner_user_id,
      ownerName: sig.owner_name,
      label: sig.label,
      imageUrl: sig.image_url,
    };
    setOverlays((prev) => [...prev, newOv]);
    setSelectedOverlayId(newOv.id);
  };

  const insertStampOverlay = (stamp: { id: string; label: string; image_url: string }) => {
    const newOv: SignStampOverlay = {
      id: uid("ov"),
      kind: "stamp",
      pageIndex: currentPageIdx,
      xPct: 0.36,
      yPct: 0.7,
      wPct: 0.2,
      hPct: 0.14,
      assetId: stamp.id,
      label: stamp.label,
      imageUrl: stamp.image_url,
    };
    setOverlays((prev) => [...prev, newOv]);
    setSelectedOverlayId(newOv.id);
  };

  const insertTextOverlay = (kind: "name" | "date") => {
    const defaultText =
      kind === "name" ? currentUser?.name || "Authorized Signatory" : formatGmt8DateOnly();
    const newOv: SignStampOverlay = {
      id: uid("ov"),
      kind,
      pageIndex: currentPageIdx,
      xPct: 0.62,
      yPct: kind === "name" ? 0.83 : 0.87,
      wPct: 0.24,
      hPct: 0.036,
      text: defaultText,
    };
    setOverlays((prev) => [...prev, newOv]);
    setSelectedOverlayId(newOv.id);
  };

  const handlePreview = async () => {
    if (!sourceBytes) return;
    setBuildingPreview(true);
    try {
      const blob = await buildSignedPdfBlob(sourceBytes, overlays, { isDraft: true });
      const url = URL.createObjectURL(blob);
      setPreviewModal({
        title: `${documentTitle || "Document"} (Draft Preview)`,
        url,
        revokeOnClose: true,
      });
    } catch (err) {
      notifications.show({
        color: "red",
        title: "Preview Failed",
        message: err instanceof Error ? err.message : "Could not generate preview.",
      });
    } finally {
      setBuildingPreview(false);
    }
  };

  const handleSaveAndSubmit = async () => {
    if (!sourceBytes) return;
    setSubmittingDoc(true);
    try {
      const blob = await buildSignedPdfBlob(sourceBytes, overlays, { isDraft: false });
      const cleanTitle = (documentTitle || "Signed Document").trim();
      const fileName = cleanTitle.toLowerCase().endsWith(".pdf") ? cleanTitle : `${cleanTitle}.pdf`;
      const docFile = new File([blob], fileName, { type: "application/pdf" });

      const usedAssets = overlays
        .filter((o) => (o.kind === "signature" || o.kind === "stamp") && o.assetId)
        .map((o) => ({
          kind: o.kind as "signature" | "stamp",
          asset_id: o.assetId!,
          grant_id: o.grantId || null,
        }));

      const fd = new FormData();
      fd.append("file", docFile);
      fd.append("document_title", cleanTitle);
      fd.append("file_name", fileName);
      fd.append("used_assets", JSON.stringify(usedAssets));

      const res = await submitSignedDocument(fd);
      queryClient.invalidateQueries({ queryKey: ["documents"] });
      queryClient.invalidateQueries({ queryKey: ["sign-stamp"] });

      setSubmittedResult({
        file_url: res.file_url,
        file_name: res.file_name,
        document_title: cleanTitle,
      });
      setSourceBytes(null);
      setPages([]);
      setOverlays([]);
      setSelectedOverlayId(null);
    } catch (err) {
      notifications.show({
        color: "red",
        title: "Submit Failed",
        message: err instanceof Error ? err.message : "Could not submit signed document.",
      });
    } finally {
      setSubmittingDoc(false);
    }
  };

  const activePage = pages[currentPageIdx] || null;
  const pageOverlays = useMemo(
    () => overlays.filter((o) => o.pageIndex === currentPageIdx),
    [overlays, currentPageIdx]
  );
  const selectedOverlay = useMemo(
    () => overlays.find((o) => o.id === selectedOverlayId) || null,
    [overlays, selectedOverlayId]
  );

  // ── My Signature Tab State ────────────────────────────────────────────────
  const sigFileRef = useRef<HTMLInputElement | null>(null);
  const [newSigLabel, setNewSigLabel] = useState<string>("");
  const [uploadingSig, setUploadingSig] = useState<boolean>(false);
  const [grantModalSig, setGrantModalSig] = useState<PersonalSignatureRecord | null>(null);
  const [grantUserId, setGrantUserId] = useState<string | null>(null);
  const [grantMaxUses, setGrantMaxUses] = useState<number>(3);
  const [savingGrant, setSavingGrant] = useState<boolean>(false);

  const handleUploadPersonalSig = async (file: File | null) => {
    if (!file) return;
    setUploadingSig(true);
    try {
      const label = newSigLabel.trim() || `Signature ${(mySignaturesQuery.data?.signatures.length || 0) + 1}`;
      const processed = await removeWhiteBackgroundToPng(file, label);
      URL.revokeObjectURL(processed.previewUrl);

      const fd = new FormData();
      fd.append("label", label);
      fd.append("file", processed.file);

      await uploadMySignature(fd);
      setNewSigLabel("");
      if (sigFileRef.current) sigFileRef.current.value = "";
      queryClient.invalidateQueries({ queryKey: ["sign-stamp"] });
      notifications.show({
        color: "green",
        title: "Signature Saved",
        message: `"${label}" uploaded with background removed.`,
      });
    } catch (err) {
      notifications.show({
        color: "red",
        title: "Upload Failed",
        message: err instanceof Error ? err.message : "Could not upload signature.",
      });
    } finally {
      setUploadingSig(false);
    }
  };

  const handleDeletePersonalSig = async (id: string) => {
    try {
      await deleteMySignature(id);
      queryClient.invalidateQueries({ queryKey: ["sign-stamp"] });
      notifications.show({
        color: "green",
        title: "Signature Deleted",
        message: "Personal signature removed.",
      });
    } catch (err) {
      notifications.show({
        color: "red",
        title: "Delete Failed",
        message: err instanceof Error ? err.message : "Could not delete signature.",
      });
    }
  };

  const handleSaveGrant = async () => {
    if (!grantModalSig || !grantUserId) return;
    setSavingGrant(true);
    try {
      await upsertSignatureGrant({
        signature_id: grantModalSig.id,
        grantee_user_id: grantUserId,
        max_uses: grantMaxUses,
      });
      queryClient.invalidateQueries({ queryKey: ["sign-stamp"] });
      setGrantModalSig(null);
      setGrantUserId(null);
      setGrantMaxUses(3);
      notifications.show({
        color: "green",
        title: "Permission Updated",
        message: "Signature usage permission saved.",
      });
    } catch (err) {
      notifications.show({
        color: "red",
        title: "Save Failed",
        message: err instanceof Error ? err.message : "Could not save permission.",
      });
    } finally {
      setSavingGrant(false);
    }
  };

  const handleRevokeGrant = async (grantId: string) => {
    try {
      await revokeSignatureGrant(grantId);
      queryClient.invalidateQueries({ queryKey: ["sign-stamp"] });
      notifications.show({
        color: "green",
        title: "Access Revoked",
        message: "User permission removed.",
      });
    } catch (err) {
      notifications.show({
        color: "red",
        title: "Revoke Failed",
        message: err instanceof Error ? err.message : "Could not revoke permission.",
      });
    }
  };

  const ownSigs = availableQuery.data?.own_signatures || [];
  const delegatedSigs = availableQuery.data?.delegated_signatures || [];
  const companyStamps = availableQuery.data?.company_stamps || [];
  const canUseStamps = Boolean(availableQuery.data?.can_use_stamps);

  const mySignaturesList = mySignaturesQuery.data?.signatures || [];
  const mySignatureLogs: SignStampLogRecord[] = mySignaturesQuery.data?.logs || [];
  const userOptions = useMemo(
    () =>
      (mySignaturesQuery.data?.users || []).map((u) => ({
        value: u.id,
        label: `${u.name}${u.role ? ` (${u.role})` : ""}`,
      })),
    [mySignaturesQuery.data?.users]
  );

  return (
    <PageContainer
      title="Sign & Stamp"
      subtitle="Sign documents with your personal signature or company stamp, and manage signature permissions."
      scrollable={activeTab === "my-signature"}
      headerRight={
        <Tabs value={activeTab} onChange={(v) => setActiveTab(v || "insert")}>
          <Tabs.List>
            <Tabs.Tab value="insert">Insert Sign &amp; Stamp</Tabs.Tab>
            <Tabs.Tab value="my-signature">My Signature</Tabs.Tab>
          </Tabs.List>
        </Tabs>
      }
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        style={{ display: "none" }}
        onChange={(e) => {
          const f = e.currentTarget.files?.[0];
          if (f) void handleLoadDocumentFile(f);
        }}
      />

      {activeTab === "insert" && (
        <>
          {submittedResult ? (
            <Paper
              withBorder
              radius="md"
              p="xl"
              bg="white"
              style={{
                minHeight: 420,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Stack align="center" gap="md" maw={440} ta="center">
                <IconCircleCheck size={52} color="#16a34a" stroke={1.6} />
                <Stack gap={4}>
                  <Text size="lg" fw={600}>
                    Your signed document is ready.
                  </Text>
                  <Text size="sm" c="dimmed">
                    This document has been saved in My Document. You can find it there anytime later.
                  </Text>
                  <Text size="xs" c="dimmed" mt={4}>
                    {submittedResult.file_name}
                  </Text>
                </Stack>
                <Group gap="sm" mt="xs">
                  <Button
                    size="sm"
                    leftSection={<IconDownload size={16} />}
                    onClick={() =>
                      setPreviewModal({
                        title: submittedResult.document_title || submittedResult.file_name,
                        url: submittedResult.file_url,
                        revokeOnClose: false,
                      })
                    }
                  >
                    Download
                  </Button>
                  <Button
                    variant="default"
                    size="sm"
                    onClick={handleClearEditor}
                  >
                    Sign Another Document
                  </Button>
                </Group>
              </Stack>
            </Paper>
          ) : !sourceBytes ? (
            <Paper
              withBorder
              radius="md"
              p="xl"
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setIsDraggingOverDropzone(true);
              }}
              onDragLeave={() => setIsDraggingOverDropzone(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDraggingOverDropzone(false);
                const f = e.dataTransfer.files?.[0];
                if (f) void handleLoadDocumentFile(f);
              }}
              style={{
                minHeight: 380,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
                borderStyle: "dashed",
                borderWidth: 2,
                borderColor: isDraggingOverDropzone
                  ? "var(--mantine-color-green-6)"
                  : "var(--mantine-color-default-border)",
                backgroundColor: isDraggingOverDropzone
                  ? "rgba(28, 43, 27, 0.04)"
                  : "var(--mantine-color-body)",
              }}
            >
              {loadingDoc ? (
                <Stack align="center" gap="xs">
                  <Loader size="sm" />
                  <Text size="sm" c="dimmed">
                    Loading document pages...
                  </Text>
                </Stack>
              ) : (
                <Stack align="center" gap="xs" ta="center">
                  <IconFileUpload size={40} stroke={1.5} color="var(--mantine-color-dimmed)" />
                  <Text size="sm" fw={600}>
                    Drop document here or click to upload
                  </Text>
                  <Text size="xs" c="dimmed">
                    Select the document you want to sign or stamp
                  </Text>
                </Stack>
              )}
            </Paper>
          ) : (
            <Group align="stretch" gap="md" wrap="nowrap" style={{ flex: 1, minHeight: 0 }}>
              {/* Left: Full-height Scrollable Page Canvas */}
              <Paper
                withBorder
                radius="md"
                p="md"
                bg="#f1f5f9"
                style={{
                  flex: 1,
                  minWidth: 0,
                  minHeight: 0,
                  overflow: "auto",
                }}
                onClick={() => setSelectedOverlayId(null)}
              >
                {activePage && (
                  <Box
                    ref={pageContainerRef}
                    onClick={(e) => e.stopPropagation()}
                    style={{
                      position: "relative",
                      margin: "0 auto",
                      width: "min(100%, 760px)",
                      aspectRatio: `${activePage.widthPt} / ${activePage.heightPt}`,
                      flexShrink: 0,
                      backgroundColor: "#ffffff",
                      boxShadow: "0 4px 20px rgba(0,0,0,0.12)",
                      userSelect: "none",
                    }}
                  >
                    <img
                      src={activePage.imageUrl}
                      alt={`Page ${activePage.pageIndex + 1}`}
                      draggable={false}
                      style={{
                        position: "absolute",
                        inset: 0,
                        width: "100%",
                        height: "100%",
                        display: "block",
                        pointerEvents: "none",
                      }}
                    />

                    {pageOverlays.map((ov) => {
                      const isSelected = ov.id === selectedOverlayId;
                      return (
                        <Box
                          key={ov.id}
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            setSelectedOverlayId(ov.id);
                            const rect = pageContainerRef.current?.getBoundingClientRect();
                            if (!rect) return;
                            interactionRef.current = {
                              mode: "drag",
                              overlayId: ov.id,
                              startX: e.clientX,
                              startY: e.clientY,
                              origXPct: ov.xPct,
                              origYPct: ov.yPct,
                              origWPct: ov.wPct,
                              origHPct: ov.hPct,
                              containerW: rect.width,
                              containerH: rect.height,
                            };
                          }}
                          style={{
                            position: "absolute",
                            left: `${ov.xPct * 100}%`,
                            top: `${ov.yPct * 100}%`,
                            width: `${ov.wPct * 100}%`,
                            height: `${ov.hPct * 100}%`,
                            cursor: "move",
                            border: isSelected
                              ? "1.5px solid #1C2B1B"
                              : "1px dashed rgba(28, 43, 27, 0.35)",
                            backgroundColor: isSelected
                              ? "rgba(28, 43, 27, 0.04)"
                              : "transparent",
                            display: "flex",
                            alignItems: "center",
                            justifyContent:
                              ov.kind === "name" || ov.kind === "date" ? "flex-start" : "center",
                            padding: ov.kind === "name" || ov.kind === "date" ? "0 4px" : 0,
                          }}
                        >
                          {(ov.kind === "signature" || ov.kind === "stamp") && ov.imageUrl ? (
                            <img
                              src={ov.imageUrl}
                              alt={ov.label || ov.kind}
                              draggable={false}
                              style={{
                                maxWidth: "100%",
                                maxHeight: "100%",
                                objectFit: "contain",
                                pointerEvents: "none",
                              }}
                            />
                          ) : (
                            <Text
                              size="sm"
                              fw={ov.kind === "name" ? 600 : 400}
                              c="#1a1f26"
                              style={{
                                whiteSpace: "nowrap",
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                pointerEvents: "none",
                                lineHeight: 1.1,
                              }}
                            >
                              {ov.text}
                            </Text>
                          )}

                          {/* Bottom-right resize handle */}
                          <Box
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              setSelectedOverlayId(ov.id);
                              const rect = pageContainerRef.current?.getBoundingClientRect();
                              if (!rect) return;
                              interactionRef.current = {
                                mode: "resize",
                                overlayId: ov.id,
                                startX: e.clientX,
                                startY: e.clientY,
                                origXPct: ov.xPct,
                                origYPct: ov.yPct,
                                origWPct: ov.wPct,
                                origHPct: ov.hPct,
                                containerW: rect.width,
                                containerH: rect.height,
                              };
                            }}
                            style={{
                              position: "absolute",
                              right: -4,
                              bottom: -4,
                              width: 10,
                              height: 10,
                              backgroundColor: "#1C2B1B",
                              borderRadius: 2,
                              cursor: "nwse-resize",
                            }}
                          />
                        </Box>
                      );
                    })}
                  </Box>
                )}
              </Paper>

              {/* Right: Settings & Insert Controls */}
              <Paper
                withBorder
                radius="md"
                p="md"
                w={300}
                style={{
                  flexShrink: 0,
                  display: "flex",
                  flexDirection: "column",
                  justifyContent: "space-between",
                  gap: 16,
                  overflowY: "auto",
                }}
              >
                <Stack gap="sm">
                  <TextInput
                    size="xs"
                    label="Document Title"
                    placeholder="Document Title"
                    value={documentTitle}
                    onChange={(e) => setDocumentTitle(e.currentTarget.value)}
                  />

                  {pages.length > 1 && (
                    <Select
                      size="xs"
                      label="Page"
                      value={String(currentPageIdx)}
                      onChange={(v) => {
                        setCurrentPageIdx(Number(v || 0));
                        setSelectedOverlayId(null);
                      }}
                      data={pages.map((p) => ({
                        value: String(p.pageIndex),
                        label: `Page ${p.pageIndex + 1} / ${pages.length}`,
                      }))}
                    />
                  )}

                  <Divider label="Insert" labelPosition="left" />

                  <Menu shadow="md" width={268} position="bottom-start">
                    <Menu.Target>
                      <Button
                        variant="default"
                        size="xs"
                        fullWidth
                        justify="space-between"
                        leftSection={<IconSignature size={14} />}
                        rightSection={<IconChevronDown size={13} />}
                      >
                        Add Signature
                      </Button>
                    </Menu.Target>
                    <Menu.Dropdown>
                      <Menu.Label>My Signatures</Menu.Label>
                      {ownSigs.length === 0 ? (
                        <Menu.Item disabled>No saved personal signatures</Menu.Item>
                      ) : (
                        ownSigs.map((sig) => (
                          <Menu.Item
                            key={sig.id}
                            onClick={() =>
                              insertSignatureOverlay({
                                id: sig.id,
                                label: sig.label,
                                image_url: sig.image_url,
                                owner_user_id: sig.owner_user_id,
                                owner_name: sig.owner_name,
                              })
                            }
                          >
                            {sig.label}
                          </Menu.Item>
                        ))
                      )}

                      {delegatedSigs.length > 0 && (
                        <>
                          <Menu.Divider />
                          <Menu.Label>Shared With Me</Menu.Label>
                          {delegatedSigs.map((sig) => (
                            <Menu.Item
                              key={sig.grant_id}
                              onClick={() => setPendingDelegated(sig)}
                            >
                              <Stack gap={0}>
                                <Text size="xs" fw={500}>
                                  {sig.owner_name} — {sig.label}
                                </Text>
                                <Text size="10px" c="dimmed">
                                  {sig.remaining_uses} of {sig.max_uses} uses left
                                </Text>
                              </Stack>
                            </Menu.Item>
                          ))}
                        </>
                      )}
                    </Menu.Dropdown>
                  </Menu>

                  {canUseStamps && (
                    <Menu shadow="md" width={268} position="bottom-start">
                      <Menu.Target>
                        <Button
                          variant="default"
                          size="xs"
                          fullWidth
                          justify="space-between"
                          leftSection={<IconRubberStamp size={14} />}
                          rightSection={<IconChevronDown size={13} />}
                        >
                          Add Stamp
                        </Button>
                      </Menu.Target>
                      <Menu.Dropdown>
                        <Menu.Label>Company Stamps</Menu.Label>
                        {companyStamps.length === 0 ? (
                          <Menu.Item disabled>No company stamps uploaded</Menu.Item>
                        ) : (
                          companyStamps.map((st) => (
                            <Menu.Item
                              key={st.id}
                              onClick={() => insertStampOverlay(st)}
                            >
                              {st.label}
                            </Menu.Item>
                          ))
                        )}
                      </Menu.Dropdown>
                    </Menu>
                  )}

                  <Group grow gap="xs">
                    <Button
                      variant="default"
                      size="xs"
                      leftSection={<IconTypography size={14} />}
                      onClick={() => insertTextOverlay("name")}
                    >
                      Add Name
                    </Button>
                    <Button
                      variant="default"
                      size="xs"
                      leftSection={<IconCalendar size={14} />}
                      onClick={() => insertTextOverlay("date")}
                    >
                      Add Date
                    </Button>
                  </Group>

                  {selectedOverlay && (
                    <>
                      <Divider label="Selected Item" labelPosition="left" />
                      <Stack gap="xs">
                        <Text size="xs" fw={600}>
                          {selectedOverlay.kind === "signature"
                            ? selectedOverlay.label || "Signature"
                            : selectedOverlay.kind === "stamp"
                            ? selectedOverlay.label || "Company Stamp"
                            : selectedOverlay.kind === "name"
                            ? "Name"
                            : "Date"}
                        </Text>
                        {(selectedOverlay.kind === "name" || selectedOverlay.kind === "date") && (
                          <TextInput
                            size="xs"
                            label={selectedOverlay.kind === "name" ? "Name Text" : "Date Text"}
                            value={selectedOverlay.text || ""}
                            onChange={(e) => {
                              const val = e.currentTarget.value;
                              setOverlays((prev) =>
                                prev.map((o) =>
                                  o.id === selectedOverlay.id ? { ...o, text: val } : o
                                )
                              );
                            }}
                          />
                        )}
                        <Text size="11px" c="dimmed">
                          Drag on page to move · Drag bottom-right corner to resize
                        </Text>
                        <Button
                          size="xs"
                          variant="subtle"
                          color="red"
                          leftSection={<IconTrash size={13} />}
                          onClick={() => {
                            setOverlays((prev) => prev.filter((o) => o.id !== selectedOverlay.id));
                            setSelectedOverlayId(null);
                          }}
                        >
                          Remove Item
                        </Button>
                      </Stack>
                    </>
                  )}
                </Stack>

                {/* Bottom Split Button: Preview + Save & Submit + Clear */}
                <Stack gap="xs">
                  <Divider />
                  <Button.Group style={{ width: "100%" }}>
                    <Button
                      size="sm"
                      style={{ flex: 1 }}
                      leftSection={<IconEye size={15} />}
                      loading={buildingPreview || submittingDoc}
                      onClick={() => void handlePreview()}
                    >
                      Preview
                    </Button>
                    <Menu shadow="md" width={180} position="top-end">
                      <Menu.Target>
                        <Button
                          size="sm"
                          px={10}
                          disabled={buildingPreview || submittingDoc}
                        >
                          <IconChevronDown size={15} />
                        </Button>
                      </Menu.Target>
                      <Menu.Dropdown>
                        <Menu.Item
                          leftSection={<IconCheck size={14} />}
                          onClick={() => void handleSaveAndSubmit()}
                        >
                          Save &amp; Submit
                        </Menu.Item>
                        <Menu.Divider />
                        <Menu.Item
                          color="red"
                          leftSection={<IconTrash size={14} />}
                          onClick={handleClearEditor}
                        >
                          Clear
                        </Menu.Item>
                      </Menu.Dropdown>
                    </Menu>
                  </Button.Group>
                </Stack>
              </Paper>
            </Group>
          )}
        </>
      )}

      {activeTab === "my-signature" && (
        <Stack gap="md">
          {/* Upload new personal signature (max 3) */}
          <Paper withBorder radius="md" p="md">
            <Stack gap="xs">
              <Group justify="space-between">
                <Stack gap={2}>
                  <Text size="sm" fw={600}>
                    My Personal Signatures ({mySignaturesList.length} / 3)
                  </Text>
                  <Text size="xs" c="dimmed">
                    Upload an image of your signature. White background is automatically removed.
                  </Text>
                </Stack>
                <input
                  ref={sigFileRef}
                  type="file"
                  accept="image/*"
                  style={{ display: "none" }}
                  onChange={(e) => {
                    const f = e.currentTarget.files?.[0] || null;
                    void handleUploadPersonalSig(f);
                  }}
                />
              </Group>

              <Group gap="xs" align="flex-end">
                <TextInput
                  size="xs"
                  label="Signature Label"
                  placeholder="e.g. Formal Signature"
                  value={newSigLabel}
                  onChange={(e) => setNewSigLabel(e.currentTarget.value)}
                  w={240}
                  disabled={mySignaturesList.length >= 3 || uploadingSig}
                />
                <Button
                  size="xs"
                  leftSection={<IconUpload size={14} />}
                  loading={uploadingSig}
                  disabled={mySignaturesList.length >= 3}
                  onClick={() => sigFileRef.current?.click()}
                >
                  Upload Signature
                </Button>
              </Group>
            </Stack>
          </Paper>

          {/* Saved Signatures & Permissions */}
          {mySignaturesQuery.isLoading ? (
            <Group justify="center" p="xl">
              <Loader size="sm" />
            </Group>
          ) : mySignaturesList.length === 0 ? (
            <Paper withBorder radius="md" p="lg">
              <Text size="xs" c="dimmed" ta="center">
                No personal signatures saved yet. Upload up to 3 signatures above.
              </Text>
            </Paper>
          ) : (
            <Stack gap="sm">
              {mySignaturesList.map((sig) => (
                <Paper key={sig.id} withBorder radius="md" p="md">
                  <Stack gap="sm">
                    <Group justify="space-between" align="flex-start">
                      <Group gap="md" align="center">
                        <Box
                          p="xs"
                          style={{
                            width: 180,
                            height: 76,
                            border: "1px solid var(--mantine-color-default-border)",
                            borderRadius: 6,
                            backgroundColor: "#ffffff",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                          }}
                        >
                          <img
                            src={sig.image_url}
                            alt={sig.label}
                            style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain" }}
                          />
                        </Box>
                        <Stack gap={2}>
                          <Text size="sm" fw={600}>
                            {sig.label}
                          </Text>
                          <Text size="xs" c="dimmed">
                            Your own usage is unlimited
                          </Text>
                        </Stack>
                      </Group>
                      <Group gap="xs">
                        <Button
                          variant="default"
                          size="xs"
                          leftSection={<IconUserPlus size={14} />}
                          onClick={() => {
                            setGrantModalSig(sig);
                            setGrantUserId(null);
                            setGrantMaxUses(3);
                          }}
                        >
                          Share Access
                        </Button>
                        <Button
                          variant="subtle"
                          color="red"
                          size="xs"
                          leftSection={<IconTrash size={14} />}
                          onClick={() => void handleDeletePersonalSig(sig.id)}
                        >
                          Delete
                        </Button>
                      </Group>
                    </Group>

                    {(sig.grants || []).length > 0 && (
                      <>
                        <Divider />
                        <Stack gap={6}>
                          <Text size="xs" fw={600} c="dimmed">
                            Authorized Users
                          </Text>
                          {(sig.grants || []).map((g) => (
                            <Group key={g.id} justify="space-between">
                              <Text size="xs">
                                {g.grantee_name} — {g.used_count} / {g.max_uses} uses
                              </Text>
                              <Button
                                variant="subtle"
                                color="red"
                                size="xs"
                                onClick={() => void handleRevokeGrant(g.id)}
                              >
                                Revoke
                              </Button>
                            </Group>
                          ))}
                        </Stack>
                      </>
                    )}
                  </Stack>
                </Paper>
              ))}
            </Stack>
          )}

          {/* My Signature Usage Logs */}
          <Paper withBorder radius="md" style={{ overflow: "hidden" }}>
            <Box px="md" py="xs" style={{ borderBottom: "1px solid var(--mantine-color-default-border)" }}>
              <Text size="sm" fw={600}>
                Signature Usage Logs
              </Text>
              <Text size="xs" c="dimmed">
                Every time your signature is used on a submitted document, it is recorded here.
              </Text>
            </Box>
            <ScrollArea mah={320}>
              <Table striped highlightOnHover verticalSpacing="xs">
                <Table.Thead bg="var(--mantine-color-body)">
                  <Table.Tr>
                    <Table.Th>Date &amp; Time</Table.Th>
                    <Table.Th>Signature</Table.Th>
                    <Table.Th>Used By</Table.Th>
                    <Table.Th>Document</Table.Th>
                    <Table.Th ta="right">Action</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {mySignatureLogs.length === 0 ? (
                    <Table.Tr>
                      <Table.Td colSpan={5}>
                        <Text size="xs" c="dimmed" ta="center" py="md">
                          No signature usage recorded yet.
                        </Text>
                      </Table.Td>
                    </Table.Tr>
                  ) : (
                    mySignatureLogs.map((log) => (
                      <Table.Tr key={log.id}>
                        <Table.Td>
                          <Text size="xs">{formatGmt8DateTime(log.created_at)}</Text>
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
                            variant="default"
                            size="xs"
                            leftSection={<IconDownload size={13} />}
                            onClick={() =>
                              setPreviewModal({
                                title: log.document_title || "Signed Document",
                                url: log.file_url,
                                revokeOnClose: false,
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
          </Paper>
        </Stack>
      )}

      {/* Delegated signature confirmation modal */}
      <Modal
        opened={Boolean(pendingDelegated)}
        onClose={() => setPendingDelegated(null)}
        title="Using Another User's Signature"
        size="sm"
        centered
      >
        <Stack gap="sm">
          <Text size="sm">
            You are about to insert{" "}
            <strong>{pendingDelegated?.owner_name}</strong>&apos;s signature (
            {pendingDelegated?.label}).
          </Text>
          <Text size="xs" c="dimmed">
            {pendingDelegated?.owner_name} will be notified and logged when you submit this
            document ({pendingDelegated?.remaining_uses} uses remaining). Do you want to continue?
          </Text>
          <Group justify="flex-end" mt="xs">
            <Button variant="default" size="xs" onClick={() => setPendingDelegated(null)}>
              Cancel
            </Button>
            <Button
              size="xs"
              onClick={() => {
                if (!pendingDelegated) return;
                insertSignatureOverlay({
                  id: pendingDelegated.signature_id,
                  label: pendingDelegated.label,
                  image_url: pendingDelegated.image_url,
                  owner_user_id: pendingDelegated.owner_user_id,
                  owner_name: pendingDelegated.owner_name,
                  grant_id: pendingDelegated.grant_id,
                });
                setPendingDelegated(null);
              }}
            >
              Continue
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Grant signature access modal */}
      <Modal
        opened={Boolean(grantModalSig)}
        onClose={() => setGrantModalSig(null)}
        title={`Share "${grantModalSig?.label || "Signature"}"`}
        size="sm"
        centered
      >
        <Stack gap="sm">
          <Select
            label="Select User"
            placeholder="Choose user"
            searchable
            data={userOptions}
            value={grantUserId}
            onChange={setGrantUserId}
          />
          <NumberInput
            label="Usage Limit"
            min={1}
            max={999}
            value={grantMaxUses}
            onChange={(v) => setGrantMaxUses(Math.max(1, Number(v || 1)))}
          />
          <Group justify="flex-end" mt="xs">
            <Button variant="default" size="xs" onClick={() => setGrantModalSig(null)}>
              Cancel
            </Button>
            <Button
              size="xs"
              leftSection={<IconPlus size={14} />}
              loading={savingGrant}
              disabled={!grantUserId}
              onClick={() => void handleSaveGrant()}
            >
              Save Permission
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Preview / Download Document Modal */}
      <PdfModule
        opened={Boolean(previewModal)}
        onClose={() => {
          if (previewModal?.revokeOnClose && previewModal.url) {
            URL.revokeObjectURL(previewModal.url);
          }
          setPreviewModal(null);
        }}
        title={previewModal?.title || "Document Preview"}
        pdfUrl={previewModal?.url}
      />
    </PageContainer>
  );
}
