import React, { useEffect, useState } from 'react';
import { Box, Modal } from '@mantine/core';
import { IconBox } from '@tabler/icons-react';
import { WORKER_URL } from '../../core/api/client';
import { resolveProductImageUrl } from '../../../../shared/lib/warehouseUtils';

interface ProductThumbProps {
  src?: string | null;
  alt?: string;
  size?: number;
  previewable?: boolean;
}

export const ProductThumb: React.FC<ProductThumbProps> = ({
  src,
  alt = 'Product',
  size = 52,
  previewable = true,
}) => {
  const resolved = resolveProductImageUrl(src, WORKER_URL);
  const [failed, setFailed] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [resolved]);

  const canPreview = Boolean(previewable && resolved && !failed);

  return (
    <>
      <Box
        w={size}
        h={size}
        bg="#F1F5F9"
        onClick={
          canPreview
            ? (e) => {
                e.stopPropagation();
                setPreviewOpen(true);
              }
            : undefined
        }
        style={{
          width: size,
          height: size,
          minWidth: size,
          aspectRatio: '1 / 1',
          borderRadius: 8,
          overflow: 'hidden',
          border: '1px solid #E2E8F0',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
          cursor: canPreview ? 'pointer' : undefined,
        }}
      >
        {resolved && !failed ? (
          <img
            src={resolved}
            alt={alt}
            loading="lazy"
            onError={() => setFailed(true)}
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              display: 'block',
            }}
          />
        ) : (
          <IconBox size={Math.max(18, Math.round(size * 0.42))} stroke={1.6} color="#94A3B8" />
        )}
      </Box>

      {canPreview && (
        <Modal
          opened={previewOpen}
          onClose={() => setPreviewOpen(false)}
          title={alt}
          centered
          size="sm"
        >
          <Box
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              aspectRatio: '1 / 1',
              borderRadius: 8,
              overflow: 'hidden',
              backgroundColor: '#F8FAFC',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <img
              src={resolved}
              alt={alt}
              style={{
                width: '100%',
                height: '100%',
                objectFit: 'contain',
                display: 'block',
              }}
            />
          </Box>
        </Modal>
      )}
    </>
  );
};
