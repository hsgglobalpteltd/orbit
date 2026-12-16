import React, { useEffect, useState } from 'react';
import { Box, Stack, Text, useMantineColorScheme } from '@mantine/core';
import { AuthSplitLayout } from '../../../shared/components/AuthSplitLayout';
import { useOrbitAppVersions } from '../../../shared/lib/useAppVersions';

export const DesktopView: React.FC = () => {
  const { colorScheme, toggleColorScheme } = useMantineColorScheme();
  const appVersions = useOrbitAppVersions();
  const [currentUrl, setCurrentUrl] = useState('');

  useEffect(() => {
    setCurrentUrl(window.location.href);
  }, []);

  const qrUrl = currentUrl
    ? `https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(currentUrl)}`
    : '';

  return (
    <AuthSplitLayout
      versionLabel={appVersions.oa_version}
      colorScheme={colorScheme === 'dark' ? 'dark' : 'light'}
      onToggleColorScheme={() => toggleColorScheme()}
    >
      <Stack align="center" gap="md" ta="center">
        <Text size="lg" fw={800}>
          Mobile Access Only
        </Text>
        <Text size="sm" c="dimmed">
          This application is optimized for mobile devices. Scan the QR code below with your smartphone camera.
        </Text>
        {qrUrl && (
          <Box
            p="sm"
            bg="#FFFFFF"
            style={{
              border: '1px solid var(--mantine-color-default-border)',
              borderRadius: 'var(--mantine-radius-md)',
            }}
          >
            <img
              src={qrUrl}
              alt="Scan to open on mobile"
              style={{ width: 184, height: 184, display: 'block', objectFit: 'contain' }}
            />
          </Box>
        )}
        <Text size="xs" ff="monospace" c="dimmed" style={{ wordBreak: 'break-all' }}>
          {currentUrl}
        </Text>
      </Stack>
    </AuthSplitLayout>
  );
};
