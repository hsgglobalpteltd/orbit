import type { ReactNode } from "react";
import { Box, Button, Divider, Flex, Group, Modal, ScrollArea, Stack, Text } from "@mantine/core";

export interface OrderFormModalProps {
  opened: boolean;
  onClose: () => void;
  title: string;
  leftTitle?: string;
  rightTitle?: string;
  rightHeaderAction?: ReactNode;
  leftContent: ReactNode;
  rightContent: ReactNode;
  submitLabel: string;
  submitDisabled?: boolean;
  submitLoading?: boolean;
  onSubmit: () => void;
  cancelLabel?: string;
  size?: string | number;
  leftWidth?: number;
  footerLeft?: ReactNode;
  extraFooterActions?: ReactNode;
}

/**
 * Shared 2-column fixed-height split-shell modal (used across Orbit Panel & Trade):
 * Left = ScrollArea for party, delivery & metadata; Right = Product picker & line items table.
 */
export function OrderFormModal({
  opened,
  onClose,
  title,
  leftTitle,
  rightTitle,
  rightHeaderAction,
  leftContent,
  rightContent,
  submitLabel,
  submitDisabled = false,
  submitLoading = false,
  onSubmit,
  cancelLabel = "Cancel",
  size = "92%",
  leftWidth = 410,
  footerLeft,
  extraFooterActions,
}: OrderFormModalProps) {
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={title}
      size={size}
      centered
      styles={{
        content: { overflow: "hidden" },
        body: {
          height: "78vh",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        },
      }}
    >
      <Flex flex={1} mih={0} gap="md" style={{ overflow: "hidden" }}>
        {/* Column 1 (Left): Order Header, Party & Delivery Details */}
        <ScrollArea
          w={leftWidth}
          style={{
            flexShrink: 0,
            borderRight: "1px solid var(--mantine-color-default-border)",
          }}
          type="auto"
        >
          <Stack gap="sm" pr="md">
            {leftTitle && (
              <Text size="xs" fw={700} tt="uppercase" c="dimmed">
                {leftTitle}
              </Text>
            )}
            {leftContent}
          </Stack>
        </ScrollArea>

        {/* Column 2 (Right): Product Selector & Line Items Table */}
        <Stack flex={1} mih={0} gap="xs" style={{ overflow: "hidden", minWidth: 0 }}>
          {(rightTitle || rightHeaderAction) && (
            <Group justify="space-between" align="center" wrap="nowrap">
              {rightTitle ? (
                <Text size="xs" fw={700} tt="uppercase" c="dimmed">
                  {rightTitle}
                </Text>
              ) : (
                <Box />
              )}
              {rightHeaderAction}
            </Group>
          )}
          {rightContent}
        </Stack>
      </Flex>

      <Divider mt="sm" mb="xs" />

      <Group justify={footerLeft ? "space-between" : "flex-end"} align="center">
        {footerLeft ? <Box>{footerLeft}</Box> : null}
        <Group gap="xs">
          <Button variant="default" size="xs" onClick={onClose}>
            {cancelLabel}
          </Button>
          {extraFooterActions}
          <Button
            size="xs"
            loading={submitLoading}
            disabled={submitDisabled}
            onClick={onSubmit}
          >
            {submitLabel}
          </Button>
        </Group>
      </Group>
    </Modal>
  );
}
