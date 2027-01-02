import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  redirect,
} from "@tanstack/react-router";
import { isAuthenticated } from "@/lib/session";
import { AuthShellLayout } from "@/routes/_auth";
import { PendingTaskPage } from "@/routes/dashboard/PendingTaskPage";
import { LoginPage } from "@/routes/LoginPage";
import { MyAccountPage } from "@/routes/AccountPage";
import { UsersPermissionsPage } from "@/routes/settings/UsersSettingsPage";
import { SystemSettingsPage } from "@/routes/settings/SystemSettingsPage";
import { TradeOrdersPage } from "@/routes/orders/TradeOrdersPage";
import { RetailOrdersPage } from "@/routes/orders/RetailOrdersPage";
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
import { TradeCampaignPage } from "@/routes/trade/TradeCampaignPage";
import { CatalogProductsPage } from "@/routes/goods/CatalogProductsPage";
import { RetailProductsPage } from "@/routes/goods/RetailProductsPage";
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
import { SignStampPage } from "@/routes/documents/SignStampPage";
import { TaxInvoicesPage } from "@/routes/documents/TaxInvoicesPage";
import { CreditNotesPage } from "@/routes/documents/CreditNotesPage";
import { DebitNotesPage } from "@/routes/documents/DebitNotesPage";
import { WarehouseInventoryPage } from "@/routes/warehouse/InventoryPage";
import { WarehouseManageStockPage } from "@/routes/warehouse/ManageStockPage";
import { WarehouseStockTakePage } from "@/routes/warehouse/StockTakePage";
import { WarehouseFifoPage } from "@/routes/warehouse/FifoPage";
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
  component: PendingTaskPage,
});

const manageOrdersRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/orders/manage",
  component: ManageFulfillmentPage,
});

const tradeOrdersRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/orders/trade",
  component: TradeOrdersPage,
});

const nonSalesOrdersRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/orders/non-sales",
  component: NonSalesOrdersPage,
});

const retailOrdersRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/orders/retail",
  component: RetailOrdersPage,
});

const tiktokOrdersRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/orders/tiktok",
  component: TiktokOrdersPage,
});

const retailProductsRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/goods/retail-products",
  component: RetailProductsPage,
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

const settingSystemRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/setting/system",
  component: SystemSettingsPage,
});

const settingAccountRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/setting/account",
  component: MyAccountPage,
});

const settingUsersRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/setting/users",
  component: UsersPermissionsPage,
});

const settingsRedirectRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/settings",
  beforeLoad: () => {
    throw redirect({ to: "/setting/system" });
  },
});

const accountRedirectRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/account",
  beforeLoad: () => {
    throw redirect({ to: "/setting/account" });
  },
});

const usersRedirectRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/settings/users",
  beforeLoad: () => {
    throw redirect({ to: "/setting/users" });
  },
});

const tiktokSettingsRedirectRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/settings/tiktok",
  beforeLoad: () => {
    throw redirect({ to: "/setting/system" });
  },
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

const tradeCampaignsRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/trade/campaigns",
  component: TradeCampaignPage,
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
  path: "/document/file-directory",
  component: DocumentsPage,
});

const letterheadRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/document/generate-letter",
  component: LetterheadPage,
});

const signStampRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/document/sign-stamp",
  component: SignStampPage,
});

const taxInvoicesRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/documents/tax-invoice",
  component: TaxInvoicesPage,
});

const creditNotesRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/documents/credit-note",
  component: CreditNotesPage,
});

const debitNotesRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/documents/debit-note",
  component: DebitNotesPage,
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

const warehouseStockTakeRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/warehouse/stock-take",
  component: WarehouseStockTakePage,
});

const warehouseFifoRoute = createRoute({
  getParentRoute: () => authLayoutRoute,
  path: "/warehouse/fifo",
  component: WarehouseFifoPage,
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
    tradeOrdersRoute,
    nonSalesOrdersRoute,
    retailOrdersRoute,
    tiktokOrdersRoute,
    consignmentOrdersRoute,
    consignmentProductsRoute,
    retailProductsRoute,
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
    tradeCampaignsRoute,
    documentsRoute,
    taxInvoicesRoute,
    creditNotesRoute,
    debitNotesRoute,
    letterheadRoute,
    signStampRoute,
    companyDocumentsRoute,
    personalDocumentsRoute,
    buyerDocumentsRoute,
    supplierDocumentsRoute,
    warehouseInventoryRoute,
    warehouseManageStockRoute,
    warehouseStockTakeRoute,
    warehouseFifoRoute,
    warehouseStockCardRoute,
    warehouseDisposeRecordRoute,
    warehouseTiktokOutputRoute,
    settingAccountRoute,
    settingUsersRoute,
    settingSystemRoute,
    accountRedirectRoute,
    usersRedirectRoute,
    tiktokSettingsRedirectRoute,
    settingsRedirectRoute,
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
