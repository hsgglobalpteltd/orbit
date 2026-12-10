import React from 'react';
import { ActionIcon, Box, Button, Drawer, Stack, Text, UnstyledButton } from '@mantine/core';
import { IconLogout, IconX } from '@tabler/icons-react';

export interface AppDrawerItem {
  id: string;
  label: string;
  icon: React.ReactNode;
  active?: boolean;
  hidden?: boolean;
  onClick: () => void;
}

interface AppDrawerProps {
  opened: boolean;
  onClose: () => void;
  items: AppDrawerItem[];
  exitLabel?: string;
  onExit: () => void;
  logoSrc?: string;
  size?: string | number;
}

export const AppDrawer: React.FC<AppDrawerProps> = ({
  opened,
  onClose,
  items,
  exitLabel = 'Exit App',
  onExit,
  logoSrc = '/logo-official.png',
  size = '260px',
}) => {
  return (
    <Drawer
      opened={opened}
      onClose={onClose}
      size={size}
      padding={0}
      withCloseButton={false}
      zIndex={1500}
      styles={{
        content: { height: '100dvh' },
        body: { height: '100%', padding: 0 },
      }}
    >
      <Stack h="100%" justify="space-between" gap={0}>
        <Box>
          <Box bg="#1C2818" style={{ position: 'relative' }}>
            <img
              src={logoSrc}
              alt="HSG Global"
              style={{ width: '100%', height: 'auto', objectFit: 'contain', display: 'block' }}
            />
            <ActionIcon
              variant="transparent"
              color="white"
              onClick={onClose}
              style={{ position: 'absolute', top: 8, right: 8 }}
              aria-label="Close menu"
            >
              <IconX size={18} />
            </ActionIcon>
          </Box>
          <Stack gap={0}>
            {items
              .filter((item) => !item.hidden)
              .map((item) => (
                <UnstyledButton
                  key={item.id}
                  w="100%"
                  px="md"
                  py="md"
                  bg={item.active ? '#F0FDF4' : 'white'}
                  onClick={() => {
                    item.onClick();
                    onClose();
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 14,
                    borderBottom: '1px solid #F1F5F9',
                  }}
                >
                  {item.icon}
                  <Text size="md" fw={600} c={item.active ? '#166534' : 'dark'}>
                    {item.label}
                  </Text>
                </UnstyledButton>
              ))}
          </Stack>
        </Box>
        <Box px="md" pt="sm" pb="sm" style={{ marginBottom: '12dvh' }}>
          <Button
            fullWidth
            color="red"
            variant="filled"
            leftSection={<IconLogout size={16} />}
            onClick={onExit}
          >
            {exitLabel}
          </Button>
        </Box>
      </Stack>
    </Drawer>
  );
};
