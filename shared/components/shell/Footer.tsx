import { Box, Group, Image, Text } from "@mantine/core";

export interface ShellFooterProps {
  versionLabel: string;
  colorScheme: "light" | "dark";
}

export function Footer({ versionLabel, colorScheme }: ShellFooterProps) {
  return (
    <Group
      px="md"
      py="sm"
      gap="sm"
      wrap="nowrap"
      align="center"
      style={{ borderTop: "1px solid var(--mantine-color-default-border)" }}
    >
      <Image
        src="/orbit-footer-logo.png"
        alt="Orbit"
        h={30}
        w="auto"
        fit="contain"
        style={{
          flexShrink: 0,
          filter: colorScheme === "dark" ? "invert(1)" : undefined,
        }}
      />
      <Box miw={0} flex={1}>
        <Text size="xs" fw={600} lh={1.3} truncate>
          HSG Global Pte Ltd
        </Text>
        <Text size="11px" c="dimmed" lh={1.3} truncate>
          {versionLabel}
        </Text>
      </Box>
    </Group>
  );
}
