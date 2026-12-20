import React, { useState } from 'react';
import { ActionIcon, Center, Flex, Group, Paper, Stack, Text, Tooltip } from '@mantine/core';
import { IconCheck, IconCopy } from '@tabler/icons-react';

export interface OrderCardProps {
  doNumber: string;
  poNumber: string;
  chainName: string;
  locationName?: string;
  mark?: string;
  rightMeta?: string;
  subMeta?: string;
  fullAddress?: boolean;
  copyAddressText?: string;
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
  fullAddress,
  copyAddressText,
  statusLines,
  variant = 'full',
  onClick,
  compactActions,
  footerActions,
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = (e: React.MouseEvent) => {
    e.stopPropagation();
    const text = (copyAddressText || '').trim();
    if (!text) return;
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };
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
      <Flex
        w="100%"
        align="stretch"
        onClick={onClick}
        style={{ cursor: onClick ? 'pointer' : 'default' }}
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

          <Group gap={4} align="flex-start" wrap="nowrap" miw={0}>
            <Text
              size="xs"
              fw={600}
              c="dark.7"
              truncate={!fullAddress}
              style={{ flex: 1, minWidth: 0, lineHeight: 1.35 }}
            >
              {chainName} - {locationName || '-'}
            </Text>
            {copyAddressText && (
              <Tooltip label={copied ? 'Copied' : 'Copy address'} withArrow>
                <ActionIcon
                  size="xs"
                  variant="subtle"
                  color={copied ? 'teal' : 'gray'}
                  aria-label="Copy delivery address"
                  onClick={handleCopy}
                  style={{ flexShrink: 0, marginTop: 1 }}
                >
                  {copied ? <IconCheck size={13} stroke={2} /> : <IconCopy size={13} stroke={1.7} />}
                </ActionIcon>
              </Tooltip>
            )}
          </Group>

          {subMeta && (
            <Text
              size="11px"
              c="dimmed"
              truncate={!fullAddress}
              style={fullAddress ? { lineHeight: 1.35, whiteSpace: 'normal', wordBreak: 'break-word' } : undefined}
            >
              {subMeta}
            </Text>
          )}

          {statusLines}
        </Stack>
      </Flex>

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
