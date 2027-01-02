import React, { useEffect, useState } from 'react';
import { Box, Button, Group, Modal, SimpleGrid, Stack, Text } from '@mantine/core';
import { evaluateQuickCalc } from '../../../../shared/lib/warehouseUtils';

interface QuickCalcModalProps {
  opened: boolean;
  onClose: () => void;
  initialValue?: number;
  packQty?: number;
  label?: string;
  onApply: (valueEa: number) => void;
}

const KEYS = [
  '7', '8', '9', '÷',
  '4', '5', '6', '×',
  '1', '2', '3', '-',
  '0', '(', ')', '+',
];

export const QuickCalcModal: React.FC<QuickCalcModalProps> = ({
  opened,
  onClose,
  initialValue = 0,
  packQty = 1,
  label = 'Quick Calculator',
  onApply,
}) => {
  const [expr, setExpr] = useState('');

  useEffect(() => {
    if (opened) {
      setExpr(initialValue > 0 ? String(initialValue) : '');
    }
  }, [opened, initialValue]);

  const evaluated = evaluateQuickCalc(expr);
  const roundedEa = evaluated !== null && evaluated >= 0 ? Math.round(evaluated) : null;

  return (
    <Modal opened={opened} onClose={onClose} title={label} centered size="sm" zIndex={1800}>
      <Stack gap="sm">
        <Box
          p="sm"
          bg="#F8FAFC"
          style={{
            borderRadius: 8,
            border: '1px solid #E2E8F0',
            textAlign: 'right',
          }}
        >
          <Text size="xs" c="dimmed" mih={18} style={{ wordBreak: 'break-all' }}>
            {expr || '0'}
          </Text>
          <Text size="xl" fw={700} c="#166534" style={{ fontVariantNumeric: 'tabular-nums' }}>
            {roundedEa !== null ? `${roundedEa} EA` : '—'}
          </Text>
        </Box>

        {packQty > 1 && (
          <Group gap="xs" grow>
            <Button
              size="xs"
              variant="default"
              onClick={() => setExpr((prev) => `${prev}${prev ? '+' : ''}1*${packQty}`)}
            >
              +1 CTN ({packQty})
            </Button>
            <Button
              size="xs"
              variant="default"
              onClick={() => setExpr((prev) => `${prev}*${packQty}`)}
            >
              × {packQty} (CTN→EA)
            </Button>
          </Group>
        )}

        <SimpleGrid cols={4} spacing={6}>
          {KEYS.map((k) => (
            <Button
              key={k}
              variant={['+', '-', '×', '÷'].includes(k) ? 'light' : 'default'}
              color={['+', '-', '×', '÷'].includes(k) ? 'green' : undefined}
              size="md"
              onClick={() => setExpr((prev) => prev + k)}
            >
              {k}
            </Button>
          ))}
        </SimpleGrid>

        <Group gap="xs" grow>
          <Button variant="default" color="red" onClick={() => setExpr('')}>
            Clear
          </Button>
          <Button variant="default" onClick={() => setExpr((prev) => prev.slice(0, -1))}>
            ⌫
          </Button>
          <Button
            bg="#166534"
            disabled={roundedEa === null}
            onClick={() => {
              if (roundedEa !== null) {
                onApply(roundedEa);
                onClose();
              }
            }}
          >
            Apply {roundedEa !== null ? `${roundedEa} EA` : ''}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
};
