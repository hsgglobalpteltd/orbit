import type { ComponentType } from "react";
import {
  IconBuildingStore,
  IconBuildingWarehouse,
  IconFiles,
  IconLayoutDashboard,
  IconPackage,
  IconSettings,
  IconShoppingCart,
  IconTruckDelivery,
} from "@tabler/icons-react";

export interface NavSubLink {
  label: string;
  to: string;
}

export interface NavSection {
  id: string;
  label: string;
  icon: ComponentType<{ size?: number | string; stroke?: number | string }>;
  links: NavSubLink[];
}

export const NAV_SECTIONS: NavSection[] = [
  {
    id: "home",
    label: "Dashboard",
    icon: IconLayoutDashboard,
    links: [{ label: "Pending Task", to: "/" }],
  },
  {
    id: "orders",
    label: "Orders",
    icon: IconShoppingCart,
    links: [
      { label: "Manage Fulfillment", to: "/orders/manage" },
      { label: "Trade Orders", to: "/orders/trade" },
      { label: "Consignment Orders", to: "/orders/consignment" },
      { label: "Retail Orders", to: "/orders/retail" },
      { label: "Tiktok Orders", to: "/orders/tiktok" },
      { label: "Non-Sales Orders", to: "/orders/non-sales" },
    ],
  },
  {
    id: "operations",
    label: "Operations",
    icon: IconTruckDelivery,
    links: [
      { label: "Picker", to: "/operations/picker" },
      { label: "Driver", to: "/operations/driver" },
      { label: "Merchandiser", to: "/operations/merchandiser" },
      { label: "Promoter", to: "/operations/promoter" },
    ],
  },
  {
    id: "goods",
    label: "Goods",
    icon: IconPackage,
    links: [
      { label: "Catalog Products", to: "/trade/catalog-products" },
      { label: "Retail Products", to: "/goods/retail-products" },
      { label: "TikTok Products", to: "/goods/tiktok-products" },
      { label: "Consignment Products", to: "/goods/consignment-products" },
    ],
  },
  {
    id: "warehouse",
    label: "Warehouse",
    icon: IconBuildingWarehouse,
    links: [
      { label: "Inventory", to: "/warehouse/inventory" },
      { label: "Manage Stock", to: "/warehouse/manage-stock" },
      { label: "Stock Take", to: "/warehouse/stock-take" },
      { label: "FIFO", to: "/warehouse/fifo" },
      { label: "Stock Card", to: "/warehouse/stock-card" },
      { label: "Dispose Record", to: "/warehouse/dispose-record" },
    ],
  },
  {
    id: "trade",
    label: "Trade",
    icon: IconBuildingStore,
    links: [
      { label: "Company Registry", to: "/trade/registry/buyers" },
      { label: "Supplier Listing", to: "/trade/supplier-listing" },
      { label: "Buyer Listing", to: "/trade/listing" },
      { label: "Trade Campaign", to: "/trade/campaigns" },
    ],
  },
  {
    id: "documents",
    label: "Documents",
    icon: IconFiles,
    links: [
      { label: "Tax Invoice", to: "/documents/tax-invoice" },
      { label: "Credit Note", to: "/documents/credit-note" },
      { label: "Debit Note", to: "/documents/debit-note" },
      { label: "Files Directory", to: "/document/file-directory" },
      { label: "Generate Letter", to: "/document/generate-letter" },
      { label: "Sign & Stamp", to: "/document/sign-stamp" },
    ],
  },
  {
    id: "settings",
    label: "Settings",
    icon: IconSettings,
    links: [
      { label: "My Account", to: "/setting/account" },
      { label: "Users & Permissions", to: "/setting/users" },
      { label: "System", to: "/setting/system" },
    ],
  },
];
