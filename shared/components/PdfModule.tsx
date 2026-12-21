import { useEffect, useRef, type ReactNode } from "react";
import {
  Box,
  Center,
  Loader,
  Modal,
  Stack,
  Tabs,
  Text,
  type ModalProps,
} from "@mantine/core";

export interface PdfModuleTab {
  value: string;
  label: string;
}

export interface PdfModuleProps {
  opened: boolean;
  onClose: () => void;
  blobUrl?: string | null;
  pdfUrl?: string | null;
  iframeTitle?: string;
  title?: ReactNode;
  tabs?: PdfModuleTab[];
  activeTab?: string;
  onTabChange?: (value: string) => void;
  loading?: boolean;
  loadingText?: string;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: ReactNode;
  size?: ModalProps["size"];
  height?: string;
  fullScreen?: boolean;
  onPrint?: () => void;
}

/**
 * Shared edge-to-edge PDF preview modal used across all Orbit SaaS apps (Panel & Trade).
 */
export function PdfModule({
  opened,
  onClose,
  blobUrl,
  pdfUrl,
  iframeTitle = "Document Preview",
  title = "Document Preview",
  tabs,
  activeTab,
  onTabChange,
  loading = false,
  loadingText = "Loading PDF...",
  emptyTitle = "Document Not Available",
  emptyDescription = "This document has not been generated yet.",
  emptyAction,
  size = "xl",
  height = "80vh",
  fullScreen = false,
  onPrint,
}: PdfModuleProps) {
  const srcUrl = blobUrl ?? pdfUrl ?? null;
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const onPrintRef = useRef(onPrint);
  onPrintRef.current = onPrint;

  useEffect(() => {
    if (!opened || !srcUrl) return;
    const handlePrint = () => {
      onPrintRef.current?.();
    };
    window.addEventListener("afterprint", handlePrint);
    return () => {
      window.removeEventListener("afterprint", handlePrint);
    };
  }, [opened, srcUrl]);
  const hasTabs = Boolean(tabs && tabs.length > 0);
  const headerNode = hasTabs ? (
    <Tabs
      value={activeTab}
      onChange={(val) => {
        if (val && val !== activeTab && onTabChange) {
          onTabChange(val);
        }
      }}
    >
      <Tabs.List style={{ borderBottom: "none" }}>
        {tabs!.map((t) => (
          <Tabs.Tab key={t.value} value={t.value}>
            {t.label}
          </Tabs.Tab>
        ))}
      </Tabs.List>
    </Tabs>
  ) : (
    title
  );

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      size={size}
      fullScreen={fullScreen}
      centered
      padding={0}
      title={opened ? headerNode : null}
      styles={{
        content: { overflow: "hidden" },
        header: {
          borderBottom: "1px solid var(--mantine-color-default-border)",
          padding: hasTabs ? "8px 16px 0 16px" : "12px 16px",
        },
        body: {
          padding: 0,
          height: fullScreen ? "calc(100vh - 54px)" : height,
          overflow: "hidden",
        },
      }}
    >
      {opened && (
        <Box w="100%" h="100%" style={{ overflow: "hidden" }}>
          {loading ? (
            <Center h="100%">
              <Stack gap="xs" align="center">
                <Loader size="sm" />
                <Text size="xs" c="dimmed">
                  {loadingText}
                </Text>
              </Stack>
            </Center>
          ) : srcUrl ? (
            <iframe
              ref={iframeRef}
              src={srcUrl}
              title={typeof title === "string" && iframeTitle === "Document Preview" ? title : iframeTitle}
              style={{ width: "100%", height: "100%", border: 0, display: "block" }}
              onLoad={() => {
                try {
                  const win = iframeRef.current?.contentWindow;
                  if (!win) return;
                  const handleIframePrint = () => onPrintRef.current?.();
                  win.addEventListener("afterprint", handleIframePrint);
                  win.addEventListener("beforeprint", handleIframePrint);
                } catch {
                  // Cross-origin iframe; parent afterprint handles fallback
                }
              }}
            />
          ) : (
            <Center h="100%" p="xl">
              <Stack gap="xs" align="center" maw={360}>
                <Text size="sm" fw={600}>
                  {emptyTitle}
                </Text>
                {emptyDescription && (
                  <Text size="xs" c="dimmed" ta="center">
                    {emptyDescription}
                  </Text>
                )}
                {emptyAction}
              </Stack>
            </Center>
          )}
        </Box>
      )}
    </Modal>
  );
}
