import React from 'react';
import {
  ActionIcon,
  Box,
  Center,
  Checkbox,
  Group,
  Paper,
  Stack,
  Text,
  Textarea,
} from '@mantine/core';
import { IconPhoto } from '@tabler/icons-react';

export interface OrderItemCardProps {
  sku: string;
  productName: string;
  imageUrl?: string;
  itemMark: string;
  remark?: string;
  orderedQty: number;
  ctnText?: string;
  mode: 'picking' | 'deliver';
  checked: boolean;
  showCheckbox?: boolean;
  onToggleCheck?: () => void;
  onImageClick?: (imageUrl: string, itemMark: string) => void;
  // Deliver / Handover mode props
  currentQty?: number;
  onAdjustQty?: (delta: -1 | 1) => void;
  discrepancyRemark?: string;
  onDiscrepancyRemarkChange?: (value: string) => void;
}

export const OrderItemCard: React.FC<OrderItemCardProps> = ({
  sku,
  productName,
  imageUrl,
  itemMark,
  remark,
  orderedQty,
  ctnText,
  mode,
  checked,
  showCheckbox = false,
  onToggleCheck,
  onImageClick,
  currentQty,
  onAdjustQty,
  discrepancyRemark = '',
  onDiscrepancyRemarkChange,
}) => {
  const effectiveQty = currentQty !== undefined ? currentQty : orderedQty;
  const isDiscrepancy = mode === 'deliver' && effectiveQty < orderedQty;
  const highlightChecked = mode === 'deliver' ? checked : showCheckbox && checked;

  return (
    <Stack gap={4}>
      <Paper
        withBorder
        radius="md"
        p="sm"
        onClick={mode === 'picking' && showCheckbox ? onToggleCheck : undefined}
        style={{
          cursor: mode === 'picking' && showCheckbox ? 'pointer' : 'default',
          backgroundColor: highlightChecked ? '#F0FDF4' : '#FFFFFF',
          borderColor: highlightChecked ? '#86EFAC' : '#E2E8F0',
        }}
      >
        <Group align="center" wrap="nowrap" gap="sm">
          <Box
            w={58}
            h={58}
            bg="#F8FAFC"
            onClick={(e) => {
              if (!imageUrl || !onImageClick) return;
              e.stopPropagation();
              onImageClick(imageUrl, itemMark);
            }}
            style={{
              aspectRatio: '1 / 1',
              position: 'relative',
              borderRadius: 8,
              overflow: 'hidden',
              border: '1px solid #E2E8F0',
              flexShrink: 0,
              cursor: imageUrl ? 'zoom-in' : 'inherit',
            }}
          >
            {imageUrl ? (
              <img
                src={imageUrl}
                alt={productName}
                loading="lazy"
                decoding="async"
                style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
              />
            ) : (
              <Center h="100%">
                <IconPhoto size={20} color="#94A3B8" />
              </Center>
            )}
            <Box
              px={5}
              py={2}
              style={{
                position: 'absolute',
                right: 2,
                bottom: 2,
                backgroundColor: 'rgba(28, 40, 24, 0.86)',
                borderRadius: 4,
              }}
            >
              <Text size="xs" fw={800} c="white" lh={1}>
                {itemMark}
              </Text>
            </Box>
          </Box>

          <Stack gap={2} flex={1} miw={0}>
            <Text size="xs" fw={700} c="dark" truncate>
              {sku || 'NO SKU'}
            </Text>
            <Text size="xs" c="dark.6" truncate>
              {productName}
            </Text>
            {remark && (
              <Text size="11px" c="orange.8" style={{ whiteSpace: 'pre-line' }}>
                Remark: {remark}
              </Text>
            )}
            {isDiscrepancy && (
              <Text size="10px" fw={700} c="red.7">
                Short: {effectiveQty}/{orderedQty}
              </Text>
            )}
          </Stack>

          {mode === 'picking' ? (
            <Group
              gap={6}
              align="center"
              justify="flex-end"
              wrap="nowrap"
              miw={showCheckbox ? 96 : 68}
              style={{ flexShrink: 0 }}
            >
              {showCheckbox && (
                <Checkbox
                  checked={checked}
                  onChange={() => {}}
                  color="hsgGreen"
                  size="sm"
                  tabIndex={-1}
                />
              )}
              <Stack gap={2} align="center" style={{ flexShrink: 0 }}>
                <Box
                  w={48}
                  h={32}
                  bg="#F8FAFC"
                  style={{
                    border: '1px solid #CBD5E1',
                    borderRadius: 6,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Text
                    size="sm"
                    fw={700}
                    c="dark"
                    ta="center"
                    style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}
                  >
                    {orderedQty}
                  </Text>
                </Box>
                {ctnText && (
                  <Text size="11px" c="dimmed" ta="center" style={{ whiteSpace: 'nowrap' }}>
                    {ctnText}
                  </Text>
                )}
              </Stack>
            </Group>
          ) : (
            <Group gap={6} align="center" wrap="nowrap" style={{ flexShrink: 0 }}>
              <Group
                gap={2}
                wrap="nowrap"
                style={{
                  opacity: checked ? 0.5 : 1,
                  pointerEvents: checked ? 'none' : 'auto',
                }}
              >
                <ActionIcon
                  size="sm"
                  variant="default"
                  onClick={() => onAdjustQty?.(-1)}
                  aria-label="Decrease quantity"
                >
                  -
                </ActionIcon>
                <Text
                  size="xs"
                  fw={700}
                  w={26}
                  ta="center"
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >
                  {effectiveQty}
                </Text>
                <ActionIcon
                  size="sm"
                  variant="default"
                  onClick={() => onAdjustQty?.(1)}
                  aria-label="Increase quantity"
                >
                  +
                </ActionIcon>
              </Group>
              <Checkbox
                checked={checked}
                onChange={onToggleCheck}
                color="hsgGreen"
                size="sm"
              />
            </Group>
          )}
        </Group>
      </Paper>

      {isDiscrepancy && (
        <Textarea
          size="xs"
          radius="md"
          minRows={2}
          value={discrepancyRemark}
          onChange={(e) => onDiscrepancyRemarkChange?.(e.currentTarget.value)}
          placeholder="Write reason for shortage / discrepancy... (Mandatory)"
          styles={{
            input: {
              borderColor: discrepancyRemark.trim() ? '#E2E8F0' : '#FCA5A5',
              backgroundColor: '#FFFBEB',
            },
          }}
        />
      )}
    </Stack>
  );
};
