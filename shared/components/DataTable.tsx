import React from "react";
import { Box, Center, Group, Loader, Pagination, Select, Table, Text } from "@mantine/core";

export interface TablePaginationFooterProps {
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
        <Text size="xs" c="dimmed">
          Page {page} of {totalPages}
        </Text>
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

export interface DataTableProps {
  /** Table.Tr header row(s) */
  header: React.ReactNode;
  /** Table.Tr body row(s) */
  children: React.ReactNode;
  /** Whether data is currently loading */
  loading?: boolean;
  /** Whether the filtered/paged dataset is empty */
  empty?: boolean;
  /** Text shown when empty */
  emptyText?: string;
  /** Built-in pagination footer rendered inside the bottom of the bordered container */
  pagination?: TablePaginationFooterProps;
  /** Optional custom footer rendered inside the bottom of the bordered container */
  footer?: React.ReactNode;
  /** Optional minimum table width to enable horizontal scrolling */
  minWidth?: number;
}

/**
 * Standard Orbit bordered table container with fixed header, centered
 * loading/empty states, striped scrollable body, and built-in pagination footer.
 */
export function DataTable({
  header,
  children,
  loading = false,
  empty = false,
  emptyText = "No records found.",
  pagination,
  footer,
  minWidth,
}: DataTableProps) {
  return (
    <Box
      flex={1}
      mih={0}
      style={{
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
        border: "1px solid var(--mantine-color-default-border)",
        borderRadius: "var(--mantine-radius-default)",
      }}
    >
      {loading ? (
        <>
          <Table verticalSpacing="xs" style={{ tableLayout: "fixed", width: "100%" }}>
            <Table.Thead bg="var(--mantine-color-body)">{header}</Table.Thead>
          </Table>
          <Center flex={1}>
            <Loader size="sm" />
          </Center>
        </>
      ) : empty ? (
        <>
          <Table verticalSpacing="xs" style={{ tableLayout: "fixed", width: "100%" }}>
            <Table.Thead bg="var(--mantine-color-body)">{header}</Table.Thead>
          </Table>
          <Center flex={1}>
            <Text size="sm" c="dimmed">
              {emptyText}
            </Text>
          </Center>
        </>
      ) : (
        <Box flex={1} className="orbit-hide-x-scrollbar" style={{ overflow: "auto" }}>
          <style>{`.orbit-hide-x-scrollbar::-webkit-scrollbar:horizontal { height: 0; display: none; }`}</style>
          <Table
            striped
            highlightOnHover
            stickyHeader
            verticalSpacing="xs"
            style={{ tableLayout: "fixed", width: "100%", ...(minWidth ? { minWidth } : {}) }}
          >
            <Table.Thead bg="var(--mantine-color-body)">{header}</Table.Thead>
            <Table.Tbody>{children}</Table.Tbody>
          </Table>
        </Box>
      )}

      {pagination ? <TablePaginationFooter {...pagination} /> : footer}
    </Box>
  );
}
