import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
  IconBrandWhatsapp,
  IconHistory,
  IconMinus,
  IconPlus,
  IconSearch,
  IconShoppingCartPlus,
} from "@tabler/icons-react";
import {
  ActionIcon,
  Box,
  Button,
  Card,
  Center,
  Divider,
  Grid,
  Group,
  Image,
  Loader,
  Select,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { fetchRetailProducts } from "../api";
import { useShopCart } from "../ShopContext";

export function ShopPage() {
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);
  const [brandFilter, setBrandFilter] = useState<string | null>(null);
  const { cart, updateQty, authPhone, setLoginModalOpen } = useShopCart();

  const productsQuery = useQuery({
    queryKey: ["retail-products"],
    queryFn: fetchRetailProducts,
  });

  const products = productsQuery.data || [];

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const p of products) if (p.category) set.add(p.category);
    return Array.from(set).sort();
  }, [products]);

  const brands = useMemo(() => {
    const set = new Set<string>();
    for (const p of products) {
      if (categoryFilter && p.category !== categoryFilter) continue;
      if (p.brand) set.add(p.brand);
    }
    return Array.from(set).sort();
  }, [products, categoryFilter]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (categoryFilter && p.category !== categoryFilter) return false;
      if (brandFilter && p.brand !== brandFilter) return false;
      if (q && !`${p.product_name} ${p.brand} ${p.category}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [products, categoryFilter, brandFilter, search]);

  const cartItems = Object.values(cart);

  return (
    <Stack gap="md" pb={cartItems.length > 0 ? 76 : 0}>
        <Group justify="space-between" align="center" wrap="wrap" gap="xs">
          <Group gap="xs" align="center" wrap="nowrap">
            <Title order={2}>Shop</Title>
            <Button
              variant="default"
              size="xs"
              leftSection={<IconHistory size={14} />}
              onClick={() => navigate({ to: "/history" })}
            >
              Orders
            </Button>
            {!authPhone && (
              <Button
                variant="light"
                color="green"
                size="xs"
                leftSection={<IconBrandWhatsapp size={14} />}
                onClick={() => setLoginModalOpen(true)}
              >
                Login
              </Button>
            )}
          </Group>

          <Group gap="xs" w={{ base: "100%", md: "auto" }} wrap="wrap">
            <Select
              size="sm"
              w={{ base: "48%", sm: 165 }}
              clearable
              placeholder="All Categories"
              data={categories}
              value={categoryFilter}
              onChange={(v) => {
                setCategoryFilter(v);
                setBrandFilter(null);
              }}
            />
            <Select
              size="sm"
              w={{ base: "48%", sm: 165 }}
              clearable
              placeholder="All Brands"
              data={brands}
              value={brandFilter}
              onChange={setBrandFilter}
            />
            <TextInput
              size="sm"
              w={{ base: "100%", sm: 220 }}
              placeholder="Search products..."
              leftSection={<IconSearch size={15} />}
              value={search}
              onChange={(e) => setSearch(e.currentTarget.value)}
            />
          </Group>
        </Group>

        {productsQuery.isLoading ? (
          <Center py="xl">
            <Loader size="sm" />
          </Center>
        ) : filtered.length === 0 ? (
          <Center py="xl">
            <Text size="sm" c="dimmed">
              No products found.
            </Text>
          </Center>
        ) : (
          <Grid>
            {filtered.map((p) => {
              const inCart = cart[p.sku]?.qty || 0;
              return (
                <Grid.Col key={p.id} span={{ base: 6, sm: 4, md: 3 }}>
                  <Card
                    withBorder
                    p={0}
                    radius="md"
                    h="100%"
                    style={{
                      overflow: "hidden",
                      display: "flex",
                      flexDirection: "column",
                      cursor: "pointer",
                    }}
                    onClick={() =>
                      navigate({ to: "/shop/$sku", params: { sku: encodeURIComponent(p.sku) } })
                    }
                  >
                    <Box
                      pos="relative"
                      bg="gray.0"
                      style={{ aspectRatio: "1 / 1", width: "100%", overflow: "hidden" }}
                    >
                      {p.image_url ? (
                        <Image
                          src={p.image_url}
                          pos="absolute"
                          inset={0}
                          w="100%"
                          h="100%"
                          fit="cover"
                        />
                      ) : (
                        <Center pos="absolute" inset={0} w="100%" h="100%">
                          <Text size="xs" c="dimmed">
                            No Image
                          </Text>
                        </Center>
                      )}
                      {p.brand && (
                        <Box
                          pos="absolute"
                          top={8}
                          left={8}
                          px={8}
                          py={3}
                          style={{
                            backgroundColor: "rgba(28, 43, 27, 0.9)",
                            borderRadius: 6,
                          }}
                        >
                          <Text size="xs" fw={700} c="white" tt="uppercase" lh={1.2}>
                            {p.brand}
                          </Text>
                        </Box>
                      )}
                    </Box>

                    <Stack gap="xs" p={{ base: "xs", sm: "md" }} flex={1} justify="space-between">
                      <Text size="sm" fw={600} lineClamp={2}>
                        {p.product_name}
                      </Text>

                      <Stack gap="xs">
                        <Divider />
                        <Group
                          justify="space-between"
                          align="center"
                          wrap="nowrap"
                          gap="xs"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Box>
                            <Group gap={6} align="baseline" wrap="nowrap">
                              <Text
                                size="md"
                                fw={700}
                                c="hsgGreen.8"
                                style={{ fontVariantNumeric: "tabular-nums" }}
                              >
                                ${p.retail_price.toFixed(2)}
                              </Text>
                              {p.b2c_cut_price && p.b2c_cut_price > p.retail_price && (
                                <Text
                                  span
                                  size="xs"
                                  c="dimmed"
                                  td="line-through"
                                  style={{ fontVariantNumeric: "tabular-nums" }}
                                >
                                  ${p.b2c_cut_price.toFixed(2)}
                                </Text>
                              )}
                            </Group>
                            {p.b2c_moq > 1 && (
                              <Text size="xs" c="dimmed">
                                Min. {p.b2c_moq}
                              </Text>
                            )}
                          </Box>

                          {inCart > 0 ? (
                            <Group gap={4} wrap="nowrap">
                              <ActionIcon size="sm" variant="default" onClick={() => updateQty(p, -1)}>
                                <IconMinus size={13} />
                              </ActionIcon>
                              <Text size="xs" fw={700} w={20} ta="center">
                                {inCart}
                              </Text>
                              <ActionIcon size="sm" variant="default" onClick={() => updateQty(p, 1)}>
                                <IconPlus size={13} />
                              </ActionIcon>
                            </Group>
                          ) : (
                            <ActionIcon
                              size="md"
                              variant="transparent"
                              color="hsgGreen"
                              aria-label="Add to Cart"
                              onClick={() => updateQty(p, 1)}
                            >
                              <IconShoppingCartPlus size={20} stroke={1.8} />
                            </ActionIcon>
                          )}
                        </Group>
                      </Stack>
                    </Stack>
                  </Card>
                </Grid.Col>
              );
            })}
          </Grid>
        )}
      </Stack>
  );
}
