import React, { useEffect, useRef, useState } from 'react';
import { Box, Button, Group, Modal, Stack, Text, TextInput } from '@mantine/core';
import { IconQrcode, IconX } from '@tabler/icons-react';
import Quagga from '@ericblade/quagga2';

interface BarcodeScannerModalProps {
  opened: boolean;
  onClose: () => void;
  onDetected: (code: string) => void;
  title?: string;
}

async function decodeVideoFrame(video: HTMLVideoElement): Promise<string> {
  try {
    const Detector = (
      window as unknown as {
        BarcodeDetector?: new (opts?: { formats?: string[] }) => {
          detect: (src: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>>;
        };
      }
    ).BarcodeDetector;
    if (Detector) {
      const detector = new Detector({
        formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'qr_code'],
      });
      const results = await detector.detect(video);
      const found = results.find((r) => r.rawValue)?.rawValue?.trim() || '';
      if (found) return found;
    }

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 480;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.8);

    return await new Promise<string>((resolve) => {
      Quagga.decodeSingle(
        {
          src: dataUrl,
          numOfWorkers: 0,
          inputStream: { size: 800 },
          decoder: {
            readers: [
              'ean_reader',
              'ean_8_reader',
              'upc_reader',
              'code_128_reader',
              'code_39_reader',
            ],
          },
          locate: true,
        },
        (res) => resolve(res?.codeResult?.code?.trim() || '')
      );
    });
  } catch {
    return '';
  }
}

export const BarcodeScannerModal: React.FC<BarcodeScannerModalProps> = ({
  opened,
  onClose,
  onDetected,
  title = 'Scan Barcode',
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanningRef = useRef(false);
  const onCloseRef = useRef(onClose);
  const onDetectedRef = useRef(onDetected);
  onCloseRef.current = onClose;
  onDetectedRef.current = onDetected;
  const [error, setError] = useState('');
  const [manualCode, setManualCode] = useState('');

  useEffect(() => {
    if (!opened) return;
    let cancelled = false;
    let intervalId: number | null = null;
    setError('');
    setManualCode('');

    const startCamera = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        intervalId = window.setInterval(async () => {
          if (cancelled || scanningRef.current || !videoRef.current) return;
          if (videoRef.current.readyState < 2) return;
          scanningRef.current = true;
          try {
            const code = await decodeVideoFrame(videoRef.current);
            if (code && !cancelled) {
              onDetectedRef.current(code);
              onCloseRef.current();
            }
          } finally {
            scanningRef.current = false;
          }
        }, 450);
      } catch {
        setError('Camera unavailable. Enter barcode or SKU manually below.');
      }
    };

    void startCamera();

    return () => {
      cancelled = true;
      if (intervalId !== null) window.clearInterval(intervalId);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [opened]);

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={title}
      centered
      size="sm"
      zIndex={1800}
    >
      <Stack gap="sm">
        <Box
          bg="#0F172A"
          h={220}
          style={{
            borderRadius: 8,
            overflow: 'hidden',
            position: 'relative',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <video
            ref={videoRef}
            playsInline
            muted
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          />
          <Box
            style={{
              position: 'absolute',
              inset: '32% 12%',
              border: '2px solid #22C55E',
              borderRadius: 6,
              pointerEvents: 'none',
            }}
          />
        </Box>
        {error && (
          <Text size="xs" c="orange.7">
            {error}
          </Text>
        )}
        <Group gap="xs" wrap="nowrap">
          <TextInput
            placeholder="Or type barcode / SKU..."
            size="sm"
            flex={1}
            leftSection={<IconQrcode size={16} />}
            value={manualCode}
            onChange={(e) => setManualCode(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && manualCode.trim()) {
                onDetected(manualCode.trim());
                onClose();
              }
            }}
          />
          <Button
            size="sm"
            bg="#166534"
            disabled={!manualCode.trim()}
            onClick={() => {
              if (manualCode.trim()) {
                onDetected(manualCode.trim());
                onClose();
              }
            }}
          >
            Use
          </Button>
        </Group>
        <Button
          variant="default"
          size="xs"
          leftSection={<IconX size={14} />}
          onClick={onClose}
        >
          Cancel
        </Button>
      </Stack>
    </Modal>
  );
};
