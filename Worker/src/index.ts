import { Hono } from "hono";
import { cors } from "hono/cors";
import type { AppEnv } from "./routes/users";
import { authRoutes, resolveSessionAccount } from "./routes/auth";
import { ordersRoutes } from "./routes/orders";
import { returnOrdersRoutes } from "./routes/return-orders";
import { pickerRoutes } from "./routes/picker";
import { driverRoutes } from "./routes/driver";
import { buyersRoutes } from "./routes/buyers";
import { suppliersRoutes } from "./routes/suppliers";
import { buyerListingRoutes } from "./routes/buyer-listing";
import { catalogProductsRoutes } from "./routes/catalog-products";
import { supplierListingRoutes } from "./routes/supplier-listing";
import { ordersNonSalesRoutes } from "./routes/orders-non-sales";
import { b2bPortalRoutes } from "./routes/b2b-portal";
import { documentsRoutes } from "./routes/documents";
import { tiktokRoutes, syncTiktokFromIb } from "./routes/tiktok";
import { warehouseRoutes } from "./routes/warehouse";
import { consignmentRoutes } from "./routes/consignment";
import { cachedTableMirror, invalidateTableCache, supabaseQuery } from "./lib/supabase";

const app = new Hono<AppEnv>();

app.onError((err, c) => {
  console.error("Worker unhandled error:", err);
  return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
});

app.use(
  "/api/*",
  cors({
    origin: "*",
    allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowHeaders: [
      "Content-Type",
      "Authorization",
      "X-Session-ID",
      "X-Client-App",
      "Cache-Control",
      "Pragma",
    ],
  })
);

app.get("/api/health", (c) => c.json({ status: "ok", service: "orbit" }));

app.get("/api/app-versions", async (c) => {
  const rows = await cachedTableMirror<Array<Record<string, unknown>>>(
    c.env,
    "orders_setting_versions",
    async () =>
      (await supabaseQuery<Array<Record<string, unknown>>>(c.env, "orders_setting", {
        select: "id,op_version,ot_version,oa_version,updated_at",
        filters: { id: "default" },
        limit: 1,
      })) || []
  );
  const row = rows[0] || {};
  return c.json({
    op_version: String(row.op_version || "Orbit Panel - Demo Ver 26.1"),
    ot_version: String(row.ot_version || "Orbit Trade - Demo Ver 26.1"),
    oa_version: String(row.oa_version || "Orbit App - Demo Ver 26.1"),
    updated_at: row.updated_at ? Number(row.updated_at) : null,
  });
});

app.patch("/api/app-versions", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const now = Date.now();
  const patch: Record<string, unknown> = { updated_at: now };
  if (typeof body.op_version === "string" && body.op_version.trim()) {
    patch.op_version = body.op_version.trim();
  }
  if (typeof body.ot_version === "string" && body.ot_version.trim()) {
    patch.ot_version = body.ot_version.trim();
  }
  if (typeof body.oa_version === "string" && body.oa_version.trim()) {
    patch.oa_version = body.oa_version.trim();
  }

  const updated = await supabaseQuery<Record<string, unknown>>(c.env, "orders_setting", {
    method: "PATCH",
    filters: { id: "default" },
    body: patch,
    single: true,
  });
  await invalidateTableCache(c.env, "orders_setting_versions");

  return c.json({
    ok: true,
    op_version: String(updated?.op_version || patch.op_version || "Orbit Panel - Demo Ver 26.1"),
    ot_version: String(updated?.ot_version || patch.ot_version || "Orbit Trade - Demo Ver 26.1"),
    oa_version: String(updated?.oa_version || patch.oa_version || "Orbit App - Demo Ver 26.1"),
  });
});

app.get("/api/company-details", async (c) => {
  const rows = await cachedTableMirror<Array<Record<string, unknown>>>(
    c.env,
    "orders_setting_company",
    async () =>
      (await supabaseQuery<Array<Record<string, unknown>>>(c.env, "orders_setting", {
        select: "id,company_address,company_email,company_phone,updated_at",
        filters: { id: "default" },
        limit: 1,
      })) || []
  );
  const row = rows[0] || {};
  return c.json({
    company_name: "HSG GLOBAL PTE LTD",
    reg_no: "201627632D",
    address: String(
      row.company_address || "NO. 9 EUNOS AVE 8A, #02-00, STIE BUILDING, SG 409461"
    ),
    email: String(row.company_email || "sales@hsg-global.com"),
    phone: String(row.company_phone || "+65 8089 2248"),
    updated_at: row.updated_at ? Number(row.updated_at) : null,
  });
});

app.patch("/api/company-details", async (c) => {
  const account = await resolveSessionAccount(
    c.env,
    c.req.header("Authorization")
  );
  if (!account) {
    return c.json({ error: "Unauthorized." }, 401);
  }
  if (String(account.role || "").trim().toLowerCase() !== "administrator") {
    return c.json({ error: "Only Administrator can update company details." }, 403);
  }

  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const now = Date.now();
  const patch: Record<string, unknown> = { updated_at: now };
  if (typeof body.address === "string" && body.address.trim()) {
    patch.company_address = body.address.trim();
  }
  if (typeof body.email === "string" && body.email.trim()) {
    patch.company_email = body.email.trim();
  }
  if (typeof body.phone === "string" && body.phone.trim()) {
    patch.company_phone = body.phone.trim();
  }

  const updated = await supabaseQuery<Record<string, unknown>>(c.env, "orders_setting", {
    method: "PATCH",
    filters: { id: "default" },
    body: patch,
    single: true,
  });
  await invalidateTableCache(c.env, "orders_setting_company");

  return c.json({
    ok: true,
    company_name: "HSG GLOBAL PTE LTD",
    reg_no: "201627632D",
    address: String(
      updated?.company_address ||
        patch.company_address ||
        "NO. 9 EUNOS AVE 8A, #02-00, STIE BUILDING, SG 409461"
    ),
    email: String(updated?.company_email || patch.company_email || "sales@hsg-global.com"),
    phone: String(updated?.company_phone || patch.company_phone || "+65 8089 2248"),
    updated_at: updated?.updated_at ? Number(updated.updated_at) : now,
  });
});
app.get("/api/app-auth/accounts", async (c) => {
  const rows = await cachedTableMirror<Array<Record<string, unknown>>>(
    c.env,
    "auth_accounts",
    async () =>
      (await supabaseQuery<Array<Record<string, unknown>>>(c.env, "auth_accounts", {
        order: "created_at.asc",
      })) || []
  );
  const active = rows
    .filter((a) => a.active !== false)
    .map((a) => ({
      id: a.id,
      name: a.name,
      email: a.email,
      role: a.role,
      roles: a.role ? [String(a.role)] : [],
      permissions: a.permissions || {},
      photo_url: a.photo_url || "",
    }));
  return c.json(active);
});
app.route("/api/auth", authRoutes);
app.route("/api/orders", ordersRoutes);
app.route("/api/return-orders", returnOrdersRoutes);
app.route("/api/picker", pickerRoutes);
app.route("/api/driver", driverRoutes);
app.route("/api/buyers", buyersRoutes);
app.route("/api/suppliers", suppliersRoutes);
app.route("/api/buyer-listing", buyerListingRoutes);
app.route("/api/catalog-products", catalogProductsRoutes);
app.route("/api/supplier-listing", supplierListingRoutes);
app.route("/api/orders-non-sales", ordersNonSalesRoutes);
app.route("/api/b2b-portal", b2bPortalRoutes);
app.route("/api/documents", documentsRoutes);
app.route("/api/tiktok", tiktokRoutes);
app.route("/api/warehouse", warehouseRoutes);
app.route("/api/consignment", consignmentRoutes);

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledEvent, env: AppEnv["Bindings"], ctx: ExecutionContext) {
    ctx.waitUntil(
      syncTiktokFromIb(env, "all", 2).catch((err) => {
        console.error("Scheduled iB -> Orbit TikTok sync failed:", err);
      })
    );
  },
};
