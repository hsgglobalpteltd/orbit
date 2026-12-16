import React from 'react';
import { IconLogout } from '@tabler/icons-react';
import { Box, Button, Group, Image, Text } from '@mantine/core';
import { useAuth } from '../context/AuthContext';
import { useOrbitAppVersions } from '../../../../shared/lib/useAppVersions';

interface FooterProps {
  showWelcome?: boolean;
  showLogout?: boolean;
  compact?: boolean;
  variant?: 'light' | 'dark';
}

export const Footer: React.FC<FooterProps> = ({
  showWelcome = true,
  showLogout = true,
  variant = 'light',
}) => {
  const { currentUser, logout } = useAuth();
  const appVersions = useOrbitAppVersions();
  const isDark = variant === 'dark';

  return (
    <Box
      component="footer"
      mt="auto"
      px="md"
      pt={12}
      bg={isDark ? undefined : '#F8FAFC'}
      ta="center"
      style={{
        flexShrink: 0,
        paddingBottom: 'max(48px, calc(32px + env(safe-area-inset-bottom, 0px)))',
      }}
    >
      {showWelcome && currentUser && (
        <Text size="11.5px" fw={500} c="dimmed" mb="xs">
          Welcome,{' '}
          <Text span fw={700} c="dark">
            {currentUser.name || 'User'}
          </Text>
        </Text>
      )}

      {showLogout && currentUser && (
        <Button
          variant="default"
          size="compact-xs"
          c="red.6"
          leftSection={<IconLogout size={14} stroke={2} />}
          onClick={logout}
          mb="sm"
        >
          Logout
        </Button>
      )}

      <Group w="100%" justify="center" align="center" gap="xs" wrap="nowrap">
        <Image
          src="/orbit-footer-logo.png"
          alt="Orbit"
          w={28}
          h={28}
          fit="contain"
          style={{
            flexShrink: 0,
            filter: isDark ? 'invert(1)' : undefined,
          }}
        />
        <Box ta="left" lh={1.3}>
          <Text size="11px" fw={600} c={isDark ? 'rgba(255,255,255,0.9)' : 'dark'} lh={1.3}>
            HSG Global Pte Ltd
          </Text>
          <Text size="10px" c={isDark ? 'rgba(255,255,255,0.6)' : 'dimmed'} lh={1.3}>
            {appVersions.oa_version}
          </Text>
        </Box>
      </Group>
    </Box>
  );
};
