import type { ReactNode } from "react";
import { Box, Group, Paper, Text } from "@mantine/core";

export interface PageShellProps {
  title: string;
  subtitle?: string;
  rightSection?: ReactNode;
  children: ReactNode;
}

/**
 * Standard Project 12-style card frame with a fixed top header and
 * an independently scrollable body (no full-page window scroll).
 */
export function PageShell({
  title,
  subtitle,
  rightSection,
  children,
}: PageShellProps) {
  return (
    <Paper
      withBorder
      h="100%"
      className="p11-page-shell"
      style={{
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
        minHeight: 0,
      }}
    >
      <Group
        px="md"
        py="sm"
        justify="space-between"
        wrap="nowrap"
        gap="sm"
        style={{
          borderBottom: "1px solid var(--mantine-color-default-border)",
          flexShrink: 0,
        }}
      >
        <Box miw={0}>
          <Text size="md" fw={700} truncate>
            {title}
          </Text>
          {subtitle && (
            <Text size="xs" c="dimmed" truncate>
              {subtitle}
            </Text>
          )}
        </Box>
        {rightSection}
      </Group>

      <Box
        p="md"
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          scrollbarGutter: "stable",
        }}
      >
        {children}
      </Box>
    </Paper>
  );
}
