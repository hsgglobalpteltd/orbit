import { useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams } from "@tanstack/react-router";
import {
  IconArrowLeft,
  IconChevronLeft,
  IconChevronRight,
  IconMinus,
  IconPlus,
  IconShoppingCart,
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
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { fetchRetailProducts } from "../api";
import { useShopCart } from "../ShopContext";

export function ProductDetailPage() {
  const { sku } = useParams({ strict: false }) as { sku?: string };
  const navigate = useNavigate();
  const { cart, updateQty } = useShopCart();
  const carouselRef = useRef<HTMLDivElement | null>(null);

  const productsQuery = useQuery({
    queryKey: ["retail-products"],
    queryFn: fetchRetailProducts,
  });

  const products = productsQuery.data || [];
  const product = useMemo(
    () => products.find((p) => p.sku === decodeURIComponent(sku || "")),
    [products, sku]
  );

  const relatedProducts = useMemo(() => {
    if (!product) return [];
    const sameBrand = products.filter((p) => p.sku !== product.sku && p.brand === product.brand);
    const others = products.filter((p) => p.sku !== product.sku && p.brand !== product.brand);
    return [...sameBrand, ...others].slice(0, 12);
  }, [products, product]);

  const scrollCarousel = (dir: -1 | 1) => {
    if (!carouselRef.current) return;
    carouselRef.current.scrollBy({ left: dir * 300, behavior: "smooth" });
  };

  if (productsQuery.isLoading) {
    return (
      <Center py="xl">
        <Loader size="sm" />
      </Center>
    );
  }

  if (!product) {
    return (
      <Stack gap="md" py="xl" align="flex-start">
        <Button
          variant="default"
          size="xs"
          leftSection={<IconArrowLeft size={14} />}
          onClick={() => navigate({ to: "/shop" })}
        >
          Back to Shop
        </Button>
        <Text size="sm" c="dimmed">
          Product not found.
        </Text>
      </Stack>
    );
  }

  const inCart = cart[product.sku]?.qty || 0;
  const totalCartCount = Object.values(cart).reduce((s, c) => s + c.qty, 0);

  return (
    <Stack gap="xl">
      <Group justify="space-between" align="center">
        <Button
          variant="default"
          size="xs"
          leftSection={<IconArrowLeft size={14} />}
          onClick={() => navigate({ to: "/shop" })}
        >
          Back to Shop
        </Button>
        <Button
          variant="light"
          size="xs"
          leftSection={<IconShoppingCart size={14} />}
          onClick={() => navigate({ to: "/cart" })}
        >
          View Cart ({totalCartCount})
        </Button>
      </Group>

      <Card withBorder p={{ base: "sm", sm: "lg" }} radius="md">
        <Grid align="center">
          <Grid.Col span={{ base: 12, md: 5 }}>
            <Box pos="relative" bg="gray.0" style={{ aspectRatio: "1 / 1", width: "100%", borderRadius: 8, overflow: "hidden" }}>
              {product.image_url ? (
                <Image src={product.image_url} pos="absolute" inset={0} w="100%" h="100%" fit="cover" />
              ) : (
                <Center pos="absolute" inset={0} w="100%" h="100%">
                  <Text size="xs" c="dimmed">
                    No Image
                  </Text>
                </Center>
              )}
              {product.brand && (
                <Box
                  pos="absolute"
                  top={12}
                  left={12}
                  px={10}
                  py={4}
                  style={{
                    backgroundColor: "rgba(28, 43, 27, 0.9)",
                    borderRadius: 6,
                  }}
                >
                  <Text size="xs" fw={700} c="white" tt="uppercase" lh={1.2}>
                    {product.brand}
                  </Text>
                </Box>
              )}
            </Box>
          </Grid.Col>

          <Grid.Col span={{ base: 12, md: 7 }}>
            <Stack gap="md">
              <Title order={2}>{product.product_name}</Title>

              <Group gap="sm" align="baseline">
                <Text size="xl" fw={700} c="hsgGreen.8" style={{ fontVariantNumeric: "tabular-nums" }}>
                  ${product.retail_price.toFixed(2)}
                </Text>
                {product.b2c_cut_price && product.b2c_cut_price > product.retail_price && (
                  <Text span size="md" c="dimmed" td="line-through" style={{ fontVariantNumeric: "tabular-nums" }}>
                    ${product.b2c_cut_price.toFixed(2)}
                  </Text>
                )}
              </Group>

              {product.b2c_moq > 1 && (
                <Text size="sm" c="dimmed">
                  Minimum order: {product.b2c_moq}
                </Text>
              )}

              {product.description && (
                <>
                  <Divider />
                  <Text size="sm" c="dimmed" style={{ whiteSpace: "pre-line" }}>
                    {product.description}
                  </Text>
                </>
              )}

              <Divider />

              <Group gap="md" align="center">
                {inCart > 0 ? (
                  <Group gap="xs">
                    <ActionIcon size="lg" variant="default" onClick={() => updateQty(product, -1)}>
                      <IconMinus size={16} />
                    </ActionIcon>
                    <Text size="md" fw={700} w={32} ta="center">
                      {inCart}
                    </Text>
                    <ActionIcon size="lg" variant="default" onClick={() => updateQty(product, 1)}>
                      <IconPlus size={16} />
                    </ActionIcon>
                  </Group>
                ) : (
                  <ActionIcon
                    size="lg"
                    variant="transparent"
                    color="hsgGreen"
                    aria-label="Add to Cart"
                    onClick={() => updateQty(product, 1)}
                  >
                    <IconShoppingCartPlus size={22} stroke={1.8} />
                  </ActionIcon>
                )}

                <Button variant="default" size="sm" onClick={() => navigate({ to: "/cart" })}>
                  Go to Cart & Checkout
                </Button>
              </Group>
            </Stack>
          </Grid.Col>
        </Grid>
      </Card>

      {relatedProducts.length > 0 && (
        <Stack gap="sm">
          <Group justify="space-between" align="center">
            <Title order={4}>More Products</Title>
            <Group gap="xs">
              <ActionIcon variant="default" size="sm" onClick={() => scrollCarousel(-1)}>
                <IconChevronLeft size={16} />
              </ActionIcon>
              <ActionIcon variant="default" size="sm" onClick={() => scrollCarousel(1)}>
                <IconChevronRight size={16} />
              </ActionIcon>
            </Group>
          </Group>

          <Box
            ref={carouselRef}
            style={{
              display: "flex",
              gap: 16,
              overflowX: "auto",
              paddingBottom: 8,
              scrollSnapType: "x mandatory",
            }}
          >
            {relatedProducts.map((p) => {
              const qtyInCart = cart[p.sku]?.qty || 0;
              return (
                <Card
                  key={p.id}
                  withBorder
                  p={0}
                  radius="md"
                  style={{
                    minWidth: 168,
                    maxWidth: 168,
                    flexShrink: 0,
                    overflow: "hidden",
                    display: "flex",
                    flexDirection: "column",
                    scrollSnapAlign: "start",
                    cursor: "pointer",
                  }}
                  onClick={() =>
                    navigate({ to: "/shop/$sku", params: { sku: encodeURIComponent(p.sku) } })
                  }
                >
                  <Box pos="relative" bg="gray.0" style={{ aspectRatio: "1 / 1", width: "100%", overflow: "hidden" }}>
                    {p.image_url ? (
                      <Image src={p.image_url} pos="absolute" inset={0} w="100%" h="100%" fit="cover" />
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

                  <Stack gap="xs" p="sm" flex={1} justify="space-between">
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
                            <Text size="sm" fw={700} c="hsgGreen.8" style={{ fontVariantNumeric: "tabular-nums" }}>
                              ${p.retail_price.toFixed(2)}
                            </Text>
                            {p.b2c_cut_price && p.b2c_cut_price > p.retail_price && (
                              <Text span size="xs" c="dimmed" td="line-through" style={{ fontVariantNumeric: "tabular-nums" }}>
                                ${p.b2c_cut_price.toFixed(2)}
                              </Text>
                            )}
                          </Group>
                        </Box>
                        {qtyInCart > 0 ? (
                          <Group gap={4} wrap="nowrap">
                            <ActionIcon size="xs" variant="default" onClick={() => updateQty(p, -1)}>
                              <IconMinus size={12} />
                            </ActionIcon>
                            <Text size="xs" fw={700} w={18} ta="center">
                              {qtyInCart}
                            </Text>
                            <ActionIcon size="xs" variant="default" onClick={() => updateQty(p, 1)}>
                              <IconPlus size={12} />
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
                            <IconShoppingCartPlus size={18} stroke={1.8} />
                          </ActionIcon>
                        )}
                      </Group>
                    </Stack>
                  </Stack>
                </Card>
              );
            })}
          </Box>
        </Stack>
      )}
    </Stack>
  );
}
