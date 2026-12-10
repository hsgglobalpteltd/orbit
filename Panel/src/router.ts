import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  redirect,
} from "@tanstack/react-router";
import { isAuthenticated } from "@/lib/session";
import { AuthShellLayout, BlankHomePage } from "@/routes/_auth";
import { LoginPage } from "@/routes/login";
import { MyAccountPage } from "@/routes/account";
import { UsersPermissionsPage } from "@/routes/settings/users";
import { GeneralSettingsPage } from "@/routes/settings/general";
import { B2BOrdersPage } from "@/routes/orders/b2b";
import { ManageFulfillmentPage } from "@/routes/orders/FulfillmentOrders";
import { NonSalesOrdersPage } from "@/routes/orders/NonSalesOrdersPage";
import { TiktokOrdersPage } from "@/routes/orders/TiktokOrdersPage";
import {
  OperationsDriverPage,
  OperationsMerchandiserPage,
  OperationsPickerPage,
  OperationsPromoterPage,
} from "@/routes/operations";
import { RegistryBuyersPage, RegistrySuppliersPage } from "@/routes/trade/buyers";
import { BuyerListingPage } from "@/routes/trade/listing";
import { CatalogProductsPage } from "@/routes/trade/catalog-products";
import { TiktokProductsPage } from "@/routes/goods/TiktokProductsPage";
import { SupplierListingPage } from "@/routes/trade/supplier-listing";
import {
  BuyerDocumentsPage,
  CompanyDocumentsPage,
  PersonalDocumentsPage,
  SupplierDocumentsPage,
} from "@/routes/documents";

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

const routeTree = rootRoute.addChildren([
  loginRoute,
  authLayoutRoute.addChildren([
    indexRoute,
    manageOrdersRoute,
    b2bOrdersRoute,
    nonSalesOrdersRoute,
    b2cOrdersRoute,
    tiktokOrdersRoute,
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
    companyDocumentsRoute,
    personalDocumentsRoute,
    buyerDocumentsRoute,
    supplierDocumentsRoute,
    accountRoute,
    usersPermissionsRoute,
    settingsRoute,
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
