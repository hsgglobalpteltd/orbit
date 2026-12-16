import React, { useState } from 'react';
import { IconChevronLeft, IconRefresh } from '@tabler/icons-react';
import { ActionIcon, Box, Group, Text, UnstyledButton } from '@mantine/core';

interface HeaderProps {
  title?: React.ReactNode;
  showBack?: boolean;
  backLabel?: string;
  onBack?: () => void;
  leftAction?: React.ReactNode;
  rightAction?: React.ReactNode;
  onRefresh?: () => void | Promise<void>;
  showRefresh?: boolean;
}

export const Header: React.FC<HeaderProps> = ({
  title = 'Orbit Apps',
  showBack = false,
  backLabel = 'Back',
  onBack,
  leftAction,
  rightAction,
  onRefresh,
  showRefresh = true,
}) => {
  const [isSpinning, setIsSpinning] = useState<boolean>(false);

  const handleRefresh = async () => {
    if (isSpinning) return;
    setIsSpinning(true);
    try {
      if (onRefresh) {
        await onRefresh();
      }
      window.dispatchEvent(new CustomEvent('app-refresh'));
      window.dispatchEvent(new CustomEvent('db-refresh'));
    } catch (err) {
      console.error('Refresh error:', err);
    } finally {
      setTimeout(() => setIsSpinning(false), 600);
    }
  };

  return (
    <Box
      component="header"
      h={44}
      w="100%"
      bg="#1C2818"
      c="#FFFFFF"
      pos="relative"
      px="sm"
      style={{
        flexShrink: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 50,
        userSelect: 'none',
      }}
    >
      {/* Left Action: Back Button or Custom Left Action */}
      {showBack && onBack ? (
        <UnstyledButton
          onClick={onBack}
          aria-label="Back"
          pos="absolute"
          left={8}
          top="50%"
          c="#FFFFFF"
          style={{
            transform: 'translateY(-50%)',
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            padding: 6,
            fontSize: 12,
            fontWeight: 600,
          }}
        >
          <IconChevronLeft size={18} stroke={2.4} />
          <span>{backLabel}</span>
        </UnstyledButton>
      ) : leftAction ? (
        <Group
          pos="absolute"
          left={8}
          top="50%"
          gap={4}
          style={{ transform: 'translateY(-50%)' }}
        >
          {leftAction}
        </Group>
      ) : null}

      {/* Center: Title */}
      <Text size="15px" fw={700} c="#FFFFFF" maw={230} truncate ta="center">
        {title}
      </Text>

      {/* Right Action: Custom Action + Always Present Fresh (Refresh) Button */}
      <Group
        pos="absolute"
        right={10}
        top="50%"
        gap={4}
        style={{ transform: 'translateY(-50%)' }}
      >
        {rightAction}
        {showRefresh && (
          <ActionIcon
            variant="transparent"
            c={isSpinning ? 'blue.4' : '#FFFFFF'}
            onClick={handleRefresh}
            disabled={isSpinning}
            aria-label="Refresh page or data"
            title="Refresh"
          >
            <IconRefresh
              size={18}
              stroke={2.2}
              style={{
                transition: 'transform 600ms linear',
                transform: isSpinning ? 'rotate(360deg)' : undefined,
              }}
            />
          </ActionIcon>
        )}
      </Group>
    </Box>
  );
};
