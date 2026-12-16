import {
  createRootRoute,
  createRoute,
  createRouter,
  redirect,
} from "@tanstack/react-router";
import { App } from "./App";

const rootRoute = createRootRoute({
  component: App,
  notFoundComponent: () => null,
});

const rootIndexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/login",
});

const catalogRedirectRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/catalog",
  beforeLoad: () => {
    throw redirect({ to: "/catalog/$brand", params: { brand: "all" } });
  },
});

const catalogBrandRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/catalog/$brand",
});

const b2bOrdersRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/b2b/orders",
});

const b2bListingPricesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/b2b/listing-prices",
});

const b2bDocumentsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/b2b/documents",
});

const consignmentGoodsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/consignment/goods",
});

const consignmentOrdersRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/consignment/orders",
});

const consignmentDeliveryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/consignment/delivery",
});

const consignmentReturnRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/consignment/return",
});

const consignmentStockRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/consignment/stock",
});

const consignmentScanSalesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/consignment/scan-sales",
});

const settingAccountRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/setting/account",
});

const settingAddressRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/setting/address",
});

const fallbackRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "*",
  beforeLoad: () => {
    throw redirect({ to: "/" });
  },
});

const routeTree = rootRoute.addChildren([
  rootIndexRoute,
  loginRoute,
  catalogRedirectRoute,
  catalogBrandRoute,
  b2bOrdersRoute,
  b2bListingPricesRoute,
  b2bDocumentsRoute,
  consignmentGoodsRoute,
  consignmentOrdersRoute,
  consignmentDeliveryRoute,
  consignmentReturnRoute,
  consignmentStockRoute,
  consignmentScanSalesRoute,
  settingAccountRoute,
  settingAddressRoute,
  fallbackRoute,
]);

export const router = createRouter({ routeTree });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
