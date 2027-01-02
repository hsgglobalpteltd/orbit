import { Button, Center, Stack, Text } from "@mantine/core";
import { IconArrowBackUp } from "@tabler/icons-react";
import { AnimatedOrbitLogo } from "./AnimatedOrbitLogo";

export interface UnderConstructionViewProps {
  title?: string;
  description?: string;
  onBack?: () => void;
  backLabel?: string;
}

export function UnderConstructionView({
  title = "Under Construction",
  description = "This page is currently under construction and will be available soon.",
  onBack,
  backLabel = "Go Back",
}: UnderConstructionViewProps) {
  return (
    <Center h="100%" w="100%" p="xl" style={{ minHeight: 360 }}>
      <Stack align="center" gap="sm" maw={380} ta="center">
        <AnimatedOrbitLogo height={44} />
        <Text size="lg" fw={700}>
          {title}
        </Text>
        <Text size="sm" c="dimmed">
          {description}
        </Text>
        {onBack && (
          <Button
            mt="xs"
            size="xs"
            variant="default"
            leftSection={<IconArrowBackUp size={14} stroke={1.6} />}
            onClick={onBack}
          >
            {backLabel}
          </Button>
        )}
      </Stack>
    </Center>
  );
}
