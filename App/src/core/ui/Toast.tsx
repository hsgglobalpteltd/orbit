import React, { createContext, useContext, useState, useCallback } from 'react';
import {
  IconAlertCircle,
  IconAlertTriangle,
  IconCircleCheck,
  IconInfoCircle,
} from '@tabler/icons-react';
import { Box, Group, Paper, Text } from '@mantine/core';

export type ToastType = 'success' | 'error' | 'warning' | 'info';

interface ToastContextType {
  showToast: (message: string, type?: ToastType, duration?: number) => void;
}

const ToastContext = createContext<ToastContextType | undefined>(undefined);

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toast, setToast] = useState<{ id: number; message: string; type: ToastType } | null>(null);

  const showToast = useCallback((message: string, type: ToastType = 'info', duration: number = 3200) => {
    const id = Date.now();
    setToast({ id, message, type });

    setTimeout(() => {
      setToast((current) => (current?.id === id ? null : current));
    }, duration);
  }, []);

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      {toast && (
        <Box
          pos="fixed"
          top={20}
          left="50%"
          w="90%"
          maw={400}
          style={{
            transform: 'translateX(-50%)',
            zIndex: 999999,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            pointerEvents: 'none',
          }}
        >
          <Paper
            withBorder
            radius="lg"
            shadow="xl"
            px="md"
            py="sm"
            bg="#FFFFFF"
            style={{ pointerEvents: 'auto' }}
          >
            <Group gap="sm" wrap="nowrap" align="center">
              {toast.type === 'success' && <IconCircleCheck size={20} color="#10B981" style={{ flexShrink: 0 }} />}
              {toast.type === 'error' && <IconAlertCircle size={20} color="#EF4444" style={{ flexShrink: 0 }} />}
              {toast.type === 'warning' && <IconAlertTriangle size={20} color="#F59E0B" style={{ flexShrink: 0 }} />}
              {toast.type === 'info' && <IconInfoCircle size={20} color="#3B82F6" style={{ flexShrink: 0 }} />}
              <Text size="xs" fw={600} c="dark" lh={1.35}>
                {toast.message}
              </Text>
            </Group>
          </Paper>
        </Box>
      )}
    </ToastContext.Provider>
  );
};

export const useToast = () => {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return context;
};
