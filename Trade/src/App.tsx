import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useDisclosure, useMediaQuery } from "@mantine/hooks";
import { notifications } from "@mantine/notifications";
import { ActionIcon, Alert, Anchor, AspectRatio, Badge, Box, Button, Card, Center, Collapse, Divider, Flex, Group, Image, Loader, Modal, NumberInput, PasswordInput, ScrollArea, SegmentedControl, Select, SimpleGrid, Stack, Table, Text, Textarea, TextInput, Tooltip, useComputedColorScheme, useMantineColorScheme } from "@mantine/core";
import { IconLayoutDashboard, IconPackage, IconClipboardList, IconSettings, IconLogout, IconLogin, IconShoppingCart, IconMail, IconSearch, IconMinus, IconPlus, IconCheck, IconFileDownload, IconTrash, IconX } from "@tabler/icons-react";
import { OrbitAppShell, type OrbitNavSection } from "../../shared/components/shell/OrbitAppShell";
import { AuthSplitLayout } from "../../shared/components/AuthSplitLayout";
import { PdfModule } from "../../shared/components/PdfModule";
import { useOrbitAppVersions } from "../../shared/lib/useAppVersions";
import { PortalProduct, PortalBuyerAddress, VerifiedBuyerSession, ConfirmNewEmailResponse, PasswordRequiredResponse, SupplierSetPasswordResponse, VerifiedSupplierSession, fetchB2bCatalog, fetchB2bPortalSettings, checkB2bGate, refreshBuyerSession, setSupplierTradePassword, confirmB2bNewEmail, submitB2bPortalOrder, refreshSupplierSession, updateB2bAccount, requestPortalAccess, changePortalPassword } from "./api";
import { OrderHistoryPage } from "./routes/OrdersPage";
import { ListingPricePage } from "./routes/PriceListingPage";
import { DocumentsPage } from "./routes/DocumentsPage";
import { OutletAddressPage } from "./routes/OutletAddressPage";
import { ConsignmentPage, type OtConsignmentTab } from "./routes/ConsignmentPage";
import { IconArrowsLeftRight } from "@tabler/icons-react";
import { buildPortalOrderPdfBlobUrl, downloadPortalOrderPdf } from "../../shared/lib/pdfGenerator";
import { PageContainer as PageShell } from "../../shared/components/PageContainer";
import { UnderConstructionView } from "../../shared/components/UnderConstructionView";
import {
  fetchLiveStatusKeys,
  isBlockedUnderConstruction,
  resolveOtPageKey,
} from "../../shared/lib/underConstruction";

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

function brandToSlug(brand: string): string {
  if (!brand || brand === "All") return "all";
  return brand
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "all";
}

function parsePackQty(packSize?: string): number {
  if (!packSize) return 1;
  const m = String(packSize).trim().match(/^(\d+)/);
  const n = m ? parseInt(m[1], 10) : 1;
  return Number.isFinite(n) && n > 0 ? n : 1;
}

const PORTAL_SESSION_KEY = "b2b_portal_session";
const PORTAL_SUPPLIER_SESSION_KEY = "b2b_portal_supplier_session";
const PORTAL_GUEST_UNTIL_KEY = "b2b_portal_guest_until";
const GUEST_SKIP_TTL_MS = 3600_000;

function hasActiveGuestSkip(): boolean {
  try {
    const until = Number(localStorage.getItem(PORTAL_GUEST_UNTIL_KEY) || 0);
    if (until > Date.now()) return true;
    if (until > 0) localStorage.removeItem(PORTAL_GUEST_UNTIL_KEY);
  } catch {
    // ignore
  }
  return false;
}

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

function loadStoredSupplierSession(): VerifiedSupplierSession | null {
  try {
    const raw = localStorage.getItem(PORTAL_SUPPLIER_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as VerifiedSupplierSession;
    if (parsed && parsed.status === "verified" && parsed.supplier?.id) {
      return parsed;
    }
  } catch {
    // ignore invalid JSON
  }
  return null;
}

function ProfileFieldRow({
  label,
  value,
  action,
}: {
  label: string;
  value: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <Flex
      py={6}
      gap={{ base: 4, sm: "md" }}
      direction={{ base: "column", sm: "row" }}
      align={{ base: "stretch", sm: "center" }}
      justify="space-between"
    >
      <Text
        size="xs"
        fw={600}
        c="dimmed"
        w={{ base: "auto", sm: 150 }}
        style={{ flexShrink: 0 }}
      >
        {label}
      </Text>
      <Group
        justify="space-between"
        align="center"
        gap="sm"
        flex={1}
        wrap="nowrap"
        miw={0}
      >
        <Box flex={1} miw={0}>
          {typeof value === "string" ? (
            <Text size="sm" fw={500} style={{ wordBreak: "break-word" }}>
              {value}
            </Text>
          ) : (
            value
          )}
        </Box>
        {action}
      </Group>
    </Flex>
  );
}

export function App() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const appVersions = useOrbitAppVersions();
  const ucQuery = useQuery({
    queryKey: ["under-construction"],
    queryFn: () =>
      fetchLiveStatusKeys(
        import.meta.env.DEV ? "" : "https://orbit.hsgglobalpteltd.workers.dev"
      ),
    staleTime: 60_000,
  });
  const ucKeys = ucQuery.data;
  const otPageKey = resolveOtPageKey(pathname);
  const initialSession = useMemo(() => loadStoredSession(), []);
  const initialSupplierSession = useMemo(() => loadStoredSupplierSession(), []);

  const catalogQuery = useQuery({
    queryKey: ["b2b", "catalog"],
    queryFn: () => fetchB2bCatalog(),
  });
  const settingsQuery = useQuery({
    queryKey: ["b2b", "portal-settings"],
    queryFn: () => fetchB2bPortalSettings(),
  });
  const products = catalogQuery.data ?? [];
  const loadingCatalog = catalogQuery.isPending;
  const catalogError =
    catalogQuery.error instanceof Error ? catalogQuery.error.message : "";
  const b2bContactEmail = useMemo(() => {
    const first = settingsQuery.data?.notification_emails?.find(
      (e) => e && e.includes("@")
    );
    return first ? first.trim() : "sales@hsg-global.com";
  }, [settingsQuery.data]);

  // Full-screen Gatekeeper state (no popup)
  const [loginType, setLoginType] = useState<"buyer" | "supplier">("buyer");
  const [gateActive, setGateActive] = useState(() => {
    if (initialSession || initialSupplierSession) return false;
    if (typeof window !== "undefined" && window.location.hash === "#catalog") {
      return false;
    }
    return !hasActiveGuestSkip();
  });
  const [companyCodeInput, setCompanyCodeInput] = useState("");
  const [emailInput, setEmailInput] = useState("");
  const [gateLoading, setGateLoading] = useState(false);
  const [gateError, setGateError] = useState("");
  const [confirmNewEmail, setConfirmNewEmail] =
    useState<ConfirmNewEmailResponse | null>(null);
  const [passwordRequired, setPasswordRequired] =
    useState<PasswordRequiredResponse | null>(null);
  const [supplierSetPassword, setSupplierSetPassword] =
    useState<SupplierSetPasswordResponse | null>(null);
  const [supplierNewPassword, setSupplierNewPassword] = useState("");
  const [supplierConfirmPassword, setSupplierConfirmPassword] = useState("");
  const [gatePasswordInput, setGatePasswordInput] = useState("");
  const [newContactName, setNewContactName] = useState("");
  const [newContactPhone, setNewContactPhone] = useState("");
  const [newContactRole, setNewContactRole] = useState("Buyer / Purchasing");

  const [session, setSession] = useState<VerifiedBuyerSession | null>(initialSession);
  const [supplierSession, setSupplierSession] =
    useState<VerifiedSupplierSession | null>(initialSupplierSession);

  // Navigation & Filters
  const isMobile = Boolean(useMediaQuery("(max-width: 47.99em)"));
  const { setColorScheme } = useMantineColorScheme();
  const computedColorScheme = useComputedColorScheme("light", {
    getInitialValueInEffect: true,
  });
  const [collapsed, setCollapsed] = useState(false);
  const activeSection: "dash" | "catalog" | "orders" | "consignment" | "setting" =
    !session && !supplierSession
      ? "catalog"
      : pathname.startsWith("/catalog") && !supplierSession
        ? "catalog"
        : pathname.startsWith("/consignment")
          ? "consignment"
          : pathname.startsWith("/b2b")
            ? "orders"
            : pathname.startsWith("/setting")
              ? "setting"
              : "dash";
  const consignmentPage: OtConsignmentTab =
    pathname === "/consignment/orders" ||
    pathname === "/consignment/delivery" ||
    pathname === "/consignment/return"
      ? "orders"
      : pathname === "/consignment/stock"
        ? "stock"
        : pathname === "/consignment/scan-sales"
          ? "scan-sales"
          : "goods";
  const ordersPage: "history" | "listing-price" | "documents" =
    pathname === "/b2b/listing-prices"
      ? "listing-price"
      : pathname === "/b2b/documents"
        ? "documents"
        : "history";
  const settingPage: "profile" | "outlets" =
    pathname === "/setting/address" ? "outlets" : "profile";

  const setActiveSection = (section: "dash" | "catalog" | "orders" | "consignment" | "setting") => {
    if (section === "dash") navigate({ to: "/" });
    else if (section === "catalog") {
      if (supplierSession) {
        navigate({ to: "/" });
      } else if (!session) {
        window.location.hash = "catalog";
      } else {
        navigate({ to: "/catalog/$brand", params: { brand: "all" } });
      }
    } else if (section === "consignment") navigate({ to: "/consignment/goods" });
    else if (section === "orders") navigate({ to: "/b2b/orders" });
    else navigate({ to: "/setting/account" });
  };
  const setConsignmentPage = (tab: OtConsignmentTab) => {
    if (tab === "orders") navigate({ to: "/consignment/orders" });
    else if (tab === "stock") navigate({ to: "/consignment/stock" });
    else if (tab === "scan-sales") navigate({ to: "/consignment/scan-sales" });
    else navigate({ to: "/consignment/goods" });
  };
  const setOrdersPage = (page: "history" | "listing-price" | "documents") => {
    if (page === "history") navigate({ to: "/b2b/orders" });
    else if (page === "listing-price") navigate({ to: "/b2b/listing-prices" });
    else navigate({ to: "/b2b/documents" });
  };
  const setSettingPage = (page: "profile" | "outlets") => {
    if (page === "outlets") navigate({ to: "/setting/address" });
    else navigate({ to: "/setting/account" });
  };

  useEffect(() => {
    const isAuthed = Boolean(session || supplierSession);
    if (isAuthed) {
      if (pathname === "/login") {
        navigate({ to: "/" });
      } else if (supplierSession && pathname.startsWith("/catalog")) {
        navigate({ to: "/" });
      }
      return;
    }
    const isGuestCatalog =
      (typeof window !== "undefined" && window.location.hash === "#catalog") ||
      (pathname === "/" && hasActiveGuestSkip());
    if (isGuestCatalog) {
      if (gateActive) setGateActive(false);
      if (typeof window !== "undefined" && window.location.hash !== "#catalog") {
        window.location.hash = "catalog";
      }
    } else {
      if (!gateActive) setGateActive(true);
      if (pathname !== "/login") {
        navigate({ to: "/login" });
      }
    }
  }, [session, supplierSession, pathname, gateActive, navigate]);
  const [mobileNavOpened, { toggle: toggleMobileNav, close: closeMobileNav }] =
    useDisclosure(false);
  const [activeModal, setActiveModal] = useState<"order" | "inquiry" | null>(null);
  const [search, setSearch] = useState("");
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [selectedBrand, setSelectedBrand] = useState("All");

  // Portal Access Request state
  const [accessPassword, setAccessPassword] = useState("");
  const [requestingAccess, setRequestingAccess] = useState(false);
  const [requestAccessError, setRequestAccessError] = useState("");

  // Account profile edit state
  const [accountName, setAccountName] = useState(
    () =>
      initialSession?.contact?.contact_name ||
      initialSupplierSession?.supplier?.contact_person ||
      ""
  );
  const [accountPhone, setAccountPhone] = useState(
    () =>
      initialSession?.contact?.phone ||
      initialSupplierSession?.supplier?.phone ||
      ""
  );
  const [accountRole, setAccountRole] = useState(
    () =>
      initialSession?.contact?.role ||
      initialSupplierSession?.supplier?.role ||
      ""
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
  const [poPreview, setPoPreview] = useState<{
    title: string;
    url: string | null;
    loading: boolean;
  } | null>(null);

  useEffect(() => {
    if (
      initialSession?.buyer?.company_code &&
      initialSession?.contact?.email
    ) {
      refreshBuyerSession(
        initialSession.buyer.company_code,
        initialSession.contact.email
      )
        .then((fresh) => {
          if (
            fresh.status === "verified" &&
            !("account_type" in fresh && fresh.account_type === "supplier")
          ) {
            setSession(fresh);
            localStorage.setItem(PORTAL_SESSION_KEY, JSON.stringify(fresh));
            setSelectedAddressId((prev) => prev || fresh.addresses[0]?.id || "");
          }
        })
        .catch(() => {
          // Keep existing stored session if offline/transient error
        });
    }
    if (
      initialSupplierSession?.supplier?.id &&
      initialSupplierSession?.supplier?.email
    ) {
      refreshSupplierSession({
        supplier_id: initialSupplierSession.supplier.id,
        email: initialSupplierSession.supplier.email,
      })
        .then((fresh) => {
          setSupplierSession(fresh);
          localStorage.setItem(PORTAL_SUPPLIER_SESSION_KEY, JSON.stringify(fresh));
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
    } else if (supplierSession?.supplier) {
      setAccountName(supplierSession.supplier.contact_person || "");
      setAccountPhone(supplierSession.supplier.phone || "");
      setAccountRole(supplierSession.supplier.role || "");
    }
  }, [
    session?.contact?.id,
    session?.contact?.contact_name,
    session?.contact?.phone,
    session?.contact?.role,
    supplierSession?.supplier?.id,
    supplierSession?.supplier?.contact_person,
    supplierSession?.supplier?.phone,
    supplierSession?.supplier?.role,
  ]);

  const handleSaveAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session && !supplierSession) return;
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
      if (supplierSession) {
        const updatedContact = await updateB2bAccount({
          account_type: "supplier",
          contact_id: supplierSession.supplier.contact_id || "",
          supplier_id: supplierSession.supplier.id,
          email: supplierSession.supplier.email,
          contact_name: trimmedName,
          phone: accountPhone.trim(),
          role: accountRole.trim(),
        });
        const updatedSupplierSession: VerifiedSupplierSession = {
          ...supplierSession,
          supplier: {
            ...supplierSession.supplier,
            contact_id: updatedContact.id || supplierSession.supplier.contact_id,
            contact_person: updatedContact.contact_name,
            phone: updatedContact.phone,
            role: updatedContact.role,
          },
        };
        setSupplierSession(updatedSupplierSession);
        localStorage.setItem(
          PORTAL_SUPPLIER_SESSION_KEY,
          JSON.stringify(updatedSupplierSession)
        );
      } else if (session) {
        const updatedContact = await updateB2bAccount({
          account_type: "buyer",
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
      }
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

  useEffect(() => {
    if (!pathname.startsWith("/catalog/")) return;
    const slug = pathname.slice("/catalog/".length).split("/")[0].toLowerCase();
    if (!slug || slug === "all") {
      setSelectedBrand("All");
      return;
    }
    const matched = brands.find((b) => brandToSlug(b) === slug);
    if (matched) setSelectedBrand(matched);
  }, [pathname, brands]);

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

  const applyVerifiedSession = (
    verified: VerifiedBuyerSession | VerifiedSupplierSession
  ) => {
    localStorage.removeItem(PORTAL_GUEST_UNTIL_KEY);
    if ("account_type" in verified && verified.account_type === "supplier") {
      setSession(null);
      localStorage.removeItem(PORTAL_SESSION_KEY);
      setSupplierSession(verified);
      localStorage.setItem(PORTAL_SUPPLIER_SESSION_KEY, JSON.stringify(verified));
    } else {
      const buyerSess = verified as VerifiedBuyerSession;
      setSupplierSession(null);
      localStorage.removeItem(PORTAL_SUPPLIER_SESSION_KEY);
      setSession(buyerSess);
      localStorage.setItem(PORTAL_SESSION_KEY, JSON.stringify(buyerSess));
      setSelectedAddressId(buyerSess.addresses[0]?.id || "");
    }
    setGateActive(false);
    setConfirmNewEmail(null);
    setPasswordRequired(null);
    setSupplierSetPassword(null);
    setGatePasswordInput("");
    setSupplierNewPassword("");
    setSupplierConfirmPassword("");
    navigate({ to: "/" });
  };

  const handleGateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setGateError("");
    setGateLoading(true);
    try {
      const res = await checkB2bGate(companyCodeInput, emailInput, {
        basicOnly: loginType === "buyer" ? isMobile : false,
        accountType: loginType,
      });
      if (res.status === "confirm_new_email") {
        setNewContactRole(
          res.account_type === "supplier" ? "Supplier / Account" : "Buyer / Purchasing"
        );
        setConfirmNewEmail(res);
      } else if (res.status === "supplier_set_password") {
        setSupplierNewPassword("");
        setSupplierConfirmPassword("");
        setSupplierSetPassword(res);
      } else if (res.status === "password_required") {
        if (isMobile && loginType === "buyer") {
          const basicRes = await checkB2bGate(res.company_code, res.email, {
            basicOnly: true,
            accountType: "buyer",
          });
          if (basicRes.status === "verified") {
            applyVerifiedSession(basicRes);
          }
        } else {
          setGatePasswordInput("");
          setPasswordRequired(res);
        }
      } else if (res.status === "verified") {
        applyVerifiedSession(res);
      }
    } catch (err) {
      setGateError(err instanceof Error ? err.message : "Gate check failed");
    } finally {
      setGateLoading(false);
    }
  };

  const handleSupplierSetPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supplierSetPassword) return;
    setGateError("");
    if (supplierNewPassword.trim().length < 4) {
      setGateError("Password must be at least 4 characters.");
      return;
    }
    if (supplierNewPassword !== supplierConfirmPassword) {
      setGateError("Passwords do not match.");
      return;
    }
    setGateLoading(true);
    try {
      const verified = await setSupplierTradePassword({
        supplier_id: supplierSetPassword.supplier_id,
        email: supplierSetPassword.email,
        password: supplierNewPassword,
      });
      applyVerifiedSession(verified);
    } catch (err) {
      setGateError(err instanceof Error ? err.message : "Could not set password");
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
        {
          password: gatePasswordInput,
          accountType: passwordRequired.account_type || loginType,
        }
      );
      if (res.status === "verified") {
        applyVerifiedSession(res);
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
        { basicOnly: true, accountType: "buyer" }
      );
      if (res.status === "verified") {
        applyVerifiedSession(res);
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
      const res = await confirmB2bNewEmail({
        company_code: confirmNewEmail.company_code,
        email: confirmNewEmail.email,
        account_type: confirmNewEmail.account_type || loginType,
        contact_name: newContactName,
        phone: newContactPhone,
        role: newContactRole,
      });
      if (res.status === "supplier_set_password") {
        setConfirmNewEmail(null);
        setSupplierNewPassword("");
        setSupplierConfirmPassword("");
        setSupplierSetPassword(res);
      } else if (res.status === "password_required") {
        setConfirmNewEmail(null);
        setGatePasswordInput("");
        setPasswordRequired(res);
      } else if (res.status === "verified") {
        applyVerifiedSession(res);
      }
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
      <AuthSplitLayout
        versionLabel={appVersions.ot_version}
        colorScheme={computedColorScheme === "dark" ? "dark" : "light"}
        onToggleColorScheme={() =>
          setColorScheme(computedColorScheme === "dark" ? "light" : "dark")
        }
      >
              <Stack gap="md">
                <Box ta="center">
                  <Text size="lg" fw={700}>
                    HSG Global Trade
                  </Text>
                  <Text size="xs" c="dimmed" mt={4}>
                    Wholesale ordering and trade portal for HSG Global partners.
                  </Text>
                </Box>

                <SegmentedControl
                  fullWidth
                  color="hsg"
                  value={loginType}
                  onChange={(val) => {
                    setLoginType(val === "supplier" ? "supplier" : "buyer");
                    setGateError("");
                    setPasswordRequired(null);
                    setConfirmNewEmail(null);
                    setSupplierSetPassword(null);
                  }}
                  data={[
                    { label: "Buyer", value: "buyer" },
                    { label: "Supplier", value: "supplier" },
                  ]}
                />

            {supplierSetPassword ? (
              <form onSubmit={handleSupplierSetPasswordSubmit}>
                <Stack gap="sm">
                  <Alert color="blue" variant="light">
                    <Text size="xs">
                      Welcome, <strong>{supplierSetPassword.supplier_name}</strong>. Set a
                      password to submit your Supplier Trade account activation request.
                    </Text>
                  </Alert>

                  <PasswordInput
                    label="New Password"
                    placeholder="Minimum 4 characters"
                    required
                    value={supplierNewPassword}
                    onChange={(e) => setSupplierNewPassword(e.currentTarget.value)}
                  />
                  <PasswordInput
                    label="Confirm Password"
                    placeholder="Re-enter password"
                    required
                    value={supplierConfirmPassword}
                    onChange={(e) => setSupplierConfirmPassword(e.currentTarget.value)}
                  />

                  {gateError && (
                    <Alert color="red" variant="light" p="xs">
                      <Text size="xs">{gateError}</Text>
                    </Alert>
                  )}

                  <Button type="submit" fullWidth loading={gateLoading}>
                    Set Password &amp; Request Activation
                  </Button>

                  <Button
                    variant="default"
                    size="xs"
                    disabled={gateLoading}
                    onClick={() => {
                      setSupplierSetPassword(null);
                      setGateError("");
                    }}
                  >
                    Back
                  </Button>
                </Stack>
              </form>
            ) : passwordRequired ? (
              <form onSubmit={handlePasswordSubmit}>
                <Stack gap="sm">
                  <Alert color="green" variant="light">
                    <Text size="xs">
                      Welcome back,{" "}
                      <strong>
                        {passwordRequired.contact_name || passwordRequired.email}
                      </strong>{" "}
                      ({passwordRequired.supplier_name || passwordRequired.buyer_name}). Enter
                      your password to continue.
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
                    Sign In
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
                    {passwordRequired.account_type !== "supplier" && (
                      <Button
                        variant="subtle"
                        size="xs"
                        disabled={gateLoading}
                        onClick={() => void handleContinueBasicMode()}
                      >
                        Continue Basic Mode
                      </Button>
                    )}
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
                      setSupplierSession(null);
                      localStorage.removeItem(PORTAL_SESSION_KEY);
                      localStorage.removeItem(PORTAL_SUPPLIER_SESSION_KEY);
                      localStorage.setItem(
                        PORTAL_GUEST_UNTIL_KEY,
                        String(Date.now() + GUEST_SKIP_TTL_MS)
                      );
                      setGateActive(false);
                      navigate({ to: "/", hash: "catalog" });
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
      </AuthSplitLayout>
    );
  }

  const handleOpenGate = () => {
    setGateActive(true);
    navigate({ to: "/login" });
  };

  const handleSwitchBuyer = () => {
    setSession(null);
    setSupplierSession(null);
    localStorage.removeItem(PORTAL_SESSION_KEY);
    localStorage.removeItem(PORTAL_SUPPLIER_SESSION_KEY);
    localStorage.removeItem(PORTAL_GUEST_UNTIL_KEY);
    setOrderCart({});
    setInquiryCart({});
    setGateActive(true);
    navigate({ to: "/login" });
  };

  const navSections: OrbitNavSection[] = [
    ...(session || supplierSession
      ? [
          {
            id: "dash",
            label: "Dashboard",
            icon: IconLayoutDashboard,
            links: [
              {
                label: "Overview",
                active: pathname === "/",
                onClick: () => setActiveSection("dash"),
              },
            ],
          },
        ]
      : []),
    ...(!supplierSession
      ? [
          {
            id: "catalog",
            label: "Catalog",
            icon: IconPackage,
            links: brands.map((brand) => {
              const slug = brandToSlug(brand);
              return {
                label: brand === "All" ? "All Products" : brand,
                active:
                  selectedBrand === brand ||
                  (selectedBrand === "All" && brands.length === 1),
                onClick: () => {
                  setSelectedBrand(brand);
                  if (session) {
                    navigate({ to: "/catalog/$brand", params: { brand: slug } });
                  }
                },
              };
            }),
          },
        ]
      : []),
    ...(canFullAccess
      ? [
          {
            id: "orders",
            label: "B2B",
            icon: IconClipboardList,
            links: [
              {
                label: "Order History",
                active: ordersPage === "history",
                onClick: () => setOrdersPage("history"),
              },
              {
                label: "Listing Price",
                active: ordersPage === "listing-price",
                onClick: () => setOrdersPage("listing-price"),
              },
              {
                label: "Documents",
                active: ordersPage === "documents",
                onClick: () => setOrdersPage("documents"),
              },
            ],
          },
        ]
      : []),
    ...(supplierSession?.supplier?.on_consignment
      ? [
          {
            id: "consignment",
            label: "Consignment",
            icon: IconArrowsLeftRight,
            links: [
              {
                label: "Goods Registry",
                active: activeSection === "consignment" && consignmentPage === "goods",
                onClick: () => setConsignmentPage("goods"),
              },
              {
                label: "Orders Registry",
                active: activeSection === "consignment" && consignmentPage === "orders",
                onClick: () => setConsignmentPage("orders"),
              },
              {
                label: "Stock Inventory",
                active: activeSection === "consignment" && consignmentPage === "stock",
                onClick: () => setConsignmentPage("stock"),
              },
              {
                label: "Scan Sales",
                active: activeSection === "consignment" && consignmentPage === "scan-sales",
                onClick: () => setConsignmentPage("scan-sales"),
              },
            ],
          },
        ]
      : []),
    ...(session || supplierSession
      ? [
          {
            id: "setting",
            label: "Setting",
            icon: IconSettings,
            links: [
              {
                label: "Account",
                active: settingPage === "profile",
                onClick: () => setSettingPage("profile"),
              },
              ...(canFullAccess
                ? [
                    {
                      label: "Address Registry",
                      active: settingPage === "outlets",
                      onClick: () => setSettingPage("outlets"),
                    },
                  ]
                : []),
            ],
          },
        ]
      : []),
  ];

  if (isBlockedUnderConstruction(ucKeys, "app:OT", null)) {
    return (
      <Box h="100dvh">
        <UnderConstructionView />
      </Box>
    );
  }

  return (
    <>
      <OrbitAppShell
        sections={navSections}
        activeSectionId={activeSection}
        onSelectSection={(id) =>
          setActiveSection(id as "dash" | "catalog" | "orders" | "consignment" | "setting")
        }
        collapsed={collapsed}
        onToggleCollapse={() => setCollapsed((c) => !c)}
        mobileNavOpened={mobileNavOpened}
        onToggleMobileNav={toggleMobileNav}
        onCloseMobileNav={closeMobileNav}
        versionLabel={appVersions.ot_version}
        colorScheme={computedColorScheme === "dark" ? "dark" : "light"}
        onToggleColorScheme={() =>
          setColorScheme(computedColorScheme === "dark" ? "light" : "dark")
        }
        onRefresh={() => {
          queryClient.invalidateQueries();
          window.dispatchEvent(new CustomEvent("db-refresh"));
        }}
        headerLeftSlot={
          session || supplierSession ? (
            <Text size="sm" fw={600} truncate maw={{ base: 140, sm: 320 }}>
              {session
                ? session.buyer.buyer_name
                : supplierSession?.supplier.supplier_name}
            </Text>
          ) : null
        }
        headerRightSlot={
          <>
            {activeSection === "catalog" && totalOrderUnits > 0 && (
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

            {activeSection === "catalog" && inquiryLines.length > 0 && (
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

            {(session || supplierSession) && (
              <Text
                size="sm"
                c="dimmed"
                fw={500}
                visibleFrom="sm"
                style={{ cursor: "pointer" }}
                onClick={() => navigate({ to: "/setting/account" })}
              >
                {supplierSession
                  ? supplierSession.supplier.contact_person ||
                    supplierSession.supplier.email
                  : session?.contact.contact_name}
              </Text>
            )}

            <Tooltip
              label={session || supplierSession ? "Sign out" : "Trade Login"}
            >
              <ActionIcon
                variant="default"
                size="lg"
                aria-label={
                  session || supplierSession ? "Sign out" : "Trade Login"
                }
                onClick={
                  session || supplierSession
                    ? handleSwitchBuyer
                    : handleOpenGate
                }
              >
                {session || supplierSession ? (
                  <IconLogout size={18} stroke={1.6} />
                ) : (
                  <IconLogin size={18} stroke={1.6} />
                )}
              </ActionIcon>
            </Tooltip>
          </>
        }
      >
          {isBlockedUnderConstruction(ucKeys, "app:OT", otPageKey) ? (
            <UnderConstructionView />
          ) : activeSection === "dash" && supplierSession ? (
            supplierSession.portal_access_level !== "approved" ? (
              <PageShell
                scrollable
                mobileBottomPadding={120}
                title="Trader Dashboard"
                subtitle={`${supplierSession.supplier.supplier_name} (${supplierSession.supplier.company_code})`}
              >
                <Card withBorder radius="md" p="xl" maw={560}>
                  <Stack gap="sm">
                    <Text size="md" fw={700}>
                      Pending Trade Account Activation
                    </Text>
                    <Text size="sm" c="dimmed">
                      Your Supplier Trade account request has been submitted and is pending
                      administrator approval.
                    </Text>
                    <Text size="sm">
                      Please contact{" "}
                      <Anchor href={`mailto:${b2bContactEmail}`} fw={600} c="hsg">
                        {b2bContactEmail}
                      </Anchor>{" "}
                      to activate your Trade account.
                    </Text>
                  </Stack>
                </Card>
              </PageShell>
            ) : (
              <PageShell
                scrollable
                mobileBottomPadding={120}
                title="Trader Dashboard"
                subtitle={`${supplierSession.supplier.supplier_name} (${supplierSession.supplier.company_code})`}
              >
                <SimpleGrid cols={{ base: 1, sm: 2, md: 3 }} spacing="md" maw={900}>
                  <Card withBorder radius="md" p="md">
                    <Text size="xs" c="dimmed" fw={600}>
                      Account Type
                    </Text>
                    <Text size="md" fw={700} mt={4}>
                      Supplier
                    </Text>
                  </Card>
                  <Card withBorder radius="md" p="md">
                    <Text size="xs" c="dimmed" fw={600}>
                      Company Code
                    </Text>
                    <Text size="md" fw={700} mt={4}>
                      {supplierSession.supplier.company_code}
                    </Text>
                  </Card>
                  <Card withBorder radius="md" p="md">
                    <Text size="xs" c="dimmed" fw={600}>
                      Account Status
                    </Text>
                    <Text size="md" fw={700} c="green.7" mt={4}>
                      Active
                    </Text>
                  </Card>
                </SimpleGrid>
              </PageShell>
            )
          ) : activeSection === "dash" && session ? (
            <PageShell
              scrollable
              mobileBottomPadding={120}
              title="Trader Dashboard"
              subtitle={`${session.buyer.buyer_name} (${session.buyer.company_code})`}
            >
              <Stack gap="md" maw={900}>
                <SimpleGrid cols={{ base: 1, sm: 2, md: 3 }} spacing="md">
                  <Card withBorder radius="md" p="md">
                    <Text size="xs" c="dimmed" fw={600}>
                      Account Type
                    </Text>
                    <Text size="md" fw={700} mt={4}>
                      Buyer
                    </Text>
                  </Card>
                  <Card withBorder radius="md" p="md">
                    <Text size="xs" c="dimmed" fw={600}>
                      Portal Access
                    </Text>
                    <Text size="md" fw={700} mt={4}>
                      {canFullAccess ? "Full Access" : "Basic Mode"}
                    </Text>
                  </Card>
                  <Card withBorder radius="md" p="md">
                    <Text size="xs" c="dimmed" fw={600}>
                      Contact
                    </Text>
                    <Text size="md" fw={700} mt={4} truncate>
                      {session.contact.contact_name || session.contact.email}
                    </Text>
                  </Card>
                </SimpleGrid>
                <Group gap="sm">
                  <Button onClick={() => setActiveSection("catalog")}>
                    Browse Catalog
                  </Button>
                  {canFullAccess && (
                    <Button variant="default" onClick={() => setActiveSection("orders")}>
                      View Orders
                    </Button>
                  )}
                  <Button variant="default" onClick={() => setActiveSection("setting")}>
                    Account Settings
                  </Button>
                </Group>
              </Stack>
            </PageShell>
          ) : activeSection === "setting" && supplierSession ? (
            <PageShell
              scrollable
              mobileBottomPadding={120}
              title="Profile"
              subtitle="View and update your supplier contact details and portal security."
            >
              <Box maw={640}>
                <Stack gap="sm">
                  <ProfileFieldRow
                    label="Company"
                    value={supplierSession.supplier.supplier_name || "-"}
                  />
                  <Divider />

                  <ProfileFieldRow
                    label="Company Code"
                    value={supplierSession.supplier.company_code || "-"}
                  />
                  <Divider />

                  <ProfileFieldRow
                    label="Display Name"
                    value={supplierSession.supplier.contact_person || "-"}
                    action={
                      <Button
                        size="compact-xs"
                        variant="default"
                        onClick={() => {
                          setAccountName(supplierSession.supplier.contact_person || "");
                          setEditingAccountField("name");
                        }}
                      >
                        Edit
                      </Button>
                    }
                  />
                  <Divider />

                  <ProfileFieldRow
                    label="Email"
                    value={supplierSession.supplier.email || "-"}
                  />
                  <Divider />

                  <ProfileFieldRow
                    label="Phone Number"
                    value={supplierSession.supplier.phone || "-"}
                    action={
                      <Button
                        size="compact-xs"
                        variant="default"
                        onClick={() => {
                          setAccountPhone(supplierSession.supplier.phone || "");
                          setEditingAccountField("phone");
                        }}
                      >
                        Edit
                      </Button>
                    }
                  />
                  <Divider />

                  <ProfileFieldRow
                    label="Role"
                    value={supplierSession.supplier.role || "-"}
                    action={
                      <Button
                        size="compact-xs"
                        variant="default"
                        onClick={() => {
                          setAccountRole(supplierSession.supplier.role || "");
                          setEditingAccountField("role");
                        }}
                      >
                        Edit
                      </Button>
                    }
                  />
                  <Divider />

                  <ProfileFieldRow
                    label="Password"
                    value={
                      <Box>
                        <Text size="sm" fw={500}>
                          Password Set
                        </Text>
                        <Text size="xs" c="dimmed">
                          Last changed:{" "}
                          {(() => {
                            const raw =
                              supplierSession.supplier.portal_requested_at ||
                              supplierSession.supplier.portal_approved_at;
                            if (!raw) return "-";
                            const s = String(raw).trim();
                            const num = Number(s);
                            const d =
                              /^\d{10,13}$/.test(s) && Number.isFinite(num)
                                ? new Date(s.length === 10 ? num * 1000 : num)
                                : new Date(s);
                            if (Number.isNaN(d.getTime())) return s;
                            return `${String(d.getDate()).padStart(2, "0")}/${String(
                              d.getMonth() + 1
                            ).padStart(2, "0")}/${d.getFullYear()}`;
                          })()}
                        </Text>
                      </Box>
                    }
                    action={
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
                    }
                  />
                  <Divider />

                  <ProfileFieldRow
                    label="Status"
                    value={
                      <Text
                        size="sm"
                        fw={600}
                        c={
                          supplierSession.portal_access_level === "approved"
                            ? "green.7"
                            : "orange.7"
                        }
                      >
                        {supplierSession.portal_access_level === "approved"
                          ? "Active"
                          : "Pending Activation"}
                      </Text>
                    }
                  />
                </Stack>
              </Box>
            </PageShell>
          ) : activeSection === "consignment" && supplierSession?.supplier?.on_consignment ? (
            <ConsignmentPage
              supplier={supplierSession.supplier}
              tab={consignmentPage}
            />
          ) : activeSection === "orders" && session && canFullAccess ? (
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
                <PageShell
                  scrollable
                  mobileBottomPadding={120}
                  title="Profile"
                  subtitle="View and update your contact details and portal security."
                >
                  <Box maw={640}>
                    <Stack gap="sm">
                      <ProfileFieldRow
                        label="Company"
                        value={session.buyer.buyer_name || "-"}
                      />
                      <Divider />

                      <ProfileFieldRow
                        label="Display Name"
                        value={session.contact.contact_name || "-"}
                        action={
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
                        }
                      />
                      <Divider />

                      <ProfileFieldRow
                        label="Email"
                        value={session.contact.email || "-"}
                      />
                      <Divider />

                      <ProfileFieldRow
                        label="Phone Number"
                        value={session.contact.phone || "-"}
                        action={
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
                        }
                      />
                      <Divider />

                      <ProfileFieldRow
                        label="Role"
                        value={session.contact.role || "-"}
                        action={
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
                        }
                      />
                      <Divider />

                      {session.portal_access_level === "approved" ? (
                        <ProfileFieldRow
                          label="Password"
                          value={
                            <Box>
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
                          }
                          action={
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
                          }
                        />
                      ) : (
                        <>
                          <ProfileFieldRow
                            label="Portal Access"
                            value={
                              <Text size="sm" fw={600}>
                                {session.portal_status === "pending"
                                  ? "Pending Admin Approval"
                                  : session.portal_status === "revoked"
                                  ? "Revoked (Basic Mode)"
                                  : "Basic Mode (Catalog & Order Submission)"}
                              </Text>
                            }
                          />

                          <Divider />
                          <Stack gap="xs" pt={4}>
                            <Text size="sm" fw={600}>
                              Request Full Portal Access
                            </Text>
                            <Text size="xs" c="dimmed">
                              Set a password to request full access to Order
                              History, Listing Price, and Address Registry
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
            )
          ) : (
            <PageShell
              scrollable
              mobileBottomPadding={120}
              title={selectedBrand === "All" ? "Product Catalog" : selectedBrand}
              subtitle={
                session
                  ? "Browse catalog & place orders"
                  : "Browse B2B product catalog"
              }
              headerRight={
                <>
                  <TextInput
                    visibleFrom="sm"
                    placeholder="Search SKU, product, barcode..."
                    leftSection={<IconSearch size={14} />}
                    value={search}
                    onChange={(e) => setSearch(e.currentTarget.value)}
                    w={260}
                    size="xs"
                  />
                  <ActionIcon
                    hiddenFrom="sm"
                    variant={mobileSearchOpen ? "filled" : "default"}
                    color={mobileSearchOpen ? "hsg" : undefined}
                    size="md"
                    aria-label="Search products"
                    onClick={() => setMobileSearchOpen((o) => !o)}
                  >
                    <IconSearch size={16} />
                  </ActionIcon>
                </>
              }
              headerBottom={
                <Collapse expanded={mobileSearchOpen} hiddenFrom="sm">
                  <Box px="md" pb="sm">
                    <TextInput
                      placeholder="Search SKU, product, barcode..."
                      leftSection={<IconSearch size={14} />}
                      rightSection={
                        search ? (
                          <ActionIcon
                            variant="subtle"
                            size="xs"
                            aria-label="Clear search"
                            onClick={() => setSearch("")}
                          >
                            <IconX size={12} />
                          </ActionIcon>
                        ) : null
                      }
                      value={search}
                      onChange={(e) => setSearch(e.currentTarget.value)}
                      size="sm"
                    />
                  </Box>
                </Collapse>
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
                <SimpleGrid cols={{ base: 2, sm: 4, md: 5, lg: 6, xl: 7 }} spacing={{ base: "xs", sm: "sm" }}>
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
                    padding={8}
                    radius="sm"
                    style={{ display: "flex", flexDirection: "column" }}
                  >
                    <Card.Section pos="relative">
                      <Badge
                        size="xs"
                        variant="filled"
                        color="hsg"
                        radius="sm"
                        style={{ position: "absolute", top: 6, left: 6, zIndex: 1 }}
                      >
                        {p.brand || "HSG Global"}
                      </Badge>
                      <AspectRatio ratio={1} bg="gray.1">
                        {p.image_url ? (
                          <Image src={p.image_url} alt={p.product_name} fit="cover" />
                        ) : (
                          <Center>
                            <IconPackage size={24} color="#94A3B8" />
                          </Center>
                        )}
                      </AspectRatio>
                    </Card.Section>

                    <Stack gap={2} mt={6} flex={1}>
                      <Text fz={10} c="dimmed" fw={500} truncate>
                        {p.sku}
                      </Text>
                      <Text size="xs" fw={500} lineClamp={2} lh={1.3}>
                        {p.product_name}
                      </Text>

                      <Box mt="auto" pt={6} style={{ borderTop: "1px solid var(--mantine-color-gray-1)" }}>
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
                                gap={4}
                                wrap="nowrap"
                              >
                                <Stack gap={0} miw={0}>
                                  {showPrice ? (
                                    <Text size="xs" fw={600} c="hsg.7" truncate>
                                      ${priceEntry!.price!.toFixed(2)}/{uom}
                                    </Text>
                                  ) : (
                                    <Text fz={11} fw={500} c="orange.7" truncate>
                                      Price on Inquiry
                                    </Text>
                                  )}
                                  <Text fz={10} c="dimmed" fw={400}>
                                    {packLabel}
                                  </Text>
                                </Stack>

                                {showPrice ? (
                                  inOrderQty > 0 ? (
                                    <Group gap={4} wrap="nowrap" style={{ flexShrink: 0 }}>
                                      <ActionIcon
                                        variant="default"
                                        size="xs"
                                        onClick={() => handleAdjustOrderQty(p.sku, -1)}
                                      >
                                        <IconMinus size={11} />
                                      </ActionIcon>
                                      <Text size="xs" fw={600} w={16} ta="center">
                                        {inOrderQty}
                                      </Text>
                                      <ActionIcon
                                        variant="default"
                                        size="xs"
                                        onClick={() => handleAdjustOrderQty(p.sku, 1)}
                                      >
                                        <IconPlus size={11} />
                                      </ActionIcon>
                                    </Group>
                                  ) : (
                                    <Button
                                      size="compact-xs"
                                      variant="light"
                                      color="hsg"
                                      leftSection={<IconPlus size={11} />}
                                      onClick={() => handleAddToOrder(p)}
                                      style={{ flexShrink: 0 }}
                                    >
                                      Add
                                    </Button>
                                  )
                                ) : inInquiry ? (
                                  <Button
                                    size="compact-xs"
                                    variant="light"
                                    color="orange"
                                    leftSection={<IconCheck size={11} />}
                                    onClick={() => handleToggleInquiry(p)}
                                    style={{ flexShrink: 0 }}
                                  >
                                    Added
                                  </Button>
                                ) : (
                                  <Button
                                    size="compact-xs"
                                    variant="light"
                                    color="orange"
                                    leftSection={<IconPlus size={11} />}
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
                    if (supplierSession) {
                      const res = await changePortalPassword({
                        account_type: "supplier",
                        contact_id: supplierSession.supplier.contact_id || "",
                        supplier_id: supplierSession.supplier.id,
                        email: supplierSession.supplier.email,
                        current_password: currentPasswordInput,
                        new_password: newPasswordInput,
                      });
                      const updated: VerifiedSupplierSession = {
                        ...supplierSession,
                        supplier: {
                          ...supplierSession.supplier,
                          portal_requested_at: res.password_changed_at,
                        },
                      };
                      setSupplierSession(updated);
                      localStorage.setItem(
                        PORTAL_SUPPLIER_SESSION_KEY,
                        JSON.stringify(updated)
                      );
                    } else if (session) {
                      const res = await changePortalPassword({
                        account_type: "buyer",
                        contact_id: session.contact.id,
                        buyer_id: session.buyer.id,
                        current_password: currentPasswordInput,
                        new_password: newPasswordInput,
                      });
                      const updated: VerifiedBuyerSession = {
                        ...session,
                        contact: {
                          ...session.contact,
                          portal_requested_at: String(res.password_changed_at),
                        },
                      };
                      setSession(updated);
                      localStorage.setItem(
                        PORTAL_SESSION_KEY,
                        JSON.stringify(updated)
                      );
                    }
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
                    onChange={(e) => setNewPasswordInput(e.currentTarget.value)}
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
                    <Button type="submit" size="xs" loading={changingPassword}>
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
      </OrbitAppShell>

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
                            onClick={() => {
                              const payload = submittedResult.pdfPayload!;
                              setPoPreview({
                                title: `Purchase Order — ${payload.docNumber}`,
                                url: null,
                                loading: true,
                              });
                              void buildPortalOrderPdfBlobUrl(payload)
                                .then((url) =>
                                  setPoPreview({
                                    title: `Purchase Order — ${payload.docNumber}`,
                                    url,
                                    loading: false,
                                  })
                                )
                                .catch(() => setPoPreview(null));
                            }}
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
      <PdfModule
        opened={Boolean(poPreview)}
        onClose={() => {
          if (poPreview?.url) URL.revokeObjectURL(poPreview.url);
          setPoPreview(null);
        }}
        title={poPreview?.title || "Purchase Order"}
        pdfUrl={poPreview?.url}
        loading={poPreview?.loading}
      />
    </>
  );
}
