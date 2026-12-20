import { useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { IconBrandWhatsapp, IconHistory, IconLogout, IconRefresh } from "@tabler/icons-react";
import {
  Box,
  Button,
  Card,
  Center,
  Divider,
  Group,
  Loader,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { fetchCustomerOrders, fetchRetailProducts, type CustomerOrderRecord } from "../api";
import { useShopCart } from "../ShopContext";

function formatDateDMY(ms: number): string {
  if (!ms) return "-";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Singapore",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date(ms));
}

export function HistoryPage() {
  const navigate = useNavigate();
  const {
    authPhone,
    authName,
    setLoginModalOpen,
    logoutWhatsapp,
    setCartItems,
    localOrders,
    syncLocalOrders,
  } = useShopCart();

  const ordersQuery = useQuery({
    queryKey: ["retail-customer-orders", authPhone],
    queryFn: () => fetchCustomerOrders(authPhone),
    enabled: Boolean(authPhone),
  });

  useEffect(() => {
    if (authPhone && ordersQuery.data && ordersQuery.data.length > 0) {
      syncLocalOrders(ordersQuery.data);
    }
  }, [authPhone, ordersQuery.data, syncLocalOrders]);

  const productsQuery = useQuery({
    queryKey: ["retail-products"],
    queryFn: fetchRetailProducts,
  });

  const orders = useMemo(() => {
    if (!authPhone) return localOrders;
    const remote = ordersQuery.data || [];
    const map = new Map<string, CustomerOrderRecord>();
    for (const o of localOrders) map.set(o.doc_number, o);
    for (const o of remote) map.set(o.doc_number, o);
    return Array.from(map.values()).sort(
      (a, b) => Number(b.create_date || 0) - Number(a.create_date || 0)
    );
  }, [authPhone, localOrders, ordersQuery.data]);

  const handleReorder = (order: CustomerOrderRecord) => {
    const products = productsQuery.data || [];
    const bySku = new Map(products.map((p) => [p.sku, p]));
    const entries = [];
    for (const it of order.items || []) {
      const prod = bySku.get(it.sku);
      if (prod) {
        entries.push({
          product: prod,
          qty: Math.max(prod.b2c_moq || 1, Number(it.qty || 1)),
        });
      }
    }
    if (entries.length > 0) {
      setCartItems(entries);
      navigate({ to: "/cart" });
    }
  };

  return (
    <Stack gap="md">
      <Group justify="space-between" align="center" wrap="wrap" gap="xs">
        <Box>
          <Title order={2}>Order History</Title>
          {authPhone ? (
            <Text size="xs" c="dimmed">
              Signed in as {authName ? `${authName} · ` : ""}+{authPhone.replace(/^\+/, "")}
            </Text>
          ) : (
            <Text size="xs" c="dimmed">
              Showing orders saved on this device. Sign in with WhatsApp to sync across devices.
            </Text>
          )}
        </Box>
        {authPhone ? (
          <Button
            size="xs"
            variant="default"
            leftSection={<IconLogout size={14} />}
            onClick={logoutWhatsapp}
          >
            Sign Out
          </Button>
        ) : (
          <Button
            size="xs"
            color="green"
            leftSection={<IconBrandWhatsapp size={15} />}
            onClick={() => setLoginModalOpen(true)}
          >
            Login with WhatsApp
          </Button>
        )}
      </Group>

      {authPhone && ordersQuery.isLoading && orders.length === 0 ? (
        <Center py="xl">
          <Loader size="sm" />
        </Center>
      ) : orders.length === 0 ? (
        <Card withBorder p="xl" radius="md">
          <Stack align="center" gap="sm" ta="center">
            <IconHistory size={32} stroke={1.4} color="#1C2B1B" />
            <Text size="sm" c="dimmed">
              {authPhone
                ? "No orders found for this WhatsApp number yet."
                : "No orders found on this device. Login with WhatsApp to download your order history."}
            </Text>
            <Group gap="xs">
              {!authPhone && (
                <Button
                  size="sm"
                  color="green"
                  leftSection={<IconBrandWhatsapp size={16} />}
                  onClick={() => setLoginModalOpen(true)}
                >
                  Login with WhatsApp
                </Button>
              )}
              <Button size="sm" variant="default" onClick={() => navigate({ to: "/shop" })}>
                Start Shopping
              </Button>
            </Group>
          </Stack>
        </Card>
      ) : (
        <Stack gap="sm">
          {orders.map((order) => (
            <Card key={order.doc_number} withBorder p={{ base: "sm", sm: "md" }} radius="md">
              <Stack gap="xs">
                <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                  <Box>
                    <Text size="sm" fw={700}>
                      {order.doc_number}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {formatDateDMY(order.create_date)} · Receipt {order.or_number || "-"}
                    </Text>
                  </Box>
                  <Group gap="sm">
                    <Text size="xs" fw={600} c={order.payment_verified ? "teal.7" : "orange.7"}>
                      {order.status}
                    </Text>
                    <Text size="sm" fw={700} style={{ fontVariantNumeric: "tabular-nums" }}>
                      ${Number(order.grand_total || 0).toFixed(2)}
                    </Text>
                  </Group>
                </Group>

                <Divider />

                <Stack gap={4}>
                  {(order.items || []).map((it, idx) => (
                    <Group key={`${it.sku}-${idx}`} justify="space-between" wrap="nowrap">
                      <Text size="xs" lineClamp={1}>
                        {it.qty} × {it.product_name}
                      </Text>
                      <Text size="xs" c="dimmed" style={{ fontVariantNumeric: "tabular-nums" }}>
                        ${(Number(it.qty || 0) * Number(it.unit_price || 0)).toFixed(2)}
                      </Text>
                    </Group>
                  ))}
                </Stack>

                <Group justify="flex-end" pt={4}>
                  <Button
                    size="xs"
                    variant="default"
                    leftSection={<IconRefresh size={13} />}
                    onClick={() => handleReorder(order)}
                  >
                    Reorder
                  </Button>
                </Group>
              </Stack>
            </Card>
          ))}
        </Stack>
      )}
    </Stack>
  );
}
