import {
  Box,
  Button,
  Card,
  Center,
  Group,
  Image,
  SimpleGrid,
  Stack,
  Text,
  ThemeIcon,
  Title,
  useComputedColorScheme,
} from "@mantine/core";
import { IconLock, IconPackage } from "@tabler/icons-react";
import { useTerminalSession } from "../components/TerminalAuthGate";

export type OttRoute = "menu" | "orders";

interface MenuCardDef {
  id: Exclude<OttRoute, "menu">;
  permissionKey: string;
  title: string;
  description: string;
  icon: typeof IconPackage;
}

const MENU_CARDS: MenuCardDef[] = [
  {
    id: "orders",
    permissionKey: "Orders",
    title: "Orders",
    description:
      "Browse synced TikTok orders, seller SKUs, AWB printing, and order logs.",
    icon: IconPackage,
  },
];

export function MenuHubPage({ onNavigate }: { onNavigate: (route: OttRoute) => void }) {
  const { allowedPages, lockTerminal } = useTerminalSession();
  const colorScheme = useComputedColorScheme("light", { getInitialValueInEffect: true });

  const visibleCards = MENU_CARDS.filter(
    (c) => allowedPages.length === 0 || allowedPages.includes(c.permissionKey)
  );

  return (
    <Stack flex={1} justify="space-between" align="center" p="xl" gap="lg">
      <Box />

      <Stack w="100%" maw={440} align="center" gap="lg">
        {visibleCards.length === 0 ? (
          <Center py="xl">
            <Text size="sm" c="dimmed">
              No modules are enabled for this terminal. Contact an administrator.
            </Text>
          </Center>
        ) : (
          <SimpleGrid cols={1} spacing="lg" w="100%">
            {visibleCards.map((item) => {
              const Icon = item.icon;
              return (
                <Card
                  key={item.id}
                  withBorder
                  padding="xl"
                  radius="md"
                  onClick={() => onNavigate(item.id)}
                  style={{
                    cursor: "pointer",
                    transition: "transform 120ms ease, box-shadow 120ms ease",
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.transform = "translateY(-2px)";
                    e.currentTarget.style.boxShadow = "var(--mantine-shadow-sm)";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.transform = "none";
                    e.currentTarget.style.boxShadow = "none";
                  }}
                >
                  <Stack gap="md">
                    <ThemeIcon size={44} radius="md" variant="light" color="hsg">
                      <Icon size={22} stroke={1.7} />
                    </ThemeIcon>
                    <Box>
                      <Title order={4} mb={6}>
                        {item.title}
                      </Title>
                      <Text size="xs" c="dimmed" lh={1.5}>
                        {item.description}
                      </Text>
                    </Box>
                  </Stack>
                </Card>
              );
            })}
          </SimpleGrid>
        )}

        <Button
          variant="default"
          size="sm"
          leftSection={<IconLock size={15} />}
          onClick={lockTerminal}
        >
          Lock Terminal
        </Button>
      </Stack>

      <Stack align="center" gap="md" pb="sm">
        <Group justify="center" gap="xs">
          <Image
            src="/orbit-footer-logo.png"
            alt="Orbit"
            h={22}
            w="auto"
            fit="contain"
            style={{
              filter: colorScheme === "dark" ? "invert(1)" : undefined,
            }}
          />
          <Box>
            <Text size="11px" fw={600} lh={1.25}>
              HSG Global Pte Ltd
            </Text>
            <Text size="10px" c="dimmed" lh={1.25}>
              Orbit Tiktok Terminal - v1.0
            </Text>
          </Box>
        </Group>
      </Stack>
    </Stack>
  );
}
