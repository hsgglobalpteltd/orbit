import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
  Button,
  Card,
  Group,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { fetchRetailSettings } from "../api";

export function HomePage() {
  const navigate = useNavigate();
  return (
    <Stack gap="xl">
      <Card withBorder radius="lg" p="xl" bg="hsgGreen.8" c="white">
        <Stack gap="md" maw={640}>
          <Text size="xs" tt="uppercase" fw={700} style={{ letterSpacing: "0.08em" }}>
            HSG Global Pte Ltd · Singapore
          </Text>
          <Title order={1}>Quality FMCG & Culinary Brands Across Singapore & Beyond</Title>
          <Text size="sm" c="gray.2">
            Connecting trusted food, beverage, and lifestyle brands directly to retailers, foodservice partners, and everyday households.
          </Text>
          <Group gap="sm" mt="xs">
            <Button color="white" c="hsgGreen.9" onClick={() => navigate({ to: "/shop" })}>
              Shop Retail (/shop)
            </Button>
            <Button variant="outline" color="white" onClick={() => navigate({ to: "/export" })}>
              Export & Distribution
            </Button>
          </Group>
        </Stack>
      </Card>

      <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="md">
        <Card withBorder p="lg">
          <Title order={4} mb="xs">Retail Storefront</Title>
          <Text size="sm" c="dimmed" mb="md">
            Order per-piece retail items directly online with PayNow / bank transfer and doorstep delivery.
          </Text>
          <Button variant="light" size="xs" onClick={() => navigate({ to: "/shop" })}>
            Go to Shop
          </Button>
        </Card>
        <Card withBorder p="lg">
          <Title order={4} mb="xs">Export & Distribution</Title>
          <Text size="sm" c="dimmed" mb="md">
            Regional export, wholesale fulfillment, and supermarket distribution across ASEAN.
          </Text>
          <Button variant="light" size="xs" onClick={() => navigate({ to: "/export" })}>
            Explore Export
          </Button>
        </Card>
        <Card withBorder p="lg">
          <Title order={4} mb="xs">About HSG Global</Title>
          <Text size="sm" c="dimmed" mb="md">
            Learn about our Singapore warehousing, logistics, and brand incubation capabilities.
          </Text>
          <Button variant="light" size="xs" onClick={() => navigate({ to: "/about" })}>
            About Us
          </Button>
        </Card>
      </SimpleGrid>
    </Stack>
  );
}

export function AboutPage() {
  return (
    <Stack gap="md">
      <Title order={2}>About Us</Title>
      <Text size="sm" c="dimmed">
        HSG Global Pte Ltd (UEN: 201627632D) is a Singapore-based brand distribution, warehousing, and retail fulfillment company. We partner with leading food and consumer brands to deliver reliable nationwide and regional supply.
      </Text>
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md" mt="sm">
        <Card withBorder p="md">
          <Title order={5} mb={4}>Brands · Market · Growth</Title>
          <Text size="xs" c="dimmed">
            From modern supermarkets and convenience chains to direct-to-consumer retail, our operations bridge inventory, cold/ambient storage, and last-mile delivery.
          </Text>
        </Card>
        <Card withBorder p="md">
          <Title order={5} mb={4}>Singapore Operations</Title>
          <Text size="xs" c="dimmed">
            Headquartered at Eunos Ave 8A with dedicated picking, packing, and delivery fleets serving retail outlets and direct consumers islandwide.
          </Text>
        </Card>
      </SimpleGrid>
    </Stack>
  );
}

export function ExportPage() {
  return (
    <Stack gap="md">
      <Title order={2}>Export & Wholesale</Title>
      <Text size="sm" c="dimmed">
        HSG Global supports international buyers, distributors, and importers with consolidated carton shipments, export documentation, and halal-certified culinary lines.
      </Text>
      <Card withBorder p="md">
        <Stack gap="xs">
          <Title order={5}>Export Capabilities</Title>
          <Text size="xs" c="dimmed">• Mixed-SKU container & air-freight consolidation from Singapore</Text>
          <Text size="xs" c="dimmed">• Commercial Invoice, Packing List, and Certificate of Origin support</Text>
          <Text size="xs" c="dimmed">• Dedicated account coordination for regional retail chains</Text>
        </Stack>
      </Card>
    </Stack>
  );
}

export function ContactPage() {
  const settingsQuery = useQuery({
    queryKey: ["retail-settings"],
    queryFn: fetchRetailSettings,
  });
  const s = settingsQuery.data;

  return (
    <Stack gap="md">
      <Title order={2}>Contact Us</Title>
      <Card withBorder p="lg">
        <Stack gap="xs">
          <Text size="sm" fw={700}>
            {s?.company_name || "HSG GLOBAL PTE LTD"}
          </Text>
          <Text size="xs" c="dimmed">
            Address: {s?.company_address || "NO. 9 EUNOS AVE 8A, #02-00, STIE BUILDING, SG 409461"}
          </Text>
          <Text size="xs" c="dimmed">
            Email: {s?.company_email || "sales@hsg-global.com"}
          </Text>
          <Text size="xs" c="dimmed">
            Phone: {s?.company_phone || "+65 8089 2248"}
          </Text>
        </Stack>
      </Card>
    </Stack>
  );
}
