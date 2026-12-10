import { useEffect, useMemo, useState } from "react";
import { useOrbitAppVersions } from "../../shared/useAppVersions";
import {
  ActionIcon,
  Alert,
  Anchor,
  AppShell,
  AspectRatio,
  Box,
  Burger,
  Button,
  Card,
  Center,
  Divider,
  Flex,
  Group,
  Image,
  Loader,
  Modal,
  NavLink,
  NumberInput,
  Paper,
  PasswordInput,
  ScrollArea,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Textarea,
  TextInput,
  Tooltip,
  UnstyledButton,
  useComputedColorScheme,
  useMantineColorScheme,
} from "@mantine/core";
import { useDisclosure, useMediaQuery } from "@mantine/hooks";
import { notifications } from "@mantine/notifications";
import {
  IconCheck,
  IconClipboardList,
  IconFileDownload,
  IconLayoutSidebarLeftCollapse,
  IconLayoutSidebarLeftExpand,
  IconLogin,
  IconLogout,
  IconMail,
  IconMinus,
  IconMoon,
  IconPackage,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconSettings,
  IconShoppingCart,
  IconSun,
  IconTrash,
  IconX,
} from "@tabler/icons-react";
import {
  changePortalPassword,
  checkB2bGate,
  confirmB2bNewEmail,
  fetchB2bCatalog,
  fetchB2bPortalSettings,
  requestPortalAccess,
  submitB2bPortalOrder,
  updateB2bAccount,
  type ConfirmNewEmailResponse,
  type PasswordRequiredResponse,
  type PortalBuyerAddress,
  type PortalProduct,
  type VerifiedBuyerSession,
} from "./api";
import {
  DocumentsPage,
  ListingPricePage,
  OrderHistoryPage,
} from "./components/OrdersPages";
import { OutletAddressPage } from "./components/OutletAddressPage";
import { downloadPortalOrderPdf, previewPortalOrderPdf } from "./pdf";
import { PageShell } from "./components/PageShell";

const ROLE_PRESETS = [
  "Finance",
  "Team Leader",
  "Outlet Manager",
  "Brand Manager",
  "Buyer / Purchasing",
  "Receiving / Warehouse",
  "General",
];

interface CartLine {
  product: PortalProduct;
  qty: number;
  unitPrice: number | null;
  buyerSku?: string;
}

function formatDateDMY(isoDate: string): string {
  if (!isoDate) return "-";
  const [y, m, d] = isoDate.split("-");
  if (!y || !m || !d) return isoDate;
  return `${d}/${m}/${y}`;
}

function parsePackQty(packSize?: string): number {
  if (!packSize) return 1;
  const m = String(packSize).trim().match(/^(\d+)/);
  const n = m ? parseInt(m[1], 10) : 1;
  return Number.isFinite(n) && n > 0 ? n : 1;
}

const PORTAL_SESSION_KEY = "b2b_portal_session";
const PORTAL_GUEST_KEY = "b2b_portal_guest";

function loadStoredSession(): VerifiedBuyerSession | null {
  try {
    const raw = localStorage.getItem(PORTAL_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as VerifiedBuyerSession;
    if (parsed && parsed.status === "verified" && parsed.buyer?.id) {
      return parsed;
    }
  } catch {
    // ignore invalid JSON
  }
  return null;
}

export function App() {
  const appVersions = useOrbitAppVersions();
  const initialSession = useMemo(() => loadStoredSession(), []);
  const [products, setProducts] = useState<PortalProduct[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [catalogError, setCatalogError] = useState("");
  const [b2bContactEmail, setB2bContactEmail] = useState("sales@hsg-global.com");

  // Full-screen Gatekeeper state (no popup)
  const [gateActive, setGateActive] = useState(
    () => !initialSession && localStorage.getItem(PORTAL_GUEST_KEY) !== "1"
  );
  const [companyCodeInput, setCompanyCodeInput] = useState("");
  const [emailInput, setEmailInput] = useState("");
  const [gateLoading, setGateLoading] = useState(false);
  const [gateError, setGateError] = useState("");
  const [confirmNewEmail, setConfirmNewEmail] =
    useState<ConfirmNewEmailResponse | null>(null);
  const [passwordRequired, setPasswordRequired] =
    useState<PasswordRequiredResponse | null>(null);
  const [gatePasswordInput, setGatePasswordInput] = useState("");
  const [newContactName, setNewContactName] = useState("");
  const [newContactPhone, setNewContactPhone] = useState("");
  const [newContactRole, setNewContactRole] = useState("Buyer / Purchasing");

  const [session, setSession] = useState<VerifiedBuyerSession | null>(initialSession);

  // Navigation & Filters
  const isMobile = Boolean(useMediaQuery("(max-width: 47.99em)"));
  const { setColorScheme } = useMantineColorScheme();
  const computedColorScheme = useComputedColorScheme("light", {
    getInitialValueInEffect: true,
  });
  const [collapsed, setCollapsed] = useState(false);
  const [activeSection, setActiveSection] = useState<
    "catalog" | "orders" | "setting"
  >("catalog");
  const [ordersPage, setOrdersPage] = useState<
    "history" | "listing-price" | "documents"
  >("history");
  const [settingPage, setSettingPage] = useState<"profile" | "outlets">(
    "profile"
  );
  const [mobileNavOpened, { toggle: toggleMobileNav, close: closeMobileNav }] =
    useDisclosure(false);
  const [activeModal, setActiveModal] = useState<"order" | "inquiry" | null>(null);
  const [search, setSearch] = useState("");
  const [selectedBrand, setSelectedBrand] = useState("All");

  // Portal Access Request state
  const [accessPassword, setAccessPassword] = useState("");
  const [requestingAccess, setRequestingAccess] = useState(false);
  const [requestAccessError, setRequestAccessError] = useState("");

  // Account profile edit state
  const [accountName, setAccountName] = useState(
    () => initialSession?.contact?.contact_name || ""
  );
  const [accountPhone, setAccountPhone] = useState(
    () => initialSession?.contact?.phone || ""
  );
  const [accountRole, setAccountRole] = useState(
    () => initialSession?.contact?.role || ""
  );
  const [savingAccount, setSavingAccount] = useState(false);
  const [editingAccountField, setEditingAccountField] = useState<
    "name" | "phone" | "role" | "password" | null
  >(null);
  const [currentPasswordInput, setCurrentPasswordInput] = useState("");
  const [newPasswordInput, setNewPasswordInput] = useState("");
  const [confirmPasswordInput, setConfirmPasswordInput] = useState("");
  const [changingPassword, setChangingPassword] = useState(false);
  const [changePasswordError, setChangePasswordError] = useState("");

  // Cart & Submission state (Order Cart & Inquiry List kept separate)
  const [orderCart, setOrderCart] = useState<Record<string, CartLine>>({});
  const [inquiryCart, setInquiryCart] = useState<Record<string, CartLine>>({});
  const [selectedAddressId, setSelectedAddressId] = useState(
    () => initialSession?.addresses?.[0]?.id || ""
  );
  const [guestBuyerName, setGuestBuyerName] = useState("");
  const [guestAddress, setGuestAddress] = useState("");
  const [guestContactName, setGuestContactName] = useState("");
  const [guestContactEmail, setGuestContactEmail] = useState("");
  const [guestContactPhone, setGuestContactPhone] = useState("");
  const [deliveryDate, setDeliveryDate] = useState(() => {
    const d = new Date(Date.now() + 2 * 86400_000);
    return d.toISOString().slice(0, 10);
  });
  const [remark, setRemark] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submittedResult, setSubmittedResult] = useState<{
    mode: "order" | "quote";
    docNumber?: string;
    sentTo?: string[];
    pdfPayload?: Parameters<typeof downloadPortalOrderPdf>[0];
  } | null>(null);

  useEffect(() => {
    setLoadingCatalog(true);
    fetchB2bCatalog()
      .then((list) => {
        setProducts(list);
        setCatalogError("");
      })
      .catch((err) => {
        setCatalogError(err instanceof Error ? err.message : "Failed to load catalog");
      })
      .finally(() => setLoadingCatalog(false));

    fetchB2bPortalSettings()
      .then((s) => {
        const first = s.notification_emails.find((e) => e && e.includes("@"));
        if (first) setB2bContactEmail(first.trim());
      })
      .catch(() => {
        // Keep default contact email
      });

    if (
      initialSession?.buyer?.company_code &&
      initialSession?.contact?.email &&
      initialSession?.portal_access_level !== "approved"
    ) {
      checkB2bGate(
        initialSession.buyer.company_code,
        initialSession.contact.email,
        { basicOnly: true }
      )
        .then((fresh) => {
          if (fresh.status === "verified") {
            setSession(fresh);
            localStorage.setItem(PORTAL_SESSION_KEY, JSON.stringify(fresh));
            setSelectedAddressId((prev) => prev || fresh.addresses[0]?.id || "");
          }
        })
        .catch(() => {
          // Keep existing stored session if offline/transient error
        });
    }
  }, []);

  useEffect(() => {
    if (session?.contact) {
      setAccountName(session.contact.contact_name || "");
      setAccountPhone(session.contact.phone || "");
      setAccountRole(session.contact.role || "");
    }
  }, [session?.contact?.id, session?.contact?.contact_name, session?.contact?.phone, session?.contact?.role]);

  const handleSaveAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session) return;
    const trimmedName = accountName.trim();
    if (!trimmedName) {
      notifications.show({
        color: "red",
        title: "Name Required",
        message: "Please enter your name.",
      });
      return;
    }
    setSavingAccount(true);
    try {
      const updatedContact = await updateB2bAccount({
        contact_id: session.contact.id,
        buyer_id: session.buyer.id,
        contact_name: trimmedName,
        phone: accountPhone.trim(),
        role: accountRole.trim(),
      });
      const updatedSession: VerifiedBuyerSession = {
        ...session,
        contact: {
          ...session.contact,
          contact_name: updatedContact.contact_name,
          phone: updatedContact.phone,
          role: updatedContact.role,
        },
      };
      setSession(updatedSession);
      localStorage.setItem(PORTAL_SESSION_KEY, JSON.stringify(updatedSession));
      setEditingAccountField(null);
      notifications.show({
        color: "green",
        title: "Account Updated",
        message: "Your profile details have been saved.",
      });
    } catch (err) {
      notifications.show({
        color: "red",
        title: "Update Failed",
        message: err instanceof Error ? err.message : "Could not update profile.",
      });
    } finally {
      setSavingAccount(false);
    }
  };

  const priceBySku = useMemo(() => {
    const map = new Map<
      string,
      { eaPrice: number | null; packQty: number; price: number | null; buyerSku: string }
    >();
    if (!session || !session.has_price_listing) return map;
    const catalogPackBySku = new Map<string, string>();
    for (const p of products) {
      if (p.sku && p.pack_size) {
        catalogPackBySku.set(p.sku.trim().toUpperCase(), p.pack_size);
      }
    }
    for (const item of session.price_items) {
      const key = item.sku.trim().toUpperCase();
      const eaPrice =
        item.promo_price !== null && item.promo_price > 0
          ? item.promo_price
          : item.buyer_price;
      const packQty = parsePackQty(item.pack_size || catalogPackBySku.get(key));
      const ctnPrice =
        eaPrice !== null && Number.isFinite(eaPrice)
          ? Number((eaPrice * packQty).toFixed(2))
          : null;
      if (key) {
        map.set(key, {
          eaPrice,
          packQty,
          price: ctnPrice,
          buyerSku: item.buyer_sku || "",
        });
      }
    }
    return map;
  }, [session, products]);

  const canOrderWithPrice = Boolean(session && session.has_price_listing);
  const canFullAccess = Boolean(!isMobile && session?.portal_access_level === "approved");

  const brands = useMemo(() => {
    const set = new Set<string>();
    for (const p of products) {
      const b = (p.brand || "").trim() || "HSG Global";
      set.add(b);
    }
    const sorted = Array.from(set).sort();
    return sorted.length > 1 ? ["All", ...sorted] : sorted;
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      const productBrand = (p.brand || "").trim() || "HSG Global";
      if (selectedBrand !== "All" && productBrand !== selectedBrand) return false;
      if (!q) return true;
      return (
        p.sku.toLowerCase().includes(q) ||
        p.product_name.toLowerCase().includes(q) ||
        productBrand.toLowerCase().includes(q) ||
        p.single_barcode.toLowerCase().includes(q) ||
        p.carton_barcode.toLowerCase().includes(q)
      );
    });
  }, [products, search, selectedBrand]);

  const orderLines = useMemo(() => Object.values(orderCart), [orderCart]);
  const totalOrderUnits = useMemo(
    () => orderLines.reduce((sum, l) => sum + l.qty, 0),
    [orderLines]
  );
  const inquiryLines = useMemo(() => Object.values(inquiryCart), [inquiryCart]);

  const handleGateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setGateError("");
    setGateLoading(true);
    try {
      const res = await checkB2bGate(companyCodeInput, emailInput, {
        basicOnly: isMobile,
      });
      if (res.status === "confirm_new_email") {
        setConfirmNewEmail(res);
      } else if (res.status === "password_required") {
        if (isMobile) {
          const basicRes = await checkB2bGate(res.company_code, res.email, {
            basicOnly: true,
          });
          if (basicRes.status === "verified") {
            setSession(basicRes);
            localStorage.setItem(PORTAL_SESSION_KEY, JSON.stringify(basicRes));
            localStorage.removeItem(PORTAL_GUEST_KEY);
            setSelectedAddressId(basicRes.addresses[0]?.id || "");
            setGateActive(false);
            setConfirmNewEmail(null);
            setPasswordRequired(null);
          }
        } else {
          setGatePasswordInput("");
          setPasswordRequired(res);
        }
      } else {
        setSession(res);
        localStorage.setItem(PORTAL_SESSION_KEY, JSON.stringify(res));
        localStorage.removeItem(PORTAL_GUEST_KEY);
        setSelectedAddressId(res.addresses[0]?.id || "");
        setGateActive(false);
        setConfirmNewEmail(null);
        setPasswordRequired(null);
      }
    } catch (err) {
      setGateError(err instanceof Error ? err.message : "Gate check failed");
    } finally {
      setGateLoading(false);
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordRequired) return;
    setGateError("");
    setGateLoading(true);
    try {
      const res = await checkB2bGate(
        passwordRequired.company_code,
        passwordRequired.email,
        { password: gatePasswordInput }
      );
      if (res.status === "verified") {
        setSession(res);
        localStorage.setItem(PORTAL_SESSION_KEY, JSON.stringify(res));
        localStorage.removeItem(PORTAL_GUEST_KEY);
        setSelectedAddressId(res.addresses[0]?.id || "");
        setGateActive(false);
        setPasswordRequired(null);
        setGatePasswordInput("");
      }
    } catch (err) {
      setGateError(err instanceof Error ? err.message : "Invalid password");
    } finally {
      setGateLoading(false);
    }
  };

  const handleContinueBasicMode = async () => {
    if (!passwordRequired) return;
    setGateError("");
    setGateLoading(true);
    try {
      const res = await checkB2bGate(
        passwordRequired.company_code,
        passwordRequired.email,
        { basicOnly: true }
      );
      if (res.status === "verified") {
        setSession(res);
        localStorage.setItem(PORTAL_SESSION_KEY, JSON.stringify(res));
        localStorage.removeItem(PORTAL_GUEST_KEY);
        setSelectedAddressId(res.addresses[0]?.id || "");
        setGateActive(false);
        setPasswordRequired(null);
        setGatePasswordInput("");
      }
    } catch (err) {
      setGateError(err instanceof Error ? err.message : "Could not continue");
    } finally {
      setGateLoading(false);
    }
  };

  const handleConfirmNewEmail = async () => {
    if (!confirmNewEmail) return;
    setGateError("");
    setGateLoading(true);
    try {
      const verified = await confirmB2bNewEmail({
        company_code: confirmNewEmail.company_code,
        email: confirmNewEmail.email,
        contact_name: newContactName,
        phone: newContactPhone,
        role: newContactRole,
      });
      setSession(verified);
      localStorage.setItem(PORTAL_SESSION_KEY, JSON.stringify(verified));
      localStorage.removeItem(PORTAL_GUEST_KEY);
      setSelectedAddressId(verified.addresses[0]?.id || "");
      setGateActive(false);
      setConfirmNewEmail(null);
    } catch (err) {
      setGateError(err instanceof Error ? err.message : "Could not continue");
    } finally {
      setGateLoading(false);
    }
  };

  const handleAddToOrder = (product: PortalProduct) => {
    const skuKey = product.sku.trim().toUpperCase();
    const priceEntry = priceBySku.get(skuKey);
    const unitPrice = canOrderWithPrice && priceEntry ? priceEntry.price : null;

    setOrderCart((prev) => {
      const existing = prev[product.sku];
      return {
        ...prev,
        [product.sku]: {
          product,
          qty: (existing?.qty || 0) + 1,
          unitPrice,
          buyerSku: priceEntry?.buyerSku,
        },
      };
    });
  };

  const handleSetOrderQty = (sku: string, nextQty: number) => {
    setOrderCart((prev) => {
      const existing = prev[sku];
      if (!existing) return prev;
      if (nextQty <= 0) {
        const copy = { ...prev };
        delete copy[sku];
        return copy;
      }
      return { ...prev, [sku]: { ...existing, qty: nextQty } };
    });
  };

  const handleAdjustOrderQty = (sku: string, delta: number) => {
    setOrderCart((prev) => {
      const cur = prev[sku];
      if (!cur) return prev;
      const nextQty = cur.qty + delta;
      if (nextQty <= 0) {
        const copy = { ...prev };
        delete copy[sku];
        return copy;
      }
      return { ...prev, [sku]: { ...cur, qty: nextQty } };
    });
  };

  const handleToggleInquiry = (product: PortalProduct) => {
    setInquiryCart((prev) => {
      if (prev[product.sku]) {
        const copy = { ...prev };
        delete copy[product.sku];
        return copy;
      }
      return {
        ...prev,
        [product.sku]: {
          product,
          qty: 1,
          unitPrice: null,
        },
      };
    });
  };

  const handleSubmitCart = async () => {
    const mode: "order" | "inquiry" = activeModal === "order" ? "order" : "inquiry";
    const lines = mode === "order" ? orderLines : inquiryLines;
    if (lines.length === 0) return;
    setSubmitting(true);

    const addr = session?.addresses.find((a) => a.id === selectedAddressId);
    const chainName =
      addr?.chain_id && session
        ? session.chains.find((c) => c.id === addr.chain_id)?.chain_name || ""
        : "";

    const deliveryDateMs = deliveryDate
      ? new Date(`${deliveryDate}T09:00:00`).getTime()
      : Date.now() + 2 * 86400_000;

    try {
      const res = await submitB2bPortalOrder({
        mode,
        buyer_id: session?.buyer.id,
        buyer_name: session?.buyer.buyer_name || guestBuyerName.trim() || "B2B Visitor",
        chain_name: chainName,
        location_name: addr?.location_name || "",
        delivery_address: addr?.address || guestAddress.trim(),
        postal_code: addr?.postal_code || "",
        address_id: addr?.id || "",
        contact_name:
          session?.contact.contact_name || guestContactName.trim() || "B2B Visitor",
        contact_email: session?.contact.email || guestContactEmail.trim(),
        contact_phone: session?.contact.phone || guestContactPhone.trim(),
        contact_role: session?.contact.role || "",
        delivery_date: deliveryDateMs,
        remark: remark.trim(),
        items: lines.map((l) => {
          const pe = priceBySku.get(l.product.sku.trim().toUpperCase());
          const pack = pe?.packQty || parsePackQty(l.product.pack_size);
          const eaPrice =
            pe?.eaPrice !== undefined && pe?.eaPrice !== null
              ? pe.eaPrice
              : l.unitPrice !== null
                ? Number((l.unitPrice / pack).toFixed(4))
                : 0;
          return {
            sku: l.product.sku,
            buyer_sku: l.buyerSku || "",
            product_name: l.product.product_name,
            uom: mode === "order" ? "EA" : l.product.uom || "CTN",
            packing: pack,
            qty: mode === "order" ? l.qty * pack : l.qty,
            unit_price: mode === "order" ? eaPrice : 0,
          };
        }),
      });

      if (res.mode === "order" && res.doc_number) {
        setSubmittedResult({
          mode: "order",
          docNumber: res.doc_number,
          pdfPayload: {
            docNumber: res.doc_number,
            mode: "order",
            buyerName: session?.buyer.buyer_name || guestBuyerName.trim() || "B2B Buyer",
            locationName: addr?.location_name || "",
            deliveryAddress: addr?.address || guestAddress.trim(),
            contactName: session?.contact.contact_name || guestContactName.trim(),
            contactEmail: session?.contact.email || guestContactEmail.trim(),
            contactPhone: session?.contact.phone || guestContactPhone.trim(),
            deliveryDate: formatDateDMY(deliveryDate),
            remark: remark.trim(),
            items: lines.map((l) => ({
              sku: l.product.sku,
              productName: l.product.product_name,
              uom: l.product.uom || "CTN",
              qty: l.qty,
              unitPrice: l.unitPrice,
            })),
          },
        });
        setOrderCart({});
      } else {
        setSubmittedResult({
          mode: "quote",
          sentTo: res.sent_to || ["sales@hsg-global.com"],
        });
        setInquiryCart({});
      }
      setRemark("");
    } catch (err) {
      notifications.show({
        color: "red",
        title: "Submission Failed",
        message: err instanceof Error ? err.message : "Could not submit",
      });
    } finally {
      setSubmitting(false);
    }
  };

  // ── Full-Screen Entry Gatekeeper (Not a popup) ────────────────────────────
  if (gateActive) {
    return (
      <Center
        mih="100vh"
        bg={computedColorScheme === "dark" ? "dark.8" : "gray.0"}
        p="md"
      >
        <Paper
          withBorder
          radius="lg"
          p={0}
          w="100%"
          maw={430}
          shadow="sm"
          style={{ overflow: "hidden" }}
        >
          <Center bg="#1C2818" w="100%" h={112} px="md" py="sm">
            <Image
              src="/logo-official.png"
              alt="HSG Global"
              w="100%"
              h="100%"
              fit="contain"
            />
          </Center>
          <Stack gap="md" p="xl">

            <Box ta="center">
              <Text size="lg" fw={700}>
                B2B Direct Purchase
              </Text>
              <Text size="xs" c="dimmed" mt={4}>
                Wholesale ordering and quotation portal for HSG Global trade partners.
              </Text>
            </Box>

            {passwordRequired ? (
              <form onSubmit={handlePasswordSubmit}>
                <Stack gap="sm">
                  <Alert color="green" variant="light">
                    <Text size="xs">
                      Welcome back,{" "}
                      <strong>
                        {passwordRequired.contact_name || passwordRequired.email}
                      </strong>{" "}
                      ({passwordRequired.buyer_name}). Your account is approved for
                      full portal access. Enter your password to continue.
                    </Text>
                  </Alert>

                  <PasswordInput
                    label="Portal Password"
                    placeholder="Enter your password"
                    required
                    value={gatePasswordInput}
                    onChange={(e) => setGatePasswordInput(e.currentTarget.value)}
                  />

                  {gateError && (
                    <Alert color="red" variant="light" p="xs">
                      <Text size="xs">{gateError}</Text>
                    </Alert>
                  )}

                  <Button type="submit" fullWidth loading={gateLoading}>
                    Sign In with Full Access
                  </Button>

                  <Group grow>
                    <Button
                      variant="default"
                      size="xs"
                      disabled={gateLoading}
                      onClick={() => {
                        setPasswordRequired(null);
                        setGateError("");
                      }}
                    >
                      Back
                    </Button>
                    <Button
                      variant="subtle"
                      size="xs"
                      disabled={gateLoading}
                      onClick={() => void handleContinueBasicMode()}
                    >
                      Continue Basic Mode
                    </Button>
                  </Group>
                </Stack>
              </form>
            ) : !confirmNewEmail ? (
              <form onSubmit={handleGateSubmit}>
                <Stack gap="sm">
                  <TextInput
                    label="Company Code"
                    required
                    value={companyCodeInput}
                    onChange={(e) => setCompanyCodeInput(e.currentTarget.value)}
                  />
                  <TextInput
                    label="Email"
                    type="email"
                    required
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.currentTarget.value)}
                  />

                  {gateError && (
                    <Alert color="red" variant="light" p="xs">
                      <Text size="xs">{gateError}</Text>
                    </Alert>
                  )}

                  <Button type="submit" fullWidth loading={gateLoading} mt="xs">
                    Continue
                  </Button>

                  <Button
                    type="button"
                    variant="default"
                    fullWidth
                    onClick={() => {
                      setSession(null);
                      localStorage.removeItem(PORTAL_SESSION_KEY);
                      localStorage.setItem(PORTAL_GUEST_KEY, "1");
                      setGateActive(false);
                    }}
                  >
                    Skip &amp; Browse Catalog
                  </Button>

                  <Text size="xs" c="dimmed" ta="center" mt={4}>
                    Need an authorized buyer login to place an order? Please contact{" "}
                    <Anchor href={`mailto:${b2bContactEmail}`} size="xs" fw={600} c="hsg">
                      {b2bContactEmail}
                    </Anchor>{" "}
                    for account access.
                  </Text>
                </Stack>
              </form>
            ) : (
              <Stack gap="sm">
                <Alert color="yellow" variant="light">
                  <Text size="xs">
                    Welcome! It looks like <strong>{confirmNewEmail.email}</strong> isn&apos;t on
                    our list for <strong>{confirmNewEmail.buyer_name}</strong> yet. Are you from{" "}
                    <strong>{confirmNewEmail.buyer_name}</strong> and would like to continue?
                  </Text>
                </Alert>

                <TextInput
                  label="Your Name"
                  placeholder="e.g. Sarah Tan"
                  value={newContactName}
                  onChange={(e) => setNewContactName(e.currentTarget.value)}
                />
                <Group grow>
                  <TextInput
                    label="Role"
                    placeholder="e.g. Finance / Buyer"
                    value={newContactRole}
                    onChange={(e) => setNewContactRole(e.currentTarget.value)}
                  />
                  <TextInput
                    label="Phone"
                    placeholder="+65 9123 4567"
                    value={newContactPhone}
                    onChange={(e) => setNewContactPhone(e.currentTarget.value)}
                  />
                </Group>

                {gateError && (
                  <Alert color="red" variant="light" p="xs">
                    <Text size="xs">{gateError}</Text>
                  </Alert>
                )}

                <Group grow mt="xs">
                  <Button variant="default" onClick={() => setConfirmNewEmail(null)}>
                    Back
                  </Button>
                  <Button loading={gateLoading} onClick={() => void handleConfirmNewEmail()}>
                    Yes, Continue
                  </Button>
                </Group>
              </Stack>
            )}
          </Stack>
        </Paper>
      </Center>
    );
  }

  const handleOpenGate = () => {
    setGateActive(true);
  };

  const handleSwitchBuyer = () => {
    setSession(null);
    setActiveSection("catalog");
    localStorage.removeItem(PORTAL_SESSION_KEY);
    localStorage.removeItem(PORTAL_GUEST_KEY);
    setOrderCart({});
    setInquiryCart({});
    setGateActive(true);
  };

  return (
    <>
      <AppShell
        layout="alt"
        header={{ height: 56 }}
        navbar={{
          width: collapsed ? 60 : 260,
          breakpoint: "sm",
          collapsed: { mobile: !mobileNavOpened },
        }}
        transitionDuration={260}
        transitionTimingFunction="cubic-bezier(0.22, 1, 0.36, 1)"
        padding={{ base: 0, sm: "md" }}
        bg={computedColorScheme === "dark" ? "dark.8" : "gray.0"}
      >
        <AppShell.Navbar style={{ overflow: "hidden" }}>
          <Stack h="100%" w={260} gap={0} style={{ overflow: "hidden" }}>
            {/* Top Brand Logo (100% same as Project12, zero padding) */}
            <Box
              w="100%"
              h={collapsed ? 56 : 112}
              bg="#1C2818"
              style={{
                position: "relative",
                overflow: "hidden",
                flexShrink: 0,
                transition: "height 260ms cubic-bezier(0.22, 1, 0.36, 1)",
              }}
            >
              <Center
                w={60}
                h={56}
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  opacity: collapsed ? 1 : 0,
                  transition: "opacity 240ms ease",
                  willChange: "opacity",
                  pointerEvents: "none",
                }}
              >
                <Image
                  src="/logo-icon-white.png"
                  alt="HSG Global"
                  h={28}
                  w="auto"
                  fit="contain"
                />
              </Center>

              <Center
                w={260}
                h={112}
                px="sm"
                py="xs"
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  opacity: collapsed ? 0 : 1,
                  transform: collapsed ? "translateX(-24px)" : "translateX(0)",
                  transition:
                    "opacity 360ms ease, transform 280ms cubic-bezier(0.22, 1, 0.36, 1)",
                  willChange: "transform, opacity",
                  pointerEvents: "none",
                }}
              >
                <Image
                  src="/logo-official.png"
                  alt="HSG Global"
                  w={236}
                  h={96}
                  fit="contain"
                />
              </Center>

              <ActionIcon
                hiddenFrom="sm"
                variant="subtle"
                color="gray"
                size="sm"
                aria-label="Close menu"
                onClick={closeMobileNav}
                pos="absolute"
                top={8}
                right={8}
                style={{ color: "#ffffff" }}
              >
                <IconX size={18} />
              </ActionIcon>
            </Box>

            {/* Two-Column Sidebar Body (100% same as Project12: Icon Rail + Sub-Menu) */}
            <Flex flex={1} mih={0} w={260} style={{ overflow: "hidden" }}>
              {/* Section 1: Fixed Parent Icon Rail */}
              <Stack
                w={60}
                h="100%"
                gap={0}
                align="center"
                bg="var(--mantine-color-body)"
                style={{
                  flexShrink: 0,
                  position: "relative",
                  zIndex: 2,
                  borderRight: "1px solid var(--mantine-color-default-border)",
                }}
              >
                <Stack gap="xs" py="sm" align="center" flex={1}>
                  <Tooltip label="Catalog" position="right">
                    <UnstyledButton
                      className="p12-rail-btn"
                      data-active={activeSection === "catalog" || undefined}
                      aria-label="Catalog"
                      onClick={() => {
                        setActiveSection("catalog");
                        if (collapsed) setCollapsed(false);
                      }}
                    >
                      <IconPackage size={20} stroke={1.6} />
                    </UnstyledButton>
                  </Tooltip>

                  {canFullAccess && (
                    <Tooltip label="Orders" position="right">
                      <UnstyledButton
                        className="p12-rail-btn"
                        data-active={activeSection === "orders" || undefined}
                        aria-label="Orders"
                        onClick={() => {
                          setActiveSection("orders");
                          if (collapsed) setCollapsed(false);
                        }}
                      >
                        <IconClipboardList size={20} stroke={1.6} />
                      </UnstyledButton>
                    </Tooltip>
                  )}

                  {session && (
                    <Tooltip label="Setting" position="right">
                      <UnstyledButton
                        className="p12-rail-btn"
                        data-active={activeSection === "setting" || undefined}
                        aria-label="Setting"
                        onClick={() => {
                          setActiveSection("setting");
                          if (collapsed) setCollapsed(false);
                        }}
                      >
                        <IconSettings size={20} stroke={1.6} />
                      </UnstyledButton>
                    </Tooltip>
                  )}
                </Stack>

                {collapsed && (
                  <Box pb="md">
                    <Tooltip label={session ? "Log Out" : "Buyer Login"} position="right">
                      <ActionIcon
                        variant="light"
                        color={session ? "red" : "hsg"}
                        size="lg"
                        aria-label={session ? "Log Out" : "Buyer Login"}
                        onClick={session ? handleSwitchBuyer : handleOpenGate}
                      >
                        {session ? <IconLogout size={18} /> : <IconLogin size={18} />}
                      </ActionIcon>
                    </Tooltip>
                  </Box>
                )}
              </Stack>

              {/* Section 2: Sub-Menu List Panel */}
              <Box
                w={200}
                h="100%"
                style={{
                  flexShrink: 0,
                  overflow: "hidden",
                  position: "relative",
                  zIndex: 1,
                }}
              >
                <Stack
                  w={200}
                  h="100%"
                  gap={0}
                  style={{
                    transform: collapsed ? "translateX(-100%)" : "translateX(0)",
                    transition: "transform 260ms cubic-bezier(0.22, 1, 0.36, 1)",
                    willChange: "transform",
                    pointerEvents: collapsed ? "none" : "auto",
                  }}
                >
                  <Group
                    h={44}
                    px="md"
                    wrap="nowrap"
                    style={{
                      flexShrink: 0,
                      borderBottom: "1px solid var(--mantine-color-default-border)",
                    }}
                  >
                    <Text size="sm" fw={600} truncate>
                      {activeSection === "orders"
                        ? "Orders"
                        : activeSection === "setting"
                        ? "Setting"
                        : "Catalog"}
                    </Text>
                  </Group>

                  <ScrollArea flex={1} p="xs">
                    <Stack gap={4}>
                      {activeSection === "orders" ? (
                        <>
                          <NavLink
                            label="Order History"
                            active={ordersPage === "history"}
                            onClick={() => {
                              setOrdersPage("history");
                              closeMobileNav();
                            }}
                          />
                          <NavLink
                            label="Listing Price"
                            active={ordersPage === "listing-price"}
                            onClick={() => {
                              setOrdersPage("listing-price");
                              closeMobileNav();
                            }}
                          />
                          <NavLink
                            label="Documents"
                            active={ordersPage === "documents"}
                            onClick={() => {
                              setOrdersPage("documents");
                              closeMobileNav();
                            }}
                          />
                        </>
                      ) : activeSection === "setting" ? (
                        <>
                          <NavLink
                            label="Profile"
                            active={settingPage === "profile"}
                            onClick={() => {
                              setSettingPage("profile");
                              closeMobileNav();
                            }}
                          />
                          {canFullAccess && (
                            <NavLink
                              label="Outlet Address"
                              active={settingPage === "outlets"}
                              onClick={() => {
                                setSettingPage("outlets");
                                closeMobileNav();
                              }}
                            />
                          )}
                        </>
                      ) : (
                        brands.map((brand) => {
                          const isActive =
                            selectedBrand === brand ||
                            (selectedBrand === "All" && brands.length === 1);
                          return (
                            <NavLink
                              key={brand}
                              label={brand === "All" ? "All Products" : brand}
                              active={isActive}
                              onClick={() => {
                                setSelectedBrand(brand);
                                closeMobileNav();
                              }}
                            />
                          );
                        })
                      )}
                    </Stack>
                  </ScrollArea>
                </Stack>
              </Box>
            </Flex>

            {/* Bottom Buyer Login / Log Out — full width of side panel */}
            {!collapsed && (
              <Stack
                gap="xs"
                px="sm"
                pt="sm"
                pb={14}
                style={{
                  flexShrink: 0,
                  borderTop: "1px solid var(--mantine-color-default-border)",
                }}
              >
                {session ? (
                  <>
                    <Box px={4}>
                      <Text size="xs" fw={700} truncate>
                        {session.buyer.buyer_name}
                      </Text>
                      <Text size="xs" c="dimmed" truncate>
                        {session.contact.contact_name}
                      </Text>
                    </Box>
                    <Button
                      fullWidth
                      variant="light"
                      color="red"
                      size="sm"
                      leftSection={<IconLogout size={15} />}
                      onClick={() => {
                        closeMobileNav();
                        handleSwitchBuyer();
                      }}
                    >
                      Log Out
                    </Button>
                  </>
                ) : (
                  <Button
                    fullWidth
                    variant="light"
                    size="sm"
                    leftSection={<IconLogin size={15} />}
                    onClick={() => {
                      closeMobileNav();
                      handleOpenGate();
                    }}
                  >
                    Buyer Login
                  </Button>
                )}
              </Stack>
            )}

            {!collapsed && (
              <Group
                px="md"
                py="sm"
                gap="sm"
                wrap="nowrap"
                align="center"
                style={{
                  flexShrink: 0,
                  borderTop: "1px solid var(--mantine-color-default-border)",
                }}
              >
                <Image
                  src="/orbit-footer-logo.png"
                  alt="Orbit"
                  h={30}
                  w="auto"
                  fit="contain"
                  style={{
                    flexShrink: 0,
                    filter:
                      computedColorScheme === "dark" ? "invert(1)" : undefined,
                  }}
                />
                <Box miw={0} flex={1}>
                  <Text size="xs" fw={600} lh={1.3} truncate>
                    HSG Global Pte Ltd
                  </Text>
                  <Text size="11px" c="dimmed" lh={1.3} truncate>
                    {appVersions.ot_version}
                  </Text>
                </Box>
              </Group>
            )}
          </Stack>
        </AppShell.Navbar>

        <AppShell.Header>
          <Group h="100%" px="md" justify="space-between" wrap="nowrap" gap="sm">
            {/* Left: Mobile Burger / Desktop Collapse Button (same as Project12) */}
            <Group gap="sm" wrap="nowrap">
              <Burger
                opened={mobileNavOpened}
                onClick={toggleMobileNav}
                hiddenFrom="sm"
                size="sm"
              />
              <Tooltip label={collapsed ? "Expand menu" : "Collapse menu"}>
                <ActionIcon
                  visibleFrom="sm"
                  variant="default"
                  size="lg"
                  onClick={() => setCollapsed((c) => !c)}
                  aria-label="Toggle sidebar"
                >
                  {collapsed ? (
                    <IconLayoutSidebarLeftExpand size={18} stroke={1.6} />
                  ) : (
                    <IconLayoutSidebarLeftCollapse size={18} stroke={1.6} />
                  )}
                </ActionIcon>
              </Tooltip>
            </Group>

            {/* Right: Catalog Search/Cart OR Global Refresh & Theme Toggle */}
            <Group gap="sm" wrap="nowrap" justify="flex-end" flex={1} miw={0}>
              {activeSection === "catalog" ? (
                <>
                  <TextInput
                    placeholder="Search SKU, product, barcode..."
                    leftSection={<IconSearch size={15} />}
                    value={search}
                    onChange={(e) => setSearch(e.currentTarget.value)}
                    flex={1}
                    maw={340}
                    miw={120}
                    size="sm"
                  />

                  {totalOrderUnits > 0 && (
                    <Button
                      size="sm"
                      px={{ base: "xs", sm: "sm" }}
                      color="hsg"
                      leftSection={<IconShoppingCart size={16} />}
                      onClick={() => {
                        setSubmittedResult(null);
                        setActiveModal("order");
                      }}
                      style={{ flexShrink: 0 }}
                    >
                      <Text span visibleFrom="sm" mr={4}>
                        Order
                      </Text>
                      ({totalOrderUnits})
                    </Button>
                  )}

                  {inquiryLines.length > 0 && (
                    <Button
                      size="sm"
                      px={{ base: "xs", sm: "sm" }}
                      color="orange"
                      variant="light"
                      leftSection={<IconMail size={16} />}
                      onClick={() => {
                        setSubmittedResult(null);
                        setActiveModal("inquiry");
                      }}
                      style={{ flexShrink: 0 }}
                    >
                      <Text span visibleFrom="sm" mr={4}>
                        Inquiry
                      </Text>
                      ({inquiryLines.length})
                    </Button>
                  )}
                </>
              ) : (
                <Group gap="xs" wrap="nowrap">
                  <Tooltip label="Refresh">
                    <ActionIcon
                      id="global-refresh-button"
                      variant="default"
                      size="lg"
                      aria-label="Global Refresh"
                      onClick={() => {
                        window.dispatchEvent(new CustomEvent("db-refresh"));
                      }}
                    >
                      <IconRefresh size={18} stroke={1.6} />
                    </ActionIcon>
                  </Tooltip>

                  <Tooltip
                    label={
                      computedColorScheme === "dark"
                        ? "Light mode"
                        : "Dark mode"
                    }
                  >
                    <ActionIcon
                      variant="default"
                      size="lg"
                      aria-label="Toggle color scheme"
                      onClick={() =>
                        setColorScheme(
                          computedColorScheme === "dark" ? "light" : "dark"
                        )
                      }
                    >
                      {computedColorScheme === "dark" ? (
                        <IconSun size={18} stroke={1.6} />
                      ) : (
                        <IconMoon size={18} stroke={1.6} />
                      )}
                    </ActionIcon>
                  </Tooltip>
                </Group>
              )}
            </Group>
          </Group>
        </AppShell.Header>

        <AppShell.Main
          h="100dvh"
          mih={0}
          style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}
        >
          {activeSection === "orders" && session && canFullAccess ? (
            ordersPage === "history" ? (
              <OrderHistoryPage session={session} isMobile={isMobile} />
            ) : ordersPage === "listing-price" ? (
              <ListingPricePage
                session={session}
                products={products}
                isMobile={isMobile}
              />
            ) : (
              <DocumentsPage session={session} isMobile={isMobile} />
            )
          ) : activeSection === "setting" && session ? (
            settingPage === "outlets" && canFullAccess ? (
              <OutletAddressPage
                session={session}
                isMobile={isMobile}
                onAddressesUpdated={(nextAddresses: PortalBuyerAddress[]) => {
                  const updated: VerifiedBuyerSession = {
                    ...session,
                    addresses: nextAddresses,
                  };
                  setSession(updated);
                  localStorage.setItem(
                    PORTAL_SESSION_KEY,
                    JSON.stringify(updated)
                  );
                }}
              />
            ) : (
              <>
                <PageShell
                  title="Profile"
                  subtitle="View and update your contact details and portal security."
                >
                  <Box maw={640}>
                    <Stack gap="sm">
                      <Group justify="space-between" py={6} wrap="nowrap">
                        <Text size="xs" fw={600} c="dimmed" w={150}>
                          Company
                        </Text>
                        <Text size="sm" fw={500} flex={1}>
                          {session.buyer.buyer_name || "-"}
                        </Text>
                      </Group>
                      <Divider />

                      <Group justify="space-between" py={6} wrap="nowrap">
                        <Text size="xs" fw={600} c="dimmed" w={150}>
                          Display Name
                        </Text>
                        <Text size="sm" fw={500} flex={1}>
                          {session.contact.contact_name || "-"}
                        </Text>
                        <Button
                          size="compact-xs"
                          variant="default"
                          onClick={() => {
                            setAccountName(session.contact.contact_name || "");
                            setEditingAccountField("name");
                          }}
                        >
                          Edit
                        </Button>
                      </Group>
                      <Divider />

                      <Group justify="space-between" py={6} wrap="nowrap">
                        <Text size="xs" fw={600} c="dimmed" w={150}>
                          Email
                        </Text>
                        <Text size="sm" fw={500} flex={1}>
                          {session.contact.email || "-"}
                        </Text>
                      </Group>
                      <Divider />

                      <Group justify="space-between" py={6} wrap="nowrap">
                        <Text size="xs" fw={600} c="dimmed" w={150}>
                          Phone Number
                        </Text>
                        <Text size="sm" fw={500} flex={1}>
                          {session.contact.phone || "-"}
                        </Text>
                        <Button
                          size="compact-xs"
                          variant="default"
                          onClick={() => {
                            setAccountPhone(session.contact.phone || "");
                            setEditingAccountField("phone");
                          }}
                        >
                          Edit
                        </Button>
                      </Group>
                      <Divider />

                      <Group justify="space-between" py={6} wrap="nowrap">
                        <Text size="xs" fw={600} c="dimmed" w={150}>
                          Role
                        </Text>
                        <Text size="sm" fw={500} flex={1}>
                          {session.contact.role || "-"}
                        </Text>
                        <Button
                          size="compact-xs"
                          variant="default"
                          onClick={() => {
                            setAccountRole(session.contact.role || "");
                            setEditingAccountField("role");
                          }}
                        >
                          Edit
                        </Button>
                      </Group>
                      <Divider />

                      {session.portal_access_level === "approved" ? (
                        <Group justify="space-between" py={6} wrap="nowrap">
                          <Text size="xs" fw={600} c="dimmed" w={150}>
                            Password
                          </Text>
                          <Box flex={1}>
                            <Text size="sm" fw={500}>
                              Password Set
                            </Text>
                            <Text size="xs" c="dimmed">
                              Last changed:{" "}
                              {(() => {
                                const raw =
                                  session.contact.portal_requested_at ||
                                  session.contact.portal_approved_at;
                                if (!raw) return "-";
                                const s = String(raw).trim();
                                const num = Number(s);
                                const d =
                                  /^\d{10,13}$/.test(s) && Number.isFinite(num)
                                    ? new Date(
                                        s.length === 10 ? num * 1000 : num
                                      )
                                    : new Date(s);
                                if (Number.isNaN(d.getTime())) return s;
                                return `${String(d.getDate()).padStart(
                                  2,
                                  "0"
                                )}/${String(d.getMonth() + 1).padStart(
                                  2,
                                  "0"
                                )}/${d.getFullYear()}`;
                              })()}
                            </Text>
                          </Box>
                          <Button
                            size="compact-xs"
                            variant="default"
                            onClick={() => {
                              setCurrentPasswordInput("");
                              setNewPasswordInput("");
                              setConfirmPasswordInput("");
                              setChangePasswordError("");
                              setEditingAccountField("password");
                            }}
                          >
                            Change
                          </Button>
                        </Group>
                      ) : (
                        <>
                          <Group justify="space-between" py={6} wrap="nowrap">
                            <Text size="xs" fw={600} c="dimmed" w={150}>
                              Portal Access
                            </Text>
                            <Text size="sm" fw={600} flex={1}>
                              {session.portal_status === "pending"
                                ? "Pending Admin Approval"
                                : session.portal_status === "revoked"
                                ? "Revoked (Basic Mode)"
                                : "Basic Mode (Catalog & Order Submission)"}
                            </Text>
                          </Group>

                          <Divider />
                          <Stack gap="xs" pt={4}>
                            <Text size="sm" fw={600}>
                              Request Full Portal Access
                            </Text>
                            <Text size="xs" c="dimmed">
                              Set a password to request full access to Order
                              History, Listing Price, and Outlet Address
                              management. An HSG Global administrator will
                              approve your request.
                            </Text>
                            <PasswordInput
                              label="Portal Password"
                              placeholder="Minimum 6 characters"
                              value={accessPassword}
                              onChange={(e) => {
                                setAccessPassword(e.currentTarget.value);
                                setRequestAccessError("");
                              }}
                              maw={360}
                            />
                            {requestAccessError && (
                              <Text size="xs" c="red.7" fw={600}>
                                {requestAccessError}
                              </Text>
                            )}
                            <Group>
                              <Button
                                size="xs"
                                color="dark"
                                loading={requestingAccess}
                                onClick={async () => {
                                  if (accessPassword.trim().length < 6) {
                                    setRequestAccessError(
                                      "Password must be at least 6 characters."
                                    );
                                    return;
                                  }
                                  setRequestAccessError("");
                                  setRequestingAccess(true);
                                  try {
                                    const res = await requestPortalAccess({
                                      contact_id: session.contact.id,
                                      buyer_id: session.buyer.id,
                                      password: accessPassword,
                                    });
                                    const updated: VerifiedBuyerSession = {
                                      ...session,
                                      portal_status: res.portal_status,
                                      contact: {
                                        ...session.contact,
                                        portal_status: res.portal_status,
                                        portal_requested_at:
                                          res.portal_requested_at,
                                      },
                                    };
                                    setSession(updated);
                                    localStorage.setItem(
                                      PORTAL_SESSION_KEY,
                                      JSON.stringify(updated)
                                    );
                                    setAccessPassword("");
                                    notifications.show({
                                      color: "green",
                                      title: "Access Requested",
                                      message:
                                        "Your password has been saved and your full portal access request is pending approval.",
                                    });
                                  } catch (err) {
                                    setRequestAccessError(
                                      err instanceof Error
                                        ? err.message
                                        : "Failed to request access."
                                    );
                                  } finally {
                                    setRequestingAccess(false);
                                  }
                                }}
                              >
                                {session.portal_status === "pending"
                                  ? "Update Password & Resubmit Request"
                                  : "Request Full Access"}
                              </Button>
                            </Group>
                          </Stack>
                        </>
                      )}
                    </Stack>
                  </Box>
                </PageShell>

                <Modal
                  opened={Boolean(editingAccountField)}
                  onClose={() => setEditingAccountField(null)}
                  title={
                    editingAccountField === "name"
                      ? "Edit Display Name"
                      : editingAccountField === "phone"
                      ? "Edit Phone Number"
                      : editingAccountField === "password"
                      ? "Change Password"
                      : "Edit Role"
                  }
                  size="sm"
                  centered
                >
                  {editingAccountField === "password" ? (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        setChangePasswordError("");
                        if (!currentPasswordInput) {
                          setChangePasswordError("Current password is required.");
                          return;
                        }
                        if (newPasswordInput.trim().length < 6) {
                          setChangePasswordError(
                            "New password must be at least 6 characters."
                          );
                          return;
                        }
                        if (newPasswordInput !== confirmPasswordInput) {
                          setChangePasswordError("New passwords do not match.");
                          return;
                        }
                        setChangingPassword(true);
                        try {
                          const res = await changePortalPassword({
                            contact_id: session.contact.id,
                            buyer_id: session.buyer.id,
                            current_password: currentPasswordInput,
                            new_password: newPasswordInput,
                          });
                          const updated: VerifiedBuyerSession = {
                            ...session,
                            contact: {
                              ...session.contact,
                              portal_requested_at: String(
                                res.password_changed_at
                              ),
                            },
                          };
                          setSession(updated);
                          localStorage.setItem(
                            PORTAL_SESSION_KEY,
                            JSON.stringify(updated)
                          );
                          setEditingAccountField(null);
                          notifications.show({
                            color: "green",
                            title: "Password Updated",
                            message: "Your portal password has been changed.",
                          });
                        } catch (err) {
                          setChangePasswordError(
                            err instanceof Error
                              ? err.message
                              : "Failed to change password."
                          );
                        } finally {
                          setChangingPassword(false);
                        }
                      }}
                    >
                      <Stack gap="sm">
                        <PasswordInput
                          label="Current Password"
                          required
                          value={currentPasswordInput}
                          onChange={(e) =>
                            setCurrentPasswordInput(e.currentTarget.value)
                          }
                        />
                        <PasswordInput
                          label="New Password"
                          required
                          value={newPasswordInput}
                          onChange={(e) =>
                            setNewPasswordInput(e.currentTarget.value)
                          }
                        />
                        <PasswordInput
                          label="Confirm New Password"
                          required
                          value={confirmPasswordInput}
                          onChange={(e) =>
                            setConfirmPasswordInput(e.currentTarget.value)
                          }
                        />
                        {changePasswordError && (
                          <Text size="xs" c="red.7" fw={600}>
                            {changePasswordError}
                          </Text>
                        )}
                        <Group justify="flex-end" mt="xs">
                          <Button
                            variant="default"
                            size="xs"
                            disabled={changingPassword}
                            onClick={() => setEditingAccountField(null)}
                          >
                            Cancel
                          </Button>
                          <Button
                            type="submit"
                            size="xs"
                            loading={changingPassword}
                          >
                            Update Password
                          </Button>
                        </Group>
                      </Stack>
                    </form>
                  ) : (
                  <form onSubmit={handleSaveAccount}>
                    <Stack gap="sm">
                      {editingAccountField === "name" && (
                        <TextInput
                          label="Display Name"
                          required
                          value={accountName}
                          onChange={(e) => setAccountName(e.currentTarget.value)}
                        />
                      )}
                      {editingAccountField === "phone" && (
                        <TextInput
                          label="Phone Number"
                          placeholder="+65 9123 4567"
                          value={accountPhone}
                          onChange={(e) => setAccountPhone(e.currentTarget.value)}
                        />
                      )}
                      {editingAccountField === "role" && (
                        <Select
                          label="Role"
                      placeholder="Select role"
                      searchable
                      data={
                        accountRole && !ROLE_PRESETS.includes(accountRole)
                          ? [accountRole, ...ROLE_PRESETS]
                          : ROLE_PRESETS
                      }
                      value={accountRole || null}
                      onChange={(v) => setAccountRole(v || "")}
                    />
                  )}
                  <Group justify="flex-end" mt="xs">
                    <Button
                      variant="default"
                      size="xs"
                      onClick={() => setEditingAccountField(null)}
                    >
                      Cancel
                    </Button>
                    <Button type="submit" size="xs" loading={savingAccount}>
                      Save
                    </Button>
                  </Group>
                </Stack>
              </form>
                  )}
            </Modal>
            </>
            )
          ) : (
            <PageShell
              title={selectedBrand === "All" ? "Product Catalog" : selectedBrand}
              subtitle={
                session
                  ? `${session.buyer.buyer_name} · Browse catalog & place orders`
                  : "Browse B2B product catalog"
              }
            >
              {loadingCatalog ? (
                <Center py={80}>
                  <Loader size="sm" />
                </Center>
              ) : catalogError ? (
                <Center py={80}>
                  <Text size="sm" c="red">
                    {catalogError}
                  </Text>
                </Center>
              ) : filteredProducts.length === 0 ? (
                <Center py={80}>
                  <Text size="sm" c="dimmed">
                    No products match your search.
                  </Text>
                </Center>
              ) : (
                <SimpleGrid cols={{ base: 2, sm: 3, lg: 4 }} spacing={{ base: "xs", sm: "md" }}>
              {filteredProducts.map((p) => {
                const skuKey = p.sku.trim().toUpperCase();
                const priceEntry = priceBySku.get(skuKey);
                const showPrice =
                  canOrderWithPrice && priceEntry && priceEntry.price !== null;
                const inOrderQty = orderCart[p.sku]?.qty || 0;
                const inInquiry = Boolean(inquiryCart[p.sku]);

                return (
                  <Card
                    key={p.id || p.sku}
                    withBorder
                    padding="xs"
                    radius="md"
                    style={{ display: "flex", flexDirection: "column" }}
                  >
                    <Card.Section>
                      <AspectRatio ratio={1} bg="gray.1">
                        {p.image_url ? (
                          <Image src={p.image_url} alt={p.product_name} fit="cover" />
                        ) : (
                          <Center>
                            <IconPackage size={32} color="#94A3B8" />
                          </Center>
                        )}
                      </AspectRatio>
                    </Card.Section>

                    <Stack gap={4} mt="xs" flex={1}>
                      <Text fz={11} c="dimmed" fw={500} truncate>
                        {p.brand || "HSG Global"} · {p.sku}
                      </Text>
                      <Text size="sm" fw={500} lineClamp={2} lh={1.35}>
                        {p.product_name}
                      </Text>

                      <Box mt="auto" pt="xs" style={{ borderTop: "1px solid var(--mantine-color-gray-1)" }}>
                        {(() => {
                          const packQty = priceEntry?.packQty || parsePackQty(p.pack_size);
                          const uom = (p.uom || "CTN").trim() || "CTN";
                          const packLabel = packQty > 1 ? `${packQty}EA/${uom}` : uom;

                          return (
                            <>
                              {/* Desktop layout: Price + EA/CTN stacked on left, compact action button/stepper on right */}
                              <Group
                                visibleFrom="sm"
                                justify="space-between"
                                align="center"
                                gap="xs"
                                wrap="nowrap"
                              >
                                <Stack gap={0} miw={0}>
                                  {showPrice ? (
                                    <Text size="sm" fw={600} c="hsg.7" truncate>
                                      ${priceEntry!.price!.toFixed(2)}/{uom}
                                    </Text>
                                  ) : (
                                    <Text size="xs" fw={500} c="orange.7" truncate>
                                      Price on Inquiry
                                    </Text>
                                  )}
                                  <Text fz={11} c="dimmed" fw={400}>
                                    {packLabel}
                                  </Text>
                                </Stack>

                                {showPrice ? (
                                  inOrderQty > 0 ? (
                                    <Group gap={6} wrap="nowrap" style={{ flexShrink: 0 }}>
                                      <ActionIcon
                                        variant="default"
                                        size="sm"
                                        onClick={() => handleAdjustOrderQty(p.sku, -1)}
                                      >
                                        <IconMinus size={13} />
                                      </ActionIcon>
                                      <Text size="xs" fw={600} w={20} ta="center">
                                        {inOrderQty}
                                      </Text>
                                      <ActionIcon
                                        variant="default"
                                        size="sm"
                                        onClick={() => handleAdjustOrderQty(p.sku, 1)}
                                      >
                                        <IconPlus size={13} />
                                      </ActionIcon>
                                    </Group>
                                  ) : (
                                    <Button
                                      size="xs"
                                      variant="light"
                                      color="hsg"
                                      leftSection={<IconPlus size={13} />}
                                      onClick={() => handleAddToOrder(p)}
                                      style={{ flexShrink: 0 }}
                                    >
                                      Add to Order
                                    </Button>
                                  )
                                ) : inInquiry ? (
                                  <Button
                                    size="xs"
                                    variant="light"
                                    color="orange"
                                    leftSection={<IconCheck size={13} />}
                                    onClick={() => handleToggleInquiry(p)}
                                    style={{ flexShrink: 0 }}
                                  >
                                    Added
                                  </Button>
                                ) : (
                                  <Button
                                    size="xs"
                                    variant="light"
                                    color="orange"
                                    leftSection={<IconPlus size={13} />}
                                    onClick={() => handleToggleInquiry(p)}
                                    style={{ flexShrink: 0 }}
                                  >
                                    Inquiry
                                  </Button>
                                )}
                              </Group>

                              {/* Mobile layout: Price + EA/CTN top row, full-width button/stepper bottom row */}
                              <Stack gap={6} hiddenFrom="sm">
                                {showPrice ? (
                                  <Group justify="space-between" align="baseline" gap={4} wrap="nowrap">
                                    <Text size="sm" fw={600} c="hsg.7">
                                      ${priceEntry!.price!.toFixed(2)}/{uom}
                                    </Text>
                                    <Text fz={11} c="dimmed" fw={400} style={{ whiteSpace: "nowrap" }}>
                                      {packLabel}
                                    </Text>
                                  </Group>
                                ) : (
                                  <Group justify="space-between" align="baseline" gap={4} wrap="nowrap">
                                    <Text size="xs" fw={500} c="orange.7">
                                      Price on Inquiry
                                    </Text>
                                    <Text fz={11} c="dimmed" fw={400} style={{ whiteSpace: "nowrap" }}>
                                      {packLabel}
                                    </Text>
                                  </Group>
                                )}

                                {showPrice ? (
                                  inOrderQty > 0 ? (
                                    <Group justify="space-between" gap={4} wrap="nowrap">
                                      <ActionIcon
                                        variant="default"
                                        size="sm"
                                        onClick={() => handleAdjustOrderQty(p.sku, -1)}
                                      >
                                        <IconMinus size={13} />
                                      </ActionIcon>
                                      <Text size="xs" fw={600}>
                                        {inOrderQty}
                                      </Text>
                                      <ActionIcon
                                        variant="default"
                                        size="sm"
                                        onClick={() => handleAdjustOrderQty(p.sku, 1)}
                                      >
                                        <IconPlus size={13} />
                                      </ActionIcon>
                                    </Group>
                                  ) : (
                                    <Button
                                      size="xs"
                                      fullWidth
                                      variant="light"
                                      color="hsg"
                                      leftSection={<IconPlus size={13} />}
                                      onClick={() => handleAddToOrder(p)}
                                    >
                                      Add to Order
                                    </Button>
                                  )
                                ) : inInquiry ? (
                                  <Button
                                    size="xs"
                                    fullWidth
                                    variant="light"
                                    color="orange"
                                    leftSection={<IconCheck size={13} />}
                                    onClick={() => handleToggleInquiry(p)}
                                  >
                                    Added to Inquiry
                                  </Button>
                                ) : (
                                  <Button
                                    size="xs"
                                    fullWidth
                                    variant="light"
                                    color="orange"
                                    leftSection={<IconPlus size={13} />}
                                    onClick={() => handleToggleInquiry(p)}
                                  >
                                    Add to Inquiry
                                  </Button>
                                )}
                              </Stack>
                            </>
                          );
                        })()}
                      </Box>
                    </Stack>
                  </Card>
                );
              })}
                </SimpleGrid>
              )}
            </PageShell>
          )}
        </AppShell.Main>
      </AppShell>

      {/* Order / Inquiry Modal (100% matching Project12 Generate DO/INV Form) */}
      <Modal
        opened={activeModal !== null}
        onClose={() => setActiveModal(null)}
        title={activeModal === "order" ? "B2B Direct Order" : "Product Inquiry"}
        fullScreen={isMobile}
        size={isMobile ? "100%" : "92%"}
        centered={!isMobile}
        styles={{
          content: { overflow: "hidden" },
          body: {
            height: isMobile ? "calc(100dvh - 60px)" : "78vh",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
          },
        }}
      >
        {(() => {
          const isOrderModal = activeModal === "order";
          const modalLines = isOrderModal ? orderLines : inquiryLines;
          if (submittedResult) {
            return (
              <Center flex={1}>
                <Stack align="center" gap="md" ta="center">
                  {submittedResult.mode === "order" ? (
                    <>
                      <IconCheck size={42} color="#166534" />
                      <Text size="md" fw={700}>
                        Order Submitted
                      </Text>
                      <Text size="sm" c="dimmed">
                        Order Reference: <strong>{submittedResult.docNumber}</strong>
                      </Text>
                      {submittedResult.pdfPayload && (
                        <Group justify="center" gap="xs" wrap="nowrap">
                          <Button
                            variant="default"
                            leftSection={<IconSearch size={16} />}
                            onClick={() => previewPortalOrderPdf(submittedResult.pdfPayload!)}
                          >
                            Preview PO
                          </Button>
                          <Button
                            leftSection={<IconFileDownload size={16} />}
                            onClick={() => downloadPortalOrderPdf(submittedResult.pdfPayload!)}
                          >
                            Download PO
                          </Button>
                        </Group>
                      )}
                    </>
                  ) : (
                    <>
                      <IconMail size={42} color="#D97706" />
                      <Text size="md" fw={700}>
                        Product Inquiry Sent
                      </Text>
                      <Text size="xs" c="dimmed" maw={340}>
                        Our sales team has received your product inquiry by email (
                        {(submittedResult.sentTo || ["sales@hsg-global.com"]).join(", ")}).
                      </Text>
                    </>
                  )}
                  <Button
                    variant="default"
                    size="xs"
                    mt={32}
                    onClick={() => {
                      setSubmittedResult(null);
                      setActiveModal(null);
                    }}
                  >
                    Done
                  </Button>
                </Stack>
              </Center>
            );
          }

          if (modalLines.length === 0) {
            return (
              <Center flex={1}>
                <Text size="sm" c="dimmed">
                  {isOrderModal
                    ? "Your order cart is empty."
                    : "No products added to inquiry yet."}
                </Text>
              </Center>
            );
          }

          return (
            <>
              <Flex
                flex={1}
                mih={0}
                gap="md"
                direction={{ base: "column", md: "row" }}
                style={{
                  overflowY: isMobile ? "auto" : "hidden",
                  overflowX: "hidden",
                }}
              >
                {/* Column 1 (Left): Order / Inquiry Header Details */}
                <ScrollArea
                  w={{ base: "100%", md: 405 }}
                  style={{ flexShrink: 0, overflow: isMobile ? "visible" : undefined }}
                  type="auto"
                >
                  <Stack gap="sm" pr={{ base: 0, md: "md" }}>
                    {session ? (
                      <>
                        {isOrderModal && (
                          <TextInput
                            label="Requested Delivery Date"
                            type="date"
                            value={deliveryDate}
                            onChange={(e) => setDeliveryDate(e.currentTarget.value)}
                          />
                        )}

                        <Select
                          label="Delivery Outlet / Address"
                          placeholder="Type outlet name, address, or postal code..."
                          searchable
                          clearable
                          nothingFoundMessage="No outlet found"
                          data={session.addresses.map((a) => ({
                            value: a.id,
                            label: `${a.location_name} — ${a.address} (${a.postal_code})`,
                          }))}
                          value={selectedAddressId || null}
                          onChange={(v) => setSelectedAddressId(v || "")}
                        />

                        <TextInput
                          label="Buyer / Chain"
                          value={session.buyer.buyer_name}
                          readOnly
                        />

                        {(() => {
                          const addr =
                            session.addresses.find((a) => a.id === selectedAddressId) ||
                            session.addresses[0];
                          return (
                            <>
                              <Group gap="xs" wrap="nowrap" align="flex-end">
                                <TextInput
                                  flex={1}
                                  label="Location / Outlet Name"
                                  value={addr?.location_name || "-"}
                                  readOnly
                                />
                                <TextInput
                                  w={110}
                                  label="Postal Code"
                                  value={addr?.postal_code || "-"}
                                  readOnly
                                />
                              </Group>

                              <Textarea
                                label="Delivery Address"
                                rows={2}
                                value={addr?.address || "-"}
                                readOnly
                              />
                            </>
                          );
                        })()}
                      </>
                    ) : (
                      <>
                        <TextInput
                          label="Company / Buyer Name"
                          value={guestBuyerName}
                          onChange={(e) => setGuestBuyerName(e.currentTarget.value)}
                        />
                        <Group grow>
                          <TextInput
                            label="Contact Name"
                            value={guestContactName}
                            onChange={(e) => setGuestContactName(e.currentTarget.value)}
                          />
                          <TextInput
                            label="Contact Phone"
                            value={guestContactPhone}
                            onChange={(e) => setGuestContactPhone(e.currentTarget.value)}
                          />
                        </Group>
                        <TextInput
                          label="Contact Email"
                          type="email"
                          value={guestContactEmail}
                          onChange={(e) => setGuestContactEmail(e.currentTarget.value)}
                        />
                        <Textarea
                          label="Delivery Address"
                          rows={2}
                          value={guestAddress}
                          onChange={(e) => setGuestAddress(e.currentTarget.value)}
                        />
                      </>
                    )}

                    <Textarea
                      label={isOrderModal ? "Remark (Optional)" : "Inquiry / Questions"}
                      rows={2}
                      placeholder={
                        isOrderModal
                          ? "Delivery instructions or order notes..."
                          : "Ask about product price, MOQ, lead time, or details..."
                      }
                      value={remark}
                      onChange={(e) => setRemark(e.currentTarget.value)}
                    />

                    <Divider />

                    <Group justify="space-between">
                      <Text size="xs" c="dimmed">
                        {isOrderModal ? "Total Order Qty" : "Total Items"}
                      </Text>
                      <Text size="sm" fw={700}>
                        {isOrderModal
                          ? (() => {
                              const totalCtn = modalLines.reduce((sum, l) => sum + l.qty, 0);
                              const totalEa = modalLines.reduce((sum, l) => {
                                const pe = priceBySku.get(l.product.sku.trim().toUpperCase());
                                const pack = pe?.packQty || parsePackQty(l.product.pack_size);
                                return sum + l.qty * pack;
                              }, 0);
                              return `${totalEa} EA | ${totalCtn} CTN`;
                            })()
                          : `${modalLines.length} SKU${modalLines.length > 1 ? "s" : ""}`}
                      </Text>
                    </Group>

                    {isOrderModal && (
                      <Group justify="space-between">
                        <Text size="xs" c="dimmed">
                          Total Amount
                        </Text>
                        <Text size="sm" fw={700} c="hsg.8">
                          $
                          {modalLines
                            .reduce((sum, l) => sum + l.qty * (l.unitPrice || 0), 0)
                            .toFixed(2)}
                        </Text>
                      </Group>
                    )}
                  </Stack>
                </ScrollArea>

                <Divider orientation="vertical" visibleFrom="md" />

                {/* Column 2 (Right): Scrollable Items Table */}
                <Box
                  flex={isMobile ? undefined : 1}
                  miw={0}
                  mih={isMobile ? 220 : 0}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    overflow: isMobile ? "visible" : "hidden",
                    flexShrink: 0,
                  }}
                >
                  <Group justify="space-between" align="center" mb="xs">
                    <Text size="sm" fw={600}>
                      {isOrderModal ? "Order Items" : "Inquiry Items"} ({modalLines.length})
                    </Text>
                  </Group>

                  <ScrollArea
                    flex={isMobile ? undefined : 1}
                    mih={isMobile ? 180 : 0}
                    style={{
                      border: "1px solid var(--mantine-color-default-border)",
                      borderRadius: "var(--mantine-radius-default)",
                    }}
                  >
                    <Table highlightOnHover>
                      <Table.Thead>
                        <Table.Tr>
                          <Table.Th w={115}>SKU</Table.Th>
                          <Table.Th>Description</Table.Th>
                          {isOrderModal && <Table.Th w={85}>Qty (CTN)</Table.Th>}
                          <Table.Th w={85}>Packing</Table.Th>
                          {isOrderModal && <Table.Th w={95}>Unit Price</Table.Th>}
                          {isOrderModal && <Table.Th w={95}>Total</Table.Th>}
                          <Table.Th w={40} />
                        </Table.Tr>
                      </Table.Thead>
                      <Table.Tbody>
                        {modalLines.map((l) => {
                          const pe = priceBySku.get(l.product.sku.trim().toUpperCase());
                          const pack = pe?.packQty || parsePackQty(l.product.pack_size);
                          const uom = (l.product.uom || "CTN").trim() || "CTN";
                          const hasPrice = isOrderModal && l.unitPrice !== null;
                          const eaPrice =
                            hasPrice && pe?.eaPrice !== undefined && pe?.eaPrice !== null
                              ? pe.eaPrice
                              : hasPrice
                                ? Number((l.unitPrice! / pack).toFixed(4))
                                : null;
                          const lineTotal = hasPrice ? l.qty * l.unitPrice! : null;
                          return (
                            <Table.Tr key={l.product.sku}>
                              <Table.Td>
                                <Text size="xs" fw={600}>
                                  {l.product.sku}
                                </Text>
                              </Table.Td>
                              <Table.Td>
                                <Text size="xs">{l.product.product_name}</Text>
                              </Table.Td>
                              {isOrderModal && (
                                <Table.Td>
                                  <NumberInput
                                    size="xs"
                                    min={1}
                                    hideControls
                                    value={l.qty}
                                    onChange={(val) =>
                                      handleSetOrderQty(
                                        l.product.sku,
                                        Math.max(1, Math.floor(Number(val) || 1))
                                      )
                                    }
                                  />
                                </Table.Td>
                              )}
                              <Table.Td>
                                <Text size="xs" c="dimmed">
                                  {pack} EA/{uom}
                                </Text>
                              </Table.Td>
                              {isOrderModal && (
                                <Table.Td>
                                  <Text size="xs" fw={600}>
                                    {eaPrice !== null ? `$${eaPrice.toFixed(2)}` : "—"}
                                  </Text>
                                </Table.Td>
                              )}
                              {isOrderModal && (
                                <Table.Td>
                                  <Text size="xs" fw={700}>
                                    {lineTotal !== null ? `$${lineTotal.toFixed(2)}` : "—"}
                                  </Text>
                                </Table.Td>
                              )}
                              <Table.Td>
                                <ActionIcon
                                  size="sm"
                                  variant="subtle"
                                  color="red"
                                  aria-label="Remove item"
                                  onClick={() =>
                                    isOrderModal
                                      ? handleSetOrderQty(l.product.sku, 0)
                                      : handleToggleInquiry(l.product)
                                  }
                                >
                                  <IconTrash size={15} stroke={1.6} />
                                </ActionIcon>
                              </Table.Td>
                            </Table.Tr>
                          );
                        })}
                      </Table.Tbody>
                    </Table>
                  </ScrollArea>
                </Box>
              </Flex>

              <Divider my="sm" />

              <Group justify="flex-end">
                <Button variant="default" onClick={() => setActiveModal(null)}>
                  Cancel
                </Button>
                <Button loading={submitting} onClick={() => void handleSubmitCart()}>
                  {isOrderModal ? "Submit Order" : "Send Product Inquiry"}
                </Button>
              </Group>
            </>
          );
        })()}
      </Modal>
    </>
  );
}
