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
    links: [{ label: "Overview", to: "/" }],
  },
  {
    id: "orders",
    label: "Orders",
    icon: IconShoppingCart,
    links: [
      { label: "Manage Fulfillment", to: "/orders/manage" },
      { label: "B2B Orders", to: "/orders/b2b" },
      { label: "Non-Sales Orders", to: "/orders/non-sales" },
      { label: "B2C Orders", to: "/orders/b2c" },
      { label: "Tiktok Orders", to: "/orders/tiktok" },
      { label: "Consignment Orders", to: "/orders/consignment" },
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
    ],
  },
  {
    id: "documents",
    label: "Documents",
    icon: IconFiles,
    links: [
      { label: "Documents", to: "/documents" },
      { label: "Letterhead", to: "/documents/letterhead" },
    ],
  },
  {
    id: "settings",
    label: "Settings",
    icon: IconSettings,
    links: [
      { label: "My Account", to: "/account" },
      { label: "Users & Permissions", to: "/settings/users" },
      { label: "TikTok", to: "/settings/tiktok" },
      { label: "General", to: "/settings" },
    ],
  },
];
