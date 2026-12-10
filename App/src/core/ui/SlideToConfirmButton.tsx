import React, { useEffect, useRef, useState } from 'react';
import { Box, Center, Loader, Text } from '@mantine/core';
import { IconChevronsLeft, IconChevronsRight } from '@tabler/icons-react';

export interface SlideToConfirmButtonProps {
  label: string;
  disabled?: boolean;
  loading?: boolean;
  color?: string;
  direction?: 'ltr' | 'rtl';
  onConfirm: () => void;
}

export const SlideToConfirmButton: React.FC<SlideToConfirmButtonProps> = ({
  label,
  disabled = false,
  loading = false,
  color = '#166534',
  direction = 'ltr',
  onConfirm,
}) => {
  const trackRef = useRef<HTMLDivElement>(null);
  const [dragPct, setDragPct] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const draggingRef = useRef(false);
  const isRtl = direction === 'rtl';

  useEffect(() => {
    if (!loading && !draggingRef.current) {
      setDragPct(0);
    }
  }, [loading]);

  const updateFromClientX = (clientX: number) => {
    const track = trackRef.current;
    if (!track || disabled || loading) return;
    const rect = track.getBoundingClientRect();
    const thumbSize = 50;
    const maxTravel = Math.max(1, rect.width - thumbSize - 8);
    const rawOffset = isRtl
      ? rect.right - clientX - thumbSize / 2 - 4
      : clientX - rect.left - thumbSize / 2 - 4;
    const offset = Math.min(maxTravel, Math.max(0, rawOffset));
    setDragPct((offset / maxTravel) * 100);
  };

  const finishDrag = () => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setIsDragging(false);
    if (dragPct >= 80 && !disabled && !loading) {
      setDragPct(100);
      onConfirm();
    } else {
      setDragPct(0);
    }
  };

  const thumbPosExpr = `calc(4px + ${(dragPct / 100) * 1} * (100% - 58px))`;

  return (
    <Box
      ref={trackRef}
      h={58}
      bg={color}
      style={{
        position: 'relative',
        borderRadius: 12,
        overflow: 'hidden',
        userSelect: 'none',
        touchAction: 'none',
        opacity: disabled ? 0.6 : 1,
      }}
      onPointerMove={(e) => {
        if (draggingRef.current) updateFromClientX(e.clientX);
      }}
      onPointerUp={(e) => {
        if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
        finishDrag();
      }}
      onPointerCancel={(e) => {
        if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
        finishDrag();
      }}
    >
      <Center h="100%" px={60} style={{ pointerEvents: 'none' }}>
        <Text size="sm" fw={700} c="white" ta="center">
          {loading ? 'Submitting...' : label}
        </Text>
      </Center>

      <Center
        w={50}
        h={50}
        bg="white"
        style={{
          position: 'absolute',
          top: 4,
          ...(isRtl ? { right: thumbPosExpr } : { left: thumbPosExpr }),
          borderRadius: 9,
          cursor: disabled || loading ? 'not-allowed' : 'grab',
          transition: isDragging ? 'none' : isRtl ? 'right 180ms ease' : 'left 180ms ease',
          boxShadow: '0 2px 6px rgba(0,0,0,0.2)',
        }}
        onPointerDown={(e) => {
          if (disabled || loading) return;
          e.stopPropagation();
          draggingRef.current = true;
          setIsDragging(true);
          trackRef.current?.setPointerCapture?.(e.pointerId);
          updateFromClientX(e.clientX);
        }}
      >
        {loading ? (
          <Loader size="xs" color="hsgGreen" />
        ) : isRtl ? (
          <IconChevronsLeft size={24} color={color} />
        ) : (
          <IconChevronsRight size={24} color={color} />
        )}
      </Center>
    </Box>
  );
};
