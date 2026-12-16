import type { ReactNode } from "react";
import { Box, Group, Paper, Text } from "@mantine/core";

export interface PageHeaderProps {
  title: string;
  subtitle?: string;
  right?: ReactNode;
  bottom?: ReactNode;
}

export function PageHeader({ title, subtitle, right, bottom }: PageHeaderProps) {
  return (
    <Box
      style={{
        flexShrink: 0,
        borderBottom: "1px solid var(--mantine-color-default-border)",
      }}
    >
      <Group px="md" py="sm" justify="space-between" wrap="nowrap">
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
      {bottom}
    </Box>
  );
}

export interface PageBodyProps {
  children: ReactNode;
  scrollable?: boolean;
  mobileBottomPadding?: number | string;
}

export function PageBody({
  children,
  scrollable = false,
  mobileBottomPadding,
}: PageBodyProps) {
  return (
    <Box
      p="md"
      pb={
        scrollable && mobileBottomPadding !== undefined
          ? { base: mobileBottomPadding, sm: "md" }
          : "md"
      }
      flex={1}
      mih={0}
      style={{
        display: "flex",
        flexDirection: "column",
        overflowX: "hidden",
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
  headerBottom?: ReactNode;
  scrollable?: boolean;
  mobileBottomPadding?: number | string;
  children: ReactNode;
}

export function PageContainer({
  title,
  subtitle,
  headerRight,
  headerBottom,
  scrollable = false,
  mobileBottomPadding,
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
      <PageHeader
        title={title}
        subtitle={subtitle}
        right={headerRight}
        bottom={headerBottom}
      />
      <PageBody scrollable={scrollable} mobileBottomPadding={mobileBottomPadding}>
        {children}
      </PageBody>
    </Paper>
  );
}
