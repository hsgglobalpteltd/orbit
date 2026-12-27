import React from 'react';
import { Box, Button, Divider, Group, ScrollArea, Stack, Text } from '@mantine/core';
import type { DriverOrder } from './api';

export interface DriverOrderReadiness {
  label: string;
  color: string;
}

interface DriverInspectOrderViewProps {
  order: DriverOrder;
  readiness: DriverOrderReadiness;
  onClose: () => void;
  actionButton?: {
    label: string;
    onClick: () => void;
  };
}

/**
 * Full-screen order inspection view shared between Route Map and Plan Route.
 */
export const DriverInspectOrderView: React.FC<DriverInspectOrderViewProps> = ({
  order,
  readiness,
  onClose,
  actionButton,
}) => {
  return (
    <Box
      h="100%"
      bg="#ffffff"
      style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden', flex: 1, minHeight: 0 }}
    >
      <Group
        justify="space-between"
        align="center"
        wrap="nowrap"
        gap="xs"
        px="md"
        py="sm"
        style={{ flexShrink: 0, borderBottom: '1px solid #e2e8f0' }}
      >
        <Group gap="xs" wrap="nowrap" miw={0} flex={1}>
          <Box
            w={26}
            h={26}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              border: `1.5px solid ${readiness.color}`,
              borderRadius: 4,
              color: readiness.color,
              fontWeight: 800,
              fontSize: 13,
              flexShrink: 0,
            }}
          >
            {order.mark || '-'}
          </Box>
          <Text size="sm" fw={700} truncate>
            {order.do_number || order.doc_number}
          </Text>
        </Group>
        {actionButton && (
          <Button
            size="xs"
            color="hsgGreen"
            style={{ flexShrink: 0 }}
            onClick={actionButton.onClick}
          >
            {actionButton.label}
          </Button>
        )}
      </Group>

      <ScrollArea flex={1} mih={0} px="md" py="sm">
        <Stack gap="xs">
          <Text size="sm" fw={700} style={{ color: readiness.color }}>
            {readiness.label}
          </Text>
          <Text size="xs" fw={600}>
            {order.chain_name || order.buyer_name} — {order.location_name}
          </Text>
          <Text size="xs" c="dimmed">
            {order.delivery_address} {order.postal_code}
          </Text>
          <Divider />
          <Text size="xs" fw={700}>
            Items ({order.items.length})
          </Text>
          <Stack gap={6}>
            {order.items.map((it, i) => (
              <Box
                key={`${it.sku}-${i}`}
                pb={6}
                style={{ borderBottom: '1px solid #f1f5f9' }}
              >
                <Group justify="space-between" align="center" wrap="nowrap" gap="xs">
                  <Text size="xs" fw={600} truncate style={{ minWidth: 0, flex: 1 }}>
                    {it.sku} — {String(it.product_name || '').toUpperCase()}
                  </Text>
                  <Text
                    size="xs"
                    fw={700}
                    style={{ flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}
                  >
                    {it.qty}
                  </Text>
                </Group>
                {it.remark && (
                  <Text size="11px" c="dimmed" truncate>
                    {it.remark}
                  </Text>
                )}
              </Box>
            ))}
          </Stack>
        </Stack>
      </ScrollArea>

      <Box p="sm" style={{ flexShrink: 0, borderTop: '1px solid #e2e8f0' }}>
        <Button size="md" fullWidth variant="default" onClick={onClose}>
          Close
        </Button>
      </Box>
    </Box>
  );
};
