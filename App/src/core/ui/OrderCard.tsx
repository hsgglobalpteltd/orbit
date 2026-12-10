import React from 'react';
import { Center, Group, Paper, Stack, Text, UnstyledButton } from '@mantine/core';

export interface OrderCardProps {
  doNumber: string;
  poNumber: string;
  chainName: string;
  locationName?: string;
  mark?: string;
  rightMeta?: string;
  subMeta?: string;
  statusLines?: React.ReactNode;
  variant?: 'full' | 'compact';
  onClick?: () => void;
  compactActions?: React.ReactNode;
  footerActions?: React.ReactNode;
}

export const OrderCard: React.FC<OrderCardProps> = ({
  doNumber,
  poNumber,
  chainName,
  locationName,
  mark,
  rightMeta,
  subMeta,
  statusLines,
  variant = 'full',
  onClick,
  compactActions,
  footerActions,
}) => {
  if (variant === 'compact') {
    return (
      <Paper
        withBorder
        radius="md"
        p="sm"
        bg="white"
        onClick={onClick}
        style={{ cursor: onClick ? 'pointer' : 'default' }}
      >
        <Group justify="space-between" wrap="nowrap" gap="sm">
          <Stack gap={2} flex={1} miw={0}>
            <Text size="xs" fw={700} c="dark">
              {doNumber} · {poNumber}
            </Text>
            <Text size="xs" c="dimmed" truncate>
              {chainName} - {locationName || '-'}
            </Text>
          </Stack>
          {compactActions && (
            <Group gap={6} wrap="nowrap">
              {compactActions}
            </Group>
          )}
        </Group>
      </Paper>
    );
  }

  return (
    <Paper withBorder radius="md" bg="white" style={{ overflow: 'hidden' }}>
      <UnstyledButton
        w="100%"
        onClick={onClick}
        style={{ display: 'flex', alignItems: 'stretch' }}
      >
        {mark && (
          <Center
            w={84}
            bg="#F0FDF4"
            style={{
              aspectRatio: '1 / 1',
              borderRight: '1px solid #DCFCE7',
              flexShrink: 0,
            }}
          >
            <Text size="26px" fw={900} c="#1C2818" lh={1}>
              {mark}
            </Text>
          </Center>
        )}

        <Stack gap={4} flex={1} miw={0} p="sm">
          <Group justify="space-between" wrap="nowrap" gap={6}>
            <Group gap={6} wrap="nowrap" miw={0}>
              <Text size="xs" fw={700} c="dark">
                {doNumber}
              </Text>
              <Text size="xs" c="dimmed">
                · {poNumber}
              </Text>
            </Group>
            {rightMeta && (
              <Text size="11px" c="dimmed" style={{ flexShrink: 0 }}>
                {rightMeta}
              </Text>
            )}
          </Group>

          <Text size="xs" fw={600} c="dark.7" truncate>
            {chainName} - {locationName || '-'}
          </Text>

          {subMeta && (
            <Text size="11px" c="dimmed" truncate>
              {subMeta}
            </Text>
          )}

          {statusLines}
        </Stack>
      </UnstyledButton>

      {footerActions && (
        <Group
          gap="xs"
          px="sm"
          py="xs"
          bg="#F8FAFC"
          justify="space-between"
          wrap="wrap"
          style={{ borderTop: '1px solid #E2E8F0' }}
        >
          {footerActions}
        </Group>
      )}
    </Paper>
  );
};
