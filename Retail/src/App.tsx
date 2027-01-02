import { useEffect, useRef, useState } from "react";
import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useNavigate,
  useRouterState,
} from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useDisclosure } from "@mantine/hooks";
import { IconBrandWhatsapp, IconShoppingCart } from "@tabler/icons-react";
import QRCode from "qrcode";
import {
  Anchor,
  AppShell,
  Box,
  Burger,
  Button,
  Center,
  Container,
  Drawer,
  Group,
  Image,
  Loader,
  Modal,
  Paper,
  Stack,
  Text,
} from "@mantine/core";
import { AboutPage, ContactPage, ExportPage, HomePage } from "./pages/SitePages";
import { ShopPage } from "./pages/ShopPage";
import { ProductDetailPage } from "./pages/ProductDetailPage";
import { CartPage } from "./pages/CartPage";
import { HistoryPage } from "./pages/HistoryPage";
import { ShopProvider, useShopCart } from "./ShopContext";
import {
  fetchRetailSettings,
  initWhatsappLogin,
  pollWhatsappLogin,
  quoteRetailCart,
} from "./api";
import { UnderConstructionView } from "../../shared/components/UnderConstructionView";
import {
  fetchLiveStatusKeys,
  isBlockedUnderConstruction,
  resolveOrPageKey,
} from "../../shared/lib/underConstruction";

function RetailLayout() {
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const ucQuery = useQuery({
    queryKey: ["under-construction"],
    queryFn: () =>
      fetchLiveStatusKeys(
        import.meta.env.DEV ? "" : "https://orbit.hsgglobalpteltd.workers.dev"
      ),
    staleTime: 60_000,
  });
  const orPageKey = resolveOrPageKey(pathname);
  const isWholeOrBlocked = isBlockedUnderConstruction(ucQuery.data, "app:OR", null);
  const isOrPageBlocked = isBlockedUnderConstruction(ucQuery.data, "app:OR", orPageKey);
  const [drawerOpened, { toggle: toggleDrawer, close: closeDrawer }] = useDisclosure(false);
  const {
    cart,
    appliedCoupon,
    authPhone,
    loginModalOpen,
    setLoginModalOpen,
    loginWithWhatsapp,
  } = useShopCart();
  const cartItems = Object.values(cart);
  const cartCount = cartItems.reduce((s, c) => s + c.qty, 0);

  // Smart floating cart bar: moves up when footer enters viewport so it never covers footer
  const footerRef = useRef<HTMLDivElement | null>(null);
  const [floatingBottom, setFloatingBottom] = useState(16);

  useEffect(() => {
    const updateBottom = () => {
      if (!footerRef.current) {
        setFloatingBottom(16);
        return;
      }
      const rect = footerRef.current.getBoundingClientRect();
      const overlap = Math.max(0, window.innerHeight - rect.top);
      setFloatingBottom(Math.max(16, Math.round(overlap + 16)));
    };
    updateBottom();
    window.addEventListener("scroll", updateBottom, { passive: true });
    window.addEventListener("resize", updateBottom);
    return () => {
      window.removeEventListener("scroll", updateBottom);
      window.removeEventListener("resize", updateBottom);
    };
  }, [pathname, cartCount]);

  // WhatsApp Login Modal state
  const [waLoading, setWaLoading] = useState(false);
  const [waSession, setWaSession] = useState<{
    session_id: string;
    code: string;
    wa_url: string;
    qrDataUrl: string;
  } | null>(null);

  useEffect(() => {
    if (!loginModalOpen) {
      setWaSession(null);
      return;
    }
    let active = true;
    setWaLoading(true);
    initWhatsappLogin()
      .then(async (res) => {
        if (!active) return;
        const qrDataUrl = await QRCode.toDataURL(res.wa_url, { width: 200, margin: 1 });
        if (!active) return;
        setWaSession({
          session_id: res.session_id,
          code: res.code,
          wa_url: res.wa_url,
          qrDataUrl,
        });
      })
      .catch(() => {})
      .finally(() => {
        if (active) setWaLoading(false);
      });
    return () => {
      active = false;
    };
  }, [loginModalOpen]);

  useEffect(() => {
    if (!loginModalOpen || !waSession?.session_id) return;
    let active = true;
    const timer = setInterval(async () => {
      try {
        const res = await pollWhatsappLogin(waSession.session_id);
        if (res.status === "verified" && res.customer_phone && active) {
          clearInterval(timer);
          loginWithWhatsapp(res.customer_phone, res.customer_name || "");
          setLoginModalOpen(false);
          setWaSession(null);
        }
      } catch {
        // ignore polling error
      }
    }, 2000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [loginModalOpen, waSession, loginWithWhatsapp, setLoginModalOpen]);

  const settingsQuery = useQuery({
    queryKey: ["retail-settings"],
    queryFn: fetchRetailSettings,
  });

  const quoteQuery = useQuery({
    queryKey: [
      "retail-quote",
      cartItems.map((c) => ({ sku: c.product.sku, qty: c.qty, unit_price: c.product.retail_price })),
      appliedCoupon,
    ],
    queryFn: () =>
      quoteRetailCart({
        items: cartItems.map((c) => ({
          sku: c.product.sku,
          qty: c.qty,
          unit_price: c.product.retail_price,
        })),
        coupon_code: appliedCoupon || undefined,
      }),
    enabled: cartItems.length > 0 && pathname !== "/cart",
  });

  const fallbackSubtotal = cartItems.reduce((s, c) => s + c.qty * c.product.retail_price, 0);
  const floatingTotal = quoteQuery.data
    ? quoteQuery.data.grand_total
    : Math.round(fallbackSubtotal * 1.09 * 100) / 100;

  const companyName = settingsQuery.data?.company_name || "HSG Global Pte Ltd";
  const companyAddress =
    settingsQuery.data?.company_address ||
    "NO. 9 EUNOS AVE 8A, #02-00, STIE BUILDING, SINGAPORE 409461";
  const companyEmail = settingsQuery.data?.company_email || "sales@hsg-global.com";
  const companyPhone = settingsQuery.data?.company_phone || "+65 8089 2248";

  const navItems = [
    { to: "/", label: "Home" },
    { to: "/about", label: "About Us" },
    { to: "/export", label: "Export" },
    { to: "/contact", label: "Contact" },
    { to: "/shop", label: "Shop" },
  ];

  return (
    <AppShell header={{ height: { base: 56, sm: 84 } }} padding={0}>
      <style>{`html { scrollbar-gutter: stable; }`}</style>
      <AppShell.Header>
        <Container size="lg" h="100%" px={{ base: "sm", sm: "md" }}>
          {/* Mobile Header: Burger (left) | Centered Logo | Account/Login (right) */}
          <Box
            hiddenFrom="sm"
            h="100%"
            style={{
              display: "grid",
              gridTemplateColumns: "1fr auto 1fr",
              alignItems: "center",
            }}
          >
            <Group justify="flex-start">
              <Burger
                opened={drawerOpened}
                onClick={toggleDrawer}
                size="sm"
                aria-label="Toggle navigation"
              />
            </Group>

            <Group
              gap="xs"
              wrap="nowrap"
              style={{ cursor: "pointer" }}
              onClick={() => navigate({ to: "/" })}
            >
              <Text fw={800} size="md" lts={1.2} c="hsgGreen.9">
                HSG GLOBAL
              </Text>
            </Group>

            <Box />
          </Box>

          {/* Desktop Header: Centered Logo on top + Menu centered under Logo */}
          <Stack visibleFrom="sm" h="100%" justify="center" gap={6}>
            <Group
              gap="xs"
              justify="center"
              style={{ cursor: "pointer" }}
              onClick={() => navigate({ to: "/" })}
            >
              <Text fw={800} size="xl" lts={2} c="hsgGreen.9">
                HSG GLOBAL
              </Text>
            </Group>

            <Group justify="center" gap="lg">
              {navItems.map((item) => {
                const isActive =
                  item.to === "/shop"
                    ? pathname.startsWith("/shop")
                    : pathname === item.to;
                return (
                  <Anchor
                    key={item.to}
                    component="button"
                    type="button"
                    size="sm"
                    fw={600}
                    c={isActive ? "hsgGreen.9" : "dimmed"}
                    underline="never"
                    pb={2}
                    style={{
                      borderBottom: isActive
                        ? "2px solid #1C2B1B"
                        : "2px solid transparent",
                    }}
                    onClick={() => navigate({ to: item.to })}
                  >
                    {item.label}
                  </Anchor>
                );
              })}
            </Group>
          </Stack>
        </Container>
      </AppShell.Header>

      <Drawer
        opened={drawerOpened}
        onClose={closeDrawer}
        title="HSG Global Pte Ltd"
        size="xs"
        hiddenFrom="sm"
      >
        <Stack gap="sm">
          {navItems.map((item) => {
            const isActive =
              item.to === "/shop"
                ? pathname.startsWith("/shop")
                : pathname === item.to;
            return (
              <Anchor
                key={item.to}
                component="button"
                type="button"
                size="md"
                fw={isActive ? 700 : 500}
                c={isActive ? "hsgGreen.8" : "dimmed"}
                underline="never"
                ta="left"
                onClick={() => {
                  closeDrawer();
                  navigate({ to: item.to });
                }}
              >
                {item.label}
              </Anchor>
            );
          })}
        </Stack>
      </Drawer>

      <AppShell.Main
        style={{
          minHeight: "calc(100vh - 140px)",
          display: "flex",
          flexDirection: "column",
        }}
      >
        <Container
          size="lg"
          w="100%"
          flex={1}
          px={{ base: "sm", sm: "md" }}
          py={{ base: "sm", sm: "lg" }}
        >
          {isWholeOrBlocked || isOrPageBlocked ? <UnderConstructionView /> : <Outlet />}
        </Container>

        <Box
          ref={footerRef}
          component="footer"
          mt="xl"
          py="lg"
          style={{ borderTop: "1px solid var(--mantine-color-default-border)" }}
        >
          <Container size="lg" px={{ base: "sm", sm: "md" }}>
            <Stack gap="xs" align="center" ta="center">
              <Image src="/hsg-retail-logo.jpg" h={40} w={40} radius="md" fit="cover" />
              <Text size="sm" fw={700}>
                {companyName}
              </Text>
              <Text size="xs" c="dimmed">
                {companyAddress}
              </Text>
              <Group gap="md" justify="center" wrap="wrap">
                <Text size="xs" c="dimmed">
                  Email: {companyEmail}
                </Text>
                <Text size="xs" c="dimmed">
                  Tel: {companyPhone}
                </Text>
              </Group>
            </Stack>
          </Container>
        </Box>

        {cartCount > 0 && pathname !== "/cart" && (
          <Box
            pos="fixed"
            bottom={floatingBottom}
            left={0}
            right={0}
            px="sm"
            style={{ zIndex: 100, pointerEvents: "none", transition: "bottom 120ms ease-out" }}
          >
            <Paper
              shadow="lg"
              radius={999}
              px="lg"
              py="xs"
              mx="auto"
              maw={460}
              bg="hsgGreen.9"
              c="white"
              style={{ pointerEvents: "auto" }}
            >
              <Group justify="space-between" align="center" wrap="nowrap">
                <Group gap="sm" wrap="nowrap">
                  <IconShoppingCart size={18} />
                  <Box>
                    <Text size="xs" c="gray.3" lh={1.2}>
                      {cartCount} {cartCount === 1 ? "item" : "items"} in cart
                    </Text>
                    <Text size="sm" fw={700} lh={1.2} style={{ fontVariantNumeric: "tabular-nums" }}>
                      ${floatingTotal.toFixed(2)}
                    </Text>
                  </Box>
                </Group>
                <Button
                  size="xs"
                  radius={999}
                  px="md"
                  color="white"
                  variant="white"
                  c="hsgGreen.9"
                  onClick={() => navigate({ to: "/cart" })}
                >
                  View Cart
                </Button>
              </Group>
            </Paper>
          </Box>
        )}
      </AppShell.Main>

      <Modal
        opened={loginModalOpen}
        onClose={() => setLoginModalOpen(false)}
        title="Login with WhatsApp"
        size="sm"
        centered
      >
        {waLoading ? (
          <Center py="xl">
            <Loader size="sm" />
          </Center>
        ) : waSession ? (
          <Stack align="center" gap="md" ta="center">
            <Text size="xs" c="dimmed">
              Tap the button below or scan the QR code to send the verification message via
              WhatsApp. You will be signed in automatically.
            </Text>
            <Image src={waSession.qrDataUrl} w={180} h={180} radius="sm" />
            <Text size="sm" fw={700} ff="monospace">
              {waSession.code}
            </Text>
            <Button
              component="a"
              href={waSession.wa_url}
              target="_blank"
              rel="noopener noreferrer"
              fullWidth
              color="green"
              leftSection={<IconBrandWhatsapp size={18} />}
            >
              Open WhatsApp to Verify
            </Button>
          </Stack>
        ) : (
          <Text size="xs" c="red" ta="center">
            Could not initialize WhatsApp login. Please try again.
          </Text>
        )}
      </Modal>
    </AppShell>
  );
}

const rootRoute = createRootRoute({ component: RetailLayout });
const homeRoute = createRoute({ getParentRoute: () => rootRoute, path: "/", component: HomePage });
const aboutRoute = createRoute({ getParentRoute: () => rootRoute, path: "/about", component: AboutPage });
const exportRoute = createRoute({ getParentRoute: () => rootRoute, path: "/export", component: ExportPage });
const contactRoute = createRoute({ getParentRoute: () => rootRoute, path: "/contact", component: ContactPage });
const shopRoute = createRoute({ getParentRoute: () => rootRoute, path: "/shop", component: ShopPage });
const shopProductRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/shop/$sku",
  component: ProductDetailPage,
});
const cartRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/cart",
  component: CartPage,
});
const historyRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/history",
  component: HistoryPage,
});

const routeTree = rootRoute.addChildren([
  homeRoute,
  aboutRoute,
  exportRoute,
  contactRoute,
  shopRoute,
  shopProductRoute,
  cartRoute,
  historyRoute,
]);

const router = createRouter({ routeTree });

export function App() {
  return (
    <ShopProvider>
      <RouterProvider router={router} />
    </ShopProvider>
  );
}
