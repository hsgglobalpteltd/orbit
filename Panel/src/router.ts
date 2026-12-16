import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  redirect,
} from "@tanstack/react-router";
import { isAuthenticated } from "@/lib/session";
import { AuthShellLayout, BlankHomePage } from "@/routes/_auth";
import { LoginPage } from "@/routes/LoginPage";
import { MyAccountPage } from "@/routes/AccountPage";
import { UsersPermissionsPage } from "@/routes/settings/UsersSettingsPage";
import { GeneralSettingsPage } from "@/routes/settings/GeneralSettingsPage";
import { TiktokSettingsPage } from "@/routes/settings/TiktokSettingsPage";
import { B2BOrdersPage } from "@/routes/orders/B2BOrdersPage";
import { ManageFulfillmentPage } from "@/routes/orders/FulfillmentOrdersPage";
import { NonSalesOrdersPage } from "@/routes/orders/NonSalesOrdersPage";
import { TiktokOrdersPage } from "@/routes/orders/TiktokOrdersPage";
import { ConsignmentGoodsPage } from "@/routes/consignment/ConsignmentGoodsPage";
import { ConsignmentOrdersPage } from "@/routes/consignment/ConsignmentOrdersPage";
import {
  OperationsDriverPage,
  OperationsMerchandiserPage,
  OperationsPickerPage,
  OperationsPromoterPage,
} from "@/routes/dashboard/OverviewPage";
import { RegistryBuyersPage, RegistrySuppliersPage } from "@/routes/trade/CompanyRegistryPage";
import { BuyerListingPage } from "@/routes/trade/BuyerListingPage";
import { CatalogProductsPage } from "@/routes/goods/CatalogProductsPage";
import { TiktokProductsPage } from "@/routes/goods/TiktokProductsPage";
import { SupplierListingPage } from "@/routes/trade/SupplierListingPage";
import {
  BuyerDocumentsPage,
  CompanyDocumentsPage,
  DocumentsPage,
  PersonalDocumentsPage,
  SupplierDocumentsPage,
} from "@/routes/documents/DocumentsPage";
import { LetterheadPage } from "@/routes/documents/LetterheadPage";
import { WarehouseInventoryPage } from "@/routes/warehouse/InventoryPage";
import { WarehouseManageStockPage } from "@/routes/warehouse/ManageStockPage";
import { WarehouseStockCardPage } from "@/routes/warehouse/StockCardPage";
import { WarehouseDisposeRecordPage } from "@/routes/warehouse/DisposeRecordPage";
import { WarehouseTiktokOutputPage } from "@/routes/warehouse/TiktokOutputPage";

const rootRoute = createRootRoute({
  component: Outlet,
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/login",
  beforeLoad: () => {
    if (isAuthenticated()) {
      throw redirect({ to: "/" });
    }
  },
  component: LoginPage,
});

const authLayoutRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "_auth",
  beforeLoad: () => {
    if (!isAuthenticated()) {
      throw redirect({ to: "/login" });
    }
  },
  component: AuthShellLayout,
});

const indexRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/",
  component: BlankHomePage,
});

const manageOrdersRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/orders/manage",
  component: ManageFulfillmentPage,
});

const b2bOrdersRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/orders/b2b",
  component: B2BOrdersPage,
});

const nonSalesOrdersRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/orders/non-sales",
  component: NonSalesOrdersPage,
});

const b2cOrdersRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/orders/b2c",
  component: BlankHomePage,
});

const tiktokOrdersRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/orders/tiktok",
  component: TiktokOrdersPage,
});

const tiktokProductsRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/goods/tiktok-products",
  component: TiktokProductsPage,
});

const operationsPickerRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/operations/picker",
  component: OperationsPickerPage,
});

const consignmentOrdersRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/orders/consignment",
  component: ConsignmentOrdersPage,
});

const consignmentProductsRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/goods/consignment-products",
  component: ConsignmentGoodsPage,
});

const consignmentGoodsRedirectRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/consignment/goods",
  beforeLoad: () => {
    throw redirect({ to: "/goods/consignment-products" });
  },
});

const consignmentStockRedirectRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/consignment/stock",
  beforeLoad: () => {
    throw redirect({ to: "/goods/consignment-products" });
  },
});

const consignmentOrdersLegacyRedirectRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/consignment/orders",
  beforeLoad: () => {
    throw redirect({ to: "/orders/consignment" });
  },
});

const consignmentScanSalesRedirectRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/consignment/scan-sales",
  beforeLoad: () => {
    throw redirect({ to: "/orders/consignment" });
  },
});

const operationsDriverRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/operations/driver",
  component: OperationsDriverPage,
});

const operationsMerchandiserRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/operations/merchandiser",
  component: OperationsMerchandiserPage,
});

const operationsPromoterRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/operations/promoter",
  component: OperationsPromoterPage,
});

const settingsRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/settings",
  component: GeneralSettingsPage,
});

const accountRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/account",
  component: MyAccountPage,
});

const usersPermissionsRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/settings/users",
  component: UsersPermissionsPage,
});

const tiktokSettingsRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/settings/tiktok",
  component: TiktokSettingsPage,
});

const buyerRegistryRedirectRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/trade/buyers",
  beforeLoad: () => {
    throw redirect({ to: "/trade/registry/buyers" });
  },
});

const registryIndexRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/trade/registry",
  beforeLoad: () => {
    throw redirect({ to: "/trade/registry/buyers" });
  },
});

const registryBuyersRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/trade/registry/buyers",
  component: RegistryBuyersPage,
});

const registrySuppliersRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/trade/registry/suppliers",
  component: RegistrySuppliersPage,
});

const buyerListingRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/trade/listing",
  component: BuyerListingPage,
});

const catalogProductsRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/trade/catalog-products",
  component: CatalogProductsPage,
});

const supplierListingRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/trade/supplier-listing",
  component: SupplierListingPage,
});

const documentsRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/documents",
  component: DocumentsPage,
});

const letterheadRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/documents/letterhead",
  component: LetterheadPage,
});

const companyDocumentsRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/documents/company",
  component: CompanyDocumentsPage,
});

const personalDocumentsRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/documents/personal",
  component: PersonalDocumentsPage,
});

const buyerDocumentsRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/documents/buyer",
  component: BuyerDocumentsPage,
});

const supplierDocumentsRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/documents/supplier",
  component: SupplierDocumentsPage,
});

const warehouseInventoryRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/warehouse/inventory",
  component: WarehouseInventoryPage,
});

const warehouseManageStockRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/warehouse/manage-stock",
  component: WarehouseManageStockPage,
});

const warehouseStockCardRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/warehouse/stock-card",
  component: WarehouseStockCardPage,
});

const warehouseDisposeRecordRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/warehouse/dispose-record",
  component: WarehouseDisposeRecordPage,
});

const warehouseTiktokOutputRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/warehouse/tiktok-output",
  component: WarehouseTiktokOutputPage,
});

const notFoundRedirectRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/$",
  beforeLoad: () => {
    throw redirect({ to: "/" });
  },
});

const routeTree = rootRoute.addChildren([
  loginRoute,
  authLayoutRoute.addChildren([
    indexRoute,
    manageOrdersRoute,
    b2bOrdersRoute,
    nonSalesOrdersRoute,
    b2cOrdersRoute,
    tiktokOrdersRoute,
    consignmentOrdersRoute,
    consignmentProductsRoute,
    consignmentGoodsRedirectRoute,
    consignmentStockRedirectRoute,
    consignmentOrdersLegacyRedirectRoute,
    consignmentScanSalesRedirectRoute,
  tiktokProductsRoute,
    operationsPickerRoute,
    operationsDriverRoute,
    operationsMerchandiserRoute,
    operationsPromoterRoute,
    buyerRegistryRedirectRoute,
    registryIndexRoute,
    registryBuyersRoute,
    registrySuppliersRoute,
    catalogProductsRoute,
    supplierListingRoute,
    buyerListingRoute,
    documentsRoute,
    letterheadRoute,
    companyDocumentsRoute,
    personalDocumentsRoute,
    buyerDocumentsRoute,
    supplierDocumentsRoute,
    warehouseInventoryRoute,
    warehouseManageStockRoute,
    warehouseStockCardRoute,
    warehouseDisposeRecordRoute,
    warehouseTiktokOutputRoute,
    accountRoute,
    usersPermissionsRoute,
    tiktokSettingsRoute,
    settingsRoute,
    notFoundRedirectRoute,
  ]),
]);

export const router = createRouter({
  routeTree,
  defaultPreload: "intent",
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
