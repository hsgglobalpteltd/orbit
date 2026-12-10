import React from 'react';
import { Box, Center, SimpleGrid, Stack, Text, UnstyledButton } from '@mantine/core';
import { IconPackage, IconShoppingBag, IconTruck } from '@tabler/icons-react';
import { APP_REGISTRY, type AppRegistryItem } from '../core/types/auth';
import { useAuth } from '../core/context/AuthContext';

interface AppsGridProps {
  onSelectApp: (app: AppRegistryItem) => void;
}

export const AppsGrid: React.FC<AppsGridProps> = ({ onSelectApp }) => {
  const { currentUser } = useAuth();

  const userRoles = Array.isArray(currentUser?.roles)
    ? currentUser.roles.map((r) => r.toLowerCase().trim())
    : [];
  const isFullAdmin = userRoles.some((r) =>
    ['director', 'administrator', 'admin', 'manager'].includes(r)
  );

  const hiddenApps = Array.isArray(currentUser?.hiddenApps)
    ? currentUser.hiddenApps.map((id) => id.toLowerCase().trim())
    : [];

  const authorizedApps = APP_REGISTRY.filter((app) => {
    if (hiddenApps.includes(app.id.toLowerCase().trim())) return false;
    if (isFullAdmin) return true;
    if (app.roles.includes('all')) return true;
    return app.roles.some((reqRole) => userRoles.includes(reqRole.toLowerCase().trim()));
  });

  if (authorizedApps.length === 0) {
    return (
      <Center py="xl" px="md">
        <Stack align="center" gap={4} ta="center">
          <Text size="sm" fw={700} c="dark">
            No Apps Assigned
          </Text>
          <Text size="xs" c="dimmed">
            You do not currently have any active app roles assigned. Please contact your system administrator.
          </Text>
        </Stack>
      </Center>
    );
  }

  return (
    <SimpleGrid cols={3} spacing="sm" w="100%">
      {authorizedApps.map((app) => (
        <UnstyledButton
          key={app.id}
          onClick={() => onSelectApp(app)}
          p="md"
          style={{
            aspectRatio: '1 / 1',
            backgroundColor: '#FFFFFF',
            border: '1px solid #E2E8F0',
            borderRadius: 10,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 10,
          }}
        >
          <Box
            w={46}
            h={46}
            style={{
              backgroundColor: app.bgLight,
              borderRadius: '50%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {app.iconName === 'Truck' ? (
              <IconTruck size={24} stroke={1.8} color={app.themeColor} />
            ) : app.iconName === 'ShoppingBag' ? (
              <IconShoppingBag size={24} stroke={1.8} color={app.themeColor} />
            ) : (
              <IconPackage size={24} stroke={1.8} color={app.themeColor} />
            )}
          </Box>
          <Text size="xs" fw={700} c="dark" ta="center" lh={1.2}>
            {app.label}
          </Text>
        </UnstyledButton>
      ))}
    </SimpleGrid>
  );
};
