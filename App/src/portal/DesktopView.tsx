import React, { useEffect, useState } from 'react';
import { Box, Center, Paper, Stack, Text } from '@mantine/core';

export const DesktopView: React.FC = () => {
  const [currentUrl, setCurrentUrl] = useState('');

  useEffect(() => {
    setCurrentUrl(window.location.href);
  }, []);

  const qrUrl = currentUrl
    ? `https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(currentUrl)}`
    : '';

  return (
    <Center mih="100vh" w="100vw" bg="#F1F5F9" p="xl">
      <Paper withBorder radius="lg" shadow="md" p="xl" maw={420} w="100%" ta="center">
        <Stack align="center" gap="md">
          <img
            src="/logo-official.png"
            alt="HSG Global"
            style={{ width: 150, height: 'auto', objectFit: 'contain' }}
          />
          <Text size="lg" fw={800} c="dark">
            Mobile Access Only
          </Text>
          <Text size="sm" c="dimmed">
            This application is optimized for mobile devices. Scan the QR code below with your smartphone camera.
          </Text>
          {qrUrl && (
            <Box p="sm" bg="#F8FAFC" style={{ border: '1px solid #E2E8F0', borderRadius: 12 }}>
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
      </Paper>
    </Center>
  );
};
