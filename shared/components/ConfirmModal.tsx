import React from "react";
import { Button, Group, Modal, Stack, Text, type ModalProps } from "@mantine/core";

export interface ConfirmModalProps {
  opened: boolean;
  onClose: () => void;
  title: React.ReactNode;
  /** Simple text message or JSX content */
  message?: React.ReactNode;
  /** Optional extra form/details rendered below message */
  children?: React.ReactNode;
  /** Label for the confirm button (default: "Confirm") */
  confirmLabel?: string;
  /** Mantine color for the confirm button (e.g. "red" for deletes, "green", "hsg") */
  confirmColor?: string;
  /** Label for the cancel button (default: "Cancel") */
  cancelLabel?: string;
  loading?: boolean;
  disabled?: boolean;
  onConfirm: () => void;
  size?: ModalProps["size"];
}

/**
 * Shared confirmation & delete modal across OrbitPanel and OrbitTrade.
 */
export function ConfirmModal({
  opened,
  onClose,
  title,
  message,
  children,
  confirmLabel = "Confirm",
  confirmColor = "red",
  cancelLabel = "Cancel",
  loading = false,
  disabled = false,
  onConfirm,
  size = "sm",
}: ConfirmModalProps) {
  return (
    <Modal opened={opened} onClose={onClose} title={title} centered size={size}>
      <Stack gap="md">
        {message && (
          <Text size="sm" c="dimmed">
            {message}
          </Text>
        )}
        {children}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button
            color={confirmColor}
            loading={loading}
            disabled={disabled}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
