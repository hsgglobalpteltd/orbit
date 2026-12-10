import type { ReactNode } from "react";
import { Box, Group, Paper, Text } from "@/ui";

export interface PageHeaderProps {
  title: string;
  subtitle?: string;
  right?: ReactNode;
}

export function PageHeader({ title, subtitle, right }: PageHeaderProps) {
  return (
    <Group
      px="md"
      py="sm"
      justify="space-between"
      wrap="nowrap"
      style={{
        flexShrink: 0,
        borderBottom: "1px solid var(--mantine-color-default-border)",
      }}
    >
      <Box>
        <Text size="md" fw={700}>
          {title}
        </Text>
        {subtitle && (
          <Text size="xs" c="dimmed">
            {subtitle}
          </Text>
        )}
      </Box>
      {right}
    </Group>
  );
}

export interface PageBodyProps {
  children: ReactNode;
  scrollable?: boolean;
}

export function PageBody({ children, scrollable = false }: PageBodyProps) {
  return (
    <Box
      p="md"
      flex={1}
      mih={0}
      style={{
        display: "flex",
        flexDirection: "column",
        overflowY: scrollable ? "auto" : "hidden",
      }}
    >
      {children}
    </Box>
  );
}

export interface PageContainerProps {
  title: string;
  subtitle?: string;
  headerRight?: ReactNode;
  scrollable?: boolean;
  children: ReactNode;
}

export function PageContainer({
  title,
  subtitle,
  headerRight,
  scrollable = false,
  children,
}: PageContainerProps) {
  return (
    <Paper
      withBorder
      radius="md"
      h="100%"
      style={{
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
      }}
    >
      <PageHeader title={title} subtitle={subtitle} right={headerRight} />
      <PageBody scrollable={scrollable}>{children}</PageBody>
    </Paper>
  );
}
