import { ORBIT_APPS_REGISTRY } from "./orbitApps";

export interface UnderConstructionPage {
  key: string;
  label: string;
}

export interface UnderConstructionSection {
  sectionKey: string;
  label: string;
  /** When true, toggling the section also stores/checks sectionKey itself (e.g. OA sub-app). */
  enforceSectionKey?: boolean;
  pages: UnderConstructionPage[];
}

export interface UnderConstructionAppGroup {
  appKey: string;
  appName: string;
  sections: UnderConstructionSection[];
}

export interface DynamicNavSectionInput {
  id: string;
  label: string;
  links: Array<{ label: string; to: string }>;
}

/**
 * Dynamically builds the 3-tier App -> Section/Sub-App -> Page tree.
 * - OrbitPanel (OP) sections & pages are derived directly from OP's NAV_SECTIONS (excluding /setting*).
 * - OrbitApp (OA) sub-apps & internal pages are derived directly from ORBIT_APPS_REGISTRY.
 * - Any newly added page, sub-app, or app starts OFF (Under Construction) until Admin enables it.
 */
export function buildUnderConstructionGroups(
  opNavSections: DynamicNavSectionInput[]
): UnderConstructionAppGroup[] {
  const opSections: UnderConstructionSection[] = opNavSections
    .filter((s) => s.id !== "settings")
    .map((s) => ({
      sectionKey: `op:group:${s.id}`,
      label: s.label,
      pages: s.links
        .filter((l) => !l.to.startsWith("/setting"))
        .map((l) => ({
          key: `op:${l.to}`,
          label: l.label,
        })),
    }))
    .filter((s) => s.pages.length > 0);

  const oaSections: UnderConstructionSection[] = ORBIT_APPS_REGISTRY.map((app) => ({
    sectionKey: `oa:${app.moduleCode}`,
    label: app.label,
    enforceSectionKey: true,
    pages: (app.pages || []).map((p) => ({
      key: `oa:${app.moduleCode}:${p.key}`,
      label: p.label,
    })),
  }));

  return [
    {
      appKey: "app:OP",
      appName: "OrbitPanel (OP)",
      sections: opSections,
    },
    {
      appKey: "app:OA",
      appName: "OrbitApp (OA)",
      sections: oaSections,
    },
    {
      appKey: "app:OT",
      appName: "OrbitTrade (OT)",
      sections: [
        {
          sectionKey: "ot:group:catalog",
          label: "Catalog",
          pages: [{ key: "ot:/", label: "Catalog / Home" }],
        },
        {
          sectionKey: "ot:group:trade",
          label: "Trade",
          pages: [
            { key: "ot:/b2b/orders", label: "Orders" },
            { key: "ot:/b2b/listing-prices", label: "Listing Prices" },
            { key: "ot:/b2b/documents", label: "Documents" },
          ],
        },
        {
          sectionKey: "ot:group:consignment",
          label: "Consignment",
          pages: [
            { key: "ot:/consignment/goods", label: "Goods" },
            { key: "ot:/consignment/orders", label: "Orders" },
            { key: "ot:/consignment/stock", label: "Stock" },
            { key: "ot:/consignment/scan-sales", label: "Scan Sales" },
          ],
        },
      ],
    },
    {
      appKey: "app:OR",
      appName: "OrbitRetail (OR)",
      sections: [
        {
          sectionKey: "or:group:storefront",
          label: "Storefront",
          pages: [
            { key: "or:/", label: "Home" },
            { key: "or:/shop", label: "Shop" },
            { key: "or:/cart", label: "Cart" },
            { key: "or:/history", label: "Order History" },
          ],
        },
        {
          sectionKey: "or:group:info",
          label: "Pages",
          pages: [
            { key: "or:/about", label: "About" },
            { key: "or:/export", label: "Export" },
            { key: "or:/contact", label: "Contact" },
          ],
        },
      ],
    },
    {
      appKey: "app:OTT",
      appName: "OrbitTiktokTerminal (OTT)",
      sections: [],
    },
  ];
}

export function resolveOpPageKey(pathname: string): string | null {
  if (!pathname || pathname.startsWith("/setting")) return null;
  if (pathname === "/") return "op:/";
  if (pathname.startsWith("/trade/registry")) return "op:/trade/registry/buyers";
  if (pathname.startsWith("/document/file-directory")) return "op:/document/file-directory";
  return `op:${pathname}`;
}

export function resolveOtPageKey(pathname: string): string | null {
  if (!pathname || pathname.startsWith("/setting")) return null;
  if (pathname === "/" || pathname.startsWith("/catalog")) return "ot:/";
  if (pathname.startsWith("/b2b/orders")) return "ot:/b2b/orders";
  if (pathname.startsWith("/b2b/listing-prices")) return "ot:/b2b/listing-prices";
  if (pathname.startsWith("/b2b/documents")) return "ot:/b2b/documents";
  if (pathname.startsWith("/consignment/goods")) return "ot:/consignment/goods";
  if (
    pathname.startsWith("/consignment/orders") ||
    pathname.startsWith("/consignment/delivery") ||
    pathname.startsWith("/consignment/return")
  ) {
    return "ot:/consignment/orders";
  }
  if (pathname.startsWith("/consignment/stock")) return "ot:/consignment/stock";
  if (pathname.startsWith("/consignment/scan-sales")) return "ot:/consignment/scan-sales";
  return `ot:${pathname}`;
}

export function resolveOrPageKey(pathname: string): string | null {
  if (!pathname || pathname === "/") return "or:/";
  if (pathname.startsWith("/shop") || pathname.startsWith("/product")) return "or:/shop";
  if (pathname.startsWith("/cart")) return "or:/cart";
  if (pathname.startsWith("/history")) return "or:/history";
  if (pathname.startsWith("/about")) return "or:/about";
  if (pathname.startsWith("/export")) return "or:/export";
  if (pathname.startsWith("/contact")) return "or:/contact";
  return `or:${pathname}`;
}

/**
 * Opt-in Live model (default = Under Construction).
 * - While liveKeys is undefined/null (not yet fetched), returns false to avoid flashing.
 * - Once fetched, an app/section/page is Under Construction unless its key is explicitly in liveKeys.
 */
export function isMarkedUnderConstruction(
  liveKeys: string[] | undefined | null,
  appKey: string,
  pageKey?: string | null,
  sectionKey?: string | null
): boolean {
  if (!Array.isArray(liveKeys)) return false;
  if (!liveKeys.includes(appKey)) return true;
  if (sectionKey && !liveKeys.includes(sectionKey)) return true;
  if (pageKey && !liveKeys.includes(pageKey)) return true;
  return false;
}

export function isAdminRole(role?: string | string[] | null): boolean {
  if (Array.isArray(role)) {
    return role.some((item) => isAdminRole(item));
  }
  const r = String(role || "").trim().toLowerCase();
  return r === "administrator" || r === "director" || r === "admin";
}

export function isBlockedUnderConstruction(
  liveKeys: string[] | undefined | null,
  appKey: string,
  pageKey?: string | null,
  role?: string | string[] | null,
  sectionKey?: string | null
): boolean {
  if (isAdminRole(role)) {
    return false;
  }
  return isMarkedUnderConstruction(liveKeys, appKey, pageKey, sectionKey);
}

const DEFAULT_ORBIT_WORKER_BASE = "https://orbit.hsgglobalpteltd.workers.dev";

export async function fetchLiveStatusKeys(apiBase?: string): Promise<string[] | undefined> {
  const base =
    typeof apiBase === "string"
      ? apiBase
      : typeof window !== "undefined" &&
          (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1")
        ? ""
        : DEFAULT_ORBIT_WORKER_BASE;
  try {
    const res = await fetch(`${base}/api/under-construction`);
    if (!res.ok) return undefined;
    const data = (await res.json()) as { live_keys?: unknown };
    return Array.isArray(data?.live_keys)
      ? data.live_keys.map((k) => String(k || "").trim()).filter(Boolean)
      : [];
  } catch {
    return undefined;
  }
}
