import React from 'react';
import { Box, Button, Center, Group, Stack, Text } from '@mantine/core';
import { Footer } from '../../core/ui/Footer';
import { Header } from '../../core/ui/Header';
import { OrderItemCard } from '../../core/ui/OrderItemCard';
import { SlideToConfirmButton } from '../../core/ui/SlideToConfirmButton';

export interface ConfirmSlideItem {
  sku: string;
  product_name: string;
  uom?: string;
  qty: number;
  packing?: number;
  remark?: string;
  image_url?: string;
}

export interface ConfirmItemsSlidePageProps {
  headerTitle: string;
  chainName: string;
  locationName: string;
  addressLine: string;
  metaLine: string;
  appointmentLine?: string | null;
  mark: string;
  items: ConfirmSlideItem[];
  pickerImages?: string[];
  promptText: string;
  slideLabel: string;
  cancelLabel?: string;
  direction?: 'ltr' | 'rtl';
  color?: string;
  loading?: boolean;
  hideSlide?: boolean;
  secondaryActionLabel?: string;
  onSecondaryAction?: () => void;
  onImageClick?: (imageUrl: string, mark: string) => void;
  onBack: () => void;
  onRefresh: () => void;
  onConfirm: () => void;
}

function buildCtnText(item: ConfirmSlideItem): string {
  const qty = Number(item.qty || 0);
  const packing = Number(item.packing || 0);
  const hasSku = Boolean((item.sku || '').trim());
  if (!hasSku && packing <= 0) return '';
  const pack = packing || 1;
  const ctns = Number.isInteger(qty / pack) ? qty / pack : (qty / pack).toFixed(2);
  return `${ctns} CTN`;
}

export const ConfirmItemsSlidePage: React.FC<ConfirmItemsSlidePageProps> = ({
  headerTitle,
  chainName,
  locationName,
  addressLine,
  metaLine,
  appointmentLine,
  mark,
  items,
  pickerImages = [],
  promptText,
  slideLabel,
  cancelLabel = 'Cancel',
  direction = 'ltr',
  color = '#166534',
  loading = false,
  hideSlide = false,
  secondaryActionLabel,
  onSecondaryAction,
  onImageClick,
  onBack,
  onRefresh,
  onConfirm,
}) => {
  return (
    <Box
      h="100%"
      bg="#F8FAFC"
      style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
    >
      <Header
        title={headerTitle}
        showBack
        backLabel="Cancel"
        onBack={() => {
          if (!loading) onBack();
        }}
        onRefresh={onRefresh}
      />

      <Box
        flex={1}
        mih={0}
        style={{
          overflowY: 'auto',
          WebkitOverflowScrolling: 'touch',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        {/* Order Summary Header — matches Picker App */}
        <Box
          bg="white"
          px="md"
          py="sm"
          style={{ borderBottom: '1px solid #E2E8F0', flexShrink: 0 }}
        >
          <Group justify="space-between" align="flex-start" wrap="nowrap" gap="sm">
            <Stack gap={3} flex={1} miw={0} style={{ overflowWrap: 'anywhere' }}>
              <Text size="sm" fw={700} c="dark">
                {chainName || '-'}
              </Text>
              <Text size="xs" fw={600} c="dark.6">
                {locationName || '-'}
              </Text>
              <Text size="xs" c="dimmed">
                {addressLine || '-'}
              </Text>
              <Text size="xs" c="dark.5" mt={4}>
                {metaLine}
              </Text>
              {appointmentLine && (
                <Text size="xs" fw={600} c="#166534">
                  {appointmentLine}
                </Text>
              )}
            </Stack>
            {mark && (
              <Center
                w={44}
                h={44}
                bg="#F0FDF4"
                style={{
                  borderRadius: 10,
                  border: '1px solid #BBF7D0',
                  flexShrink: 0,
                }}
              >
                <Text size="xl" fw={900} c="#1C2818" lh={1}>
                  {mark}
                </Text>
              </Center>
            )}
          </Group>
        </Box>

        {/* Items List (no tick) + Picker Proof Photos */}
        <Stack gap="xs" p="sm" flex={1}>
          {items.length === 0 ? (
            <Center py="xl">
              <Text size="xs" c="dimmed">
                No items listed on this order.
              </Text>
            </Center>
          ) : (
            items.map((it, idx) => (
              <OrderItemCard
                key={`${it.sku || it.product_name}-${idx}`}
                mode="picking"
                sku={it.sku || '-'}
                productName={it.product_name}
                imageUrl={it.image_url}
                itemMark={`${mark || 'X'}${idx + 1}`}
                remark={it.remark}
                orderedQty={Number(it.qty || 0)}
                ctnText={buildCtnText(it)}
                checked={false}
                showCheckbox={false}
                onImageClick={onImageClick}
              />
            ))
          )}

          {pickerImages.length > 0 && (
            <Stack gap="xs" mt={4}>
              <Text size="xs" fw={700} c="dark.6">
                Picking Proof Photos
              </Text>
              {pickerImages.map((imgUrl, idx) => (
                <img
                  key={`${imgUrl}-${idx}`}
                  src={imgUrl}
                  alt={`Picker proof ${idx + 1}`}
                  loading="lazy"
                  onClick={() => onImageClick?.(imgUrl, mark || '')}
                  style={{
                    width: '100%',
                    height: 'auto',
                    display: 'block',
                    borderRadius: 10,
                    border: '1px solid #E2E8F0',
                    backgroundColor: '#FFFFFF',
                    cursor: onImageClick ? 'zoom-in' : 'default',
                  }}
                />
              ))}
            </Stack>
          )}
        </Stack>
      </Box>

      {/* Bottom Slide Bar + Cancel / Back Button */}
      <Stack
        gap={6}
        px="md"
        py="sm"
        bg="white"
        style={{ borderTop: '1px solid #E2E8F0', flexShrink: 0 }}
      >
        {!hideSlide && (
          <>
            <Text size="xs" fw={600} c="dark.6" ta="center">
              {promptText}
            </Text>
            <SlideToConfirmButton
              label={slideLabel}
              direction={direction}
              color={color}
              loading={loading}
              disabled={loading}
              onConfirm={onConfirm}
            />
          </>
        )}
        {hideSlide && onSecondaryAction && secondaryActionLabel ? (
          <Group gap="xs" wrap="nowrap" w="100%">
            <Button
              size="sm"
              variant="default"
              disabled={loading}
              style={{ flex: '0 0 60%' }}
              onClick={onBack}
            >
              {cancelLabel}
            </Button>
            <Button
              size="sm"
              variant="subtle"
              color="red"
              loading={loading}
              style={{ flex: 1 }}
              onClick={onSecondaryAction}
            >
              {secondaryActionLabel}
            </Button>
          </Group>
        ) : (
          <Button
            fullWidth
            size="sm"
            variant={hideSlide ? 'default' : 'subtle'}
            color={hideSlide ? undefined : 'red'}
            disabled={loading}
            onClick={onBack}
          >
            {cancelLabel}
          </Button>
        )}
      </Stack>

      <Footer showWelcome={false} showLogout={false} compact />
    </Box>
  );
};
