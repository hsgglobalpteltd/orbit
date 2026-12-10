import React, { useCallback, useEffect, useState } from 'react';
import {
  Box,
  Center,
  Group,
  Image,
  Loader,
  SimpleGrid,
  Stack,
  UnstyledButton,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconBackspace } from '@tabler/icons-react';
import { useAuth } from '../core/context/AuthContext';
import { Footer } from '../core/ui/Footer';

const KEYPAD_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'CLEAR', '0', 'BACK'] as const;

const QUICK_COLORS = [
  { name: 'Red', hex: '#DC2626' },
  { name: 'Blue', hex: '#2563EB' },
  { name: 'Green', hex: '#16A34A' },
  { name: 'Yellow', hex: '#EAB308' },
] as const;

const QUICK_SHAPES = ['Circle', 'Square', 'Triangle', 'Star'] as const;

function ShapeGlyph({ shape, color, size = 38 }: { shape: string; color: string; size?: number }) {
  switch (shape) {
    case 'Circle':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
          <circle cx="12" cy="12" r="9" />
        </svg>
      );
    case 'Square':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
          <rect x="4" y="4" width="16" height="16" rx="2" />
        </svg>
      );
    case 'Triangle':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
          <polygon points="12,3 21,20 3,20" />
        </svg>
      );
    case 'Star':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
          <polygon points="12,2 15.09,8.26 22,9.27 17,14.14 18.18,21.02 12,17.77 5.82,21.02 7,14.14 2,9.27 8.91,8.26" />
        </svg>
      );
    default:
      return null;
  }
}

export const PinAuthOverlay: React.FC = () => {
  const [step, setStep] = useState<'pin' | 'color' | 'shape'>('pin');
  const [quickColor, setQuickColor] = useState<string>('Blue');
  const [pin, setPin] = useState('');
  const [isError, setIsError] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const { loginWithQuickTap } = useAuth();

  const submitQuickTap = useCallback(
    async (color: string, shape: string, code: string) => {
      setIsSubmitting(true);
      const result = await loginWithQuickTap(color, shape, code);
      setIsSubmitting(false);

      if (!result.success) {
        setIsError(true);
        notifications.show({
          color: 'red',
          title: 'Login Failed',
          message: result.error || 'Invalid PIN, Color, or Shape.',
        });
        window.setTimeout(() => {
          setPin('');
          setStep('pin');
          setIsError(false);
        }, 450);
      }
    },
    [loginWithQuickTap]
  );

  const handleDigit = useCallback(
    (digit: string) => {
      if (isSubmitting || pin.length >= 4 || step !== 'pin') return;
      const next = pin + digit;
      setPin(next);
      setIsError(false);
      if (next.length === 4) {
        setStep('color');
      }
    },
    [isSubmitting, pin, step]
  );

  const handleBackspace = useCallback(() => {
    if (isSubmitting || step !== 'pin') return;
    setIsError(false);
    setPin((prev) => prev.slice(0, -1));
  }, [isSubmitting, step]);

  const handleClear = useCallback(() => {
    if (isSubmitting) return;
    setIsError(false);
    setPin('');
    setStep('pin');
  }, [isSubmitting]);

  useEffect(() => {
    if (step !== 'pin') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        handleDigit(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleBackspace();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        handleClear();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [step, handleDigit, handleBackspace, handleClear]);

  return (
    <Box
      pos="fixed"
      inset={0}
      bg="#1C2818"
      style={{
        zIndex: 10000,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
      }}
      px="lg"
      pt={104}
      pb="xs"
    >
      <Stack w="100%" maw={300} mx="auto" gap="xl" align="center" style={{ flex: 1, minHeight: 0 }}>
        <Image
          src="/logo-official.png"
          alt="HSG Global"
          w={280}
          h={125}
          fit="contain"
        />

        <Box w="100%" style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>

          {isSubmitting ? (
            <Center h={240}>
              <Loader color="white" size="sm" />
            </Center>
          ) : step === 'pin' ? (
            <Stack w="100%" gap="lg" align="center">
              <Group justify="center" gap="sm">
                {[0, 1, 2, 3].map((idx) => {
                  const filled = idx < pin.length;
                  return (
                    <Box
                      key={idx}
                      w={14}
                      h={14}
                      style={{
                        borderRadius: '50%',
                        backgroundColor: isError
                          ? '#F87171'
                          : filled
                          ? '#FFFFFF'
                          : 'rgba(255, 255, 255, 0.25)',
                        transition: 'background-color 150ms ease',
                      }}
                    />
                  );
                })}
              </Group>

              <SimpleGrid cols={3} spacing="md" w="100%" maw={236}>
                {KEYPAD_KEYS.map((key) => {
                  const isControl = key === 'CLEAR' || key === 'BACK';
                  return (
                    <UnstyledButton
                      key={key}
                      onClick={() => {
                        if (key === 'CLEAR') handleClear();
                        else if (key === 'BACK') handleBackspace();
                        else handleDigit(key);
                      }}
                      style={{
                        aspectRatio: '1 / 1',
                        width: '100%',
                        borderRadius: '50%',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: isControl
                          ? 'transparent'
                          : 'rgba(255, 255, 255, 0.12)',
                        color: '#FFFFFF',
                        fontSize: isControl ? 11 : 22,
                        fontWeight: 500,
                      }}
                    >
                      {key === 'BACK' ? <IconBackspace size={20} stroke={1.6} /> : key}
                    </UnstyledButton>
                  );
                })}
              </SimpleGrid>
            </Stack>
          ) : step === 'color' ? (
            <Stack w="100%" gap="lg" align="center">
              <SimpleGrid cols={2} spacing="md" w="100%" maw={220}>
                {QUICK_COLORS.map((c) => (
                  <UnstyledButton
                    key={c.name}
                    aria-label={c.name}
                    onClick={() => {
                      setQuickColor(c.name);
                      setStep('shape');
                    }}
                    style={{
                      aspectRatio: '1 / 1',
                      width: '100%',
                      borderRadius: 12,
                      backgroundColor: c.hex,
                      border: '2px solid rgba(255,255,255,0.25)',
                    }}
                  />
                ))}
              </SimpleGrid>

              <Center>
                <UnstyledButton
                  onClick={() => {
                    setPin('');
                    setStep('pin');
                  }}
                  style={{ color: '#FFFFFF', fontSize: 11, fontWeight: 500, padding: '6px 14px' }}
                >
                  BACK
                </UnstyledButton>
              </Center>
            </Stack>
          ) : (
            <Stack w="100%" gap="lg" align="center">
              <SimpleGrid cols={2} spacing="md" w="100%" maw={220}>
                {QUICK_SHAPES.map((s) => (
                  <UnstyledButton
                    key={s}
                    aria-label={s}
                    onClick={() => void submitQuickTap(quickColor, s, pin)}
                    style={{
                      aspectRatio: '1 / 1',
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      borderRadius: 12,
                      border: '2px solid rgba(255,255,255,0.45)',
                      backgroundColor: 'rgba(255,255,255,0.1)',
                    }}
                  >
                    <ShapeGlyph shape={s} color="#FFFFFF" size={44} />
                  </UnstyledButton>
                ))}
              </SimpleGrid>

              <Center>
                <UnstyledButton
                  onClick={() => setStep('color')}
                  style={{ color: '#FFFFFF', fontSize: 11, fontWeight: 500, padding: '6px 14px' }}
                >
                  BACK
                </UnstyledButton>
              </Center>
            </Stack>
          )}
        </Box>
      </Stack>

      <Footer variant="dark" showWelcome={false} showLogout={false} />
    </Box>
  );
};
