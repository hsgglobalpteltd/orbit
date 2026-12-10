import { Box, Group, Pagination, Select, Text } from "@/ui";

interface TablePaginationFooterProps {
  page: number;
  totalPages: number;
  pageSize: string;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: string) => void;
  totalCount: number;
  countLabel: string;
  pageSizeOptions?: string[];
}

export function TablePaginationFooter({
  page,
  totalPages,
  pageSize,
  onPageChange,
  onPageSizeChange,
  totalCount,
  countLabel,
  pageSizeOptions = ["15", "30", "100", "300"],
}: TablePaginationFooterProps) {
  return (
    <Box
      px="md"
      py="xs"
      style={{
        display: "grid",
        gridTemplateColumns: "1fr auto 1fr",
        alignItems: "center",
        gap: 12,
        borderTop: "1px solid var(--mantine-color-default-border)",
      }}
    >
      <Group gap="xs" align="center">
        <Text size="xs" c="dimmed">
          Page {page} of {totalPages}
        </Text>
        <Select
          aria-label="Rows per page"
          data={pageSizeOptions.map((v) => ({ value: v, label: `${v} / page` }))}
          value={pageSize}
          onChange={(val) => {
            onPageSizeChange(val || pageSizeOptions[0] || "15");
            onPageChange(1);
          }}
          w={120}
          size="xs"
        />
      </Group>
      <Text size="xs" c="dimmed" ta="center">
        {totalCount} {countLabel}
      </Text>
      <Group justify="flex-end">
        {totalPages > 1 && (
          <Pagination total={totalPages} value={page} onChange={onPageChange} size="xs" />
        )}
      </Group>
    </Box>
  );
}
