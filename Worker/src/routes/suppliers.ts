import { Hono } from "hono";
import {
  cachedKvValue,
  cachedTableMirror,
  invalidateKvKeys,
  invalidateTableCache,
  supabasePagedQuery,
  supabaseQuery,
} from "../lib/supabase";
import type { AppEnv } from "./users";

export interface CompanyDetails {
  company_name: string;
  co_reg_num: string;
  tax_num: string;
  email: string;
  phone: string;
}

export interface SupplierRegistryRecord {
  id: string;
  company_code: string;
  supplier_name: string;
  brands: string[];
  channel: string;
  company_details?: CompanyDetails;
  contact_person: string;
  phone: string;
  email: string;
  on_consignment?: boolean;
  consignment_buyer_ids?: string[];
  consignment_outlet_ids?: string[];
  created_at: number;
  updated_at: number;
}

export interface SupplierBrandRecord {
  id: string;
  supplier_id: string;
  brand_name: string;
  qty_address?: number;
  created_at: number;
  updated_at: number;
}

export interface SupplierAddressRecord {
  id: string;
  supplier_id: string;
  brand_id: string;
  address_type: string;
  brands: string[];
  location_name: string;
  address: string;
  postal_code: string;
  country: string;
  contact_person: string;
  phone: string;
  created_at: number;
  updated_at: number;
}

export interface SupplierContactRecord {
  id: string;
  supplier_id: string;
  address_id: string | null;
  contact_name: string;
  role: string;
  description: string;
  phone: string;
  email: string;
  is_active: boolean;
  portal_status?: string;
  portal_password_hash?: string;
  portal_requested_at?: number | null;
  portal_approved_by?: string;
  portal_approved_at?: number | null;
  created_at: number;
  updated_at: number;
}

function normalizeId(val: string): string {
  return val
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function parseBrands(input: unknown): string[] {
  if (Array.isArray(input)) {
    return Array.from(
      new Set(input.map((v) => String(v || "").trim().toUpperCase()).filter(Boolean))
    );
  }
  if (typeof input === "string") {
    return Array.from(
      new Set(
        input
          .split(",")
          .map((v) => v.trim().toUpperCase())
          .filter(Boolean)
      )
    );
  }
  return [];
}

function parseCompanyDetails(raw: unknown): CompanyDetails {
  const obj =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  return {
    company_name: typeof obj.company_name === "string" ? obj.company_name.trim() : "",
    co_reg_num: typeof obj.co_reg_num === "string" ? obj.co_reg_num.trim() : "",
    tax_num: typeof obj.tax_num === "string" ? obj.tax_num.trim() : "",
    email: typeof obj.email === "string" ? obj.email.trim() : "",
    phone: typeof obj.phone === "string" ? obj.phone.trim() : "",
  };
}

async function readJsonBody(c: { req: { json: () => Promise<unknown> } }) {
  try {
    const parsed = await c.req.json();
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

const SUPPLIER_KV_KEYS = ["table:suppliers", "table:supplier_brands"];

export const suppliersRoutes = new Hono<AppEnv>();

// GET /api/suppliers
suppliersRoutes.get("/", async (c) => {
  const pageParam = c.req.query("page");
  const limitParam = c.req.query("limit");
  const search = (c.req.query("search") || "").trim();

  if (pageParam || limitParam) {
    const page = Math.max(1, parseInt(pageParam || "1", 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(limitParam || "10", 10) || 10));
    const offset = (page - 1) * limit;

    const rawParams: string[] = [];
    if (search) {
      const safe = search.replace(/[,()*]/g, " ").trim();
      if (safe) {
        const pattern = `*${safe}*`;
        const orExpr = [
          `id.ilike.${pattern}`,
          `company_code.ilike.${pattern}`,
          `supplier_name.ilike.${pattern}`,
          `channel.ilike.${pattern}`,
        ].join(",");
        rawParams.push(`or=(${encodeURIComponent(orExpr)})`);
      }
    }

    const { data, total } = await supabasePagedQuery<SupplierRegistryRecord>(
      c.env,
      "supplier_registries",
      {
        rawParams: rawParams.length > 0 ? rawParams : undefined,
        order: "supplier_name.asc",
        limit,
        offset,
      }
    );

    return c.json({
      suppliers: data,
      total,
      page,
      limit,
      total_pages: Math.max(1, Math.ceil(total / limit)),
    });
  }

  const suppliers = await cachedKvValue(c.env, "table:suppliers", 0, async () => {
    return (
      (await supabaseQuery<SupplierRegistryRecord[]>(c.env, "supplier_registries", {
        order: "supplier_name.asc",
      })) || []
    );
  });

  return c.json({ suppliers });
});

// POST /api/suppliers
suppliersRoutes.post("/", async (c) => {
  const body = await readJsonBody(c);
  const companyCode = typeof body.company_code === "string" ? body.company_code.trim() : "";
  const supplierName =
    typeof body.supplier_name === "string" ? body.supplier_name.trim().toUpperCase() : "";
  const channel = typeof body.channel === "string" ? body.channel.trim() : "";
  const brands = parseBrands(body.brands);
  const companyDetails = parseCompanyDetails(body.company_details);
  const contactPerson = typeof body.contact_person === "string" ? body.contact_person.trim() : "";
  const phone = typeof body.phone === "string" ? body.phone.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim() : "";

  if (!companyCode || !supplierName) {
    return c.json({ error: "Company Code and Supplier Name are required." }, 400);
  }

  const id = normalizeId(companyCode);
  const existing = await supabaseQuery<SupplierRegistryRecord>(c.env, "supplier_registries", {
    filters: { id },
    single: true,
  });
  if (existing) {
    return c.json({ error: `Supplier ID "${id}" already exists.` }, 409);
  }

  const now = Date.now();
  const created = await supabaseQuery<SupplierRegistryRecord>(c.env, "supplier_registries", {
    method: "POST",
    body: {
      id,
      company_code: companyCode,
      supplier_name: supplierName,
      brands,
      channel,
      company_details: companyDetails,
      contact_person: contactPerson,
      phone,
      email,
      on_consignment: Boolean(body.on_consignment),
      consignment_buyer_ids: parseBrands(body.consignment_buyer_ids),
      consignment_outlet_ids: parseBrands(body.consignment_outlet_ids),
      created_at: now,
      updated_at: now,
    },
    single: true,
  });

  await invalidateKvKeys(c.env, SUPPLIER_KV_KEYS);
  return c.json({ supplier: created }, 201);
});

// PATCH /api/suppliers/:id
suppliersRoutes.patch("/:id", async (c) => {
  const id = c.req.param("id");
  const existing = await supabaseQuery<SupplierRegistryRecord>(c.env, "supplier_registries", {
    filters: { id },
    single: true,
  });
  if (!existing) {
    return c.json({ error: "Supplier not found." }, 404);
  }

  const body = await readJsonBody(c);
  const patch: Record<string, unknown> = { updated_at: Date.now() };
  if (typeof body.company_code === "string") patch.company_code = body.company_code.trim();
  if (typeof body.supplier_name === "string") {
    patch.supplier_name = body.supplier_name.trim().toUpperCase();
  }
  if (body.brands !== undefined) patch.brands = parseBrands(body.brands);
  if (typeof body.channel === "string") patch.channel = body.channel.trim();
  if (body.company_details !== undefined) {
    patch.company_details = parseCompanyDetails(body.company_details);
  }
  if (typeof body.contact_person === "string") patch.contact_person = body.contact_person.trim();
  if (typeof body.phone === "string") patch.phone = body.phone.trim();
  if (typeof body.email === "string") patch.email = body.email.trim();
  if (typeof body.on_consignment === "boolean") patch.on_consignment = body.on_consignment;
  if (body.consignment_buyer_ids !== undefined) {
    patch.consignment_buyer_ids = parseBrands(body.consignment_buyer_ids);
  }
  if (body.consignment_outlet_ids !== undefined) {
    patch.consignment_outlet_ids = parseBrands(body.consignment_outlet_ids);
  }

  const updated = await supabaseQuery<SupplierRegistryRecord>(c.env, "supplier_registries", {
    method: "PATCH",
    filters: { id },
    body: patch,
    single: true,
  });

  await invalidateKvKeys(c.env, SUPPLIER_KV_KEYS);
  return c.json({ supplier: updated });
});

// DELETE /api/suppliers/:id
suppliersRoutes.delete("/:id", async (c) => {
  const id = c.req.param("id");
  await supabaseQuery(c.env, "supplier_registries", {
    method: "DELETE",
    filters: { id },
  });
  await invalidateKvKeys(c.env, SUPPLIER_KV_KEYS);
  return c.json({ deleted: true, id });
});

// GET /api/suppliers/brands (Lightweight list with qty_address counts, cached in KV)
suppliersRoutes.get("/brands", async (c) => {
  const supplierId = (c.req.query("supplier_id") || "").trim();

  const allBrands = await cachedKvValue(c.env, "table:supplier_brands", 0, async () => {
    const [brands, addrRows] = await Promise.all([
      supabaseQuery<SupplierBrandRecord[]>(c.env, "supplier_brands", {
        order: "brand_name.asc",
      }),
      supabaseQuery<Array<{ brand_id: string | null }>>(c.env, "supplier_addresses", {
        select: "brand_id",
      }),
    ]);

    const countMap = new Map<string, number>();
    for (const row of addrRows || []) {
      if (row.brand_id) {
        countMap.set(row.brand_id, (countMap.get(row.brand_id) || 0) + 1);
      }
    }

    return (brands || []).map((b) => ({
      ...b,
      qty_address: countMap.get(b.id) || 0,
    }));
  });

  const filtered = supplierId
    ? allBrands.filter((b) => b.supplier_id === supplierId)
    : allBrands;

  return c.json({ brands: filtered });
});

// POST /api/suppliers/brands
suppliersRoutes.post("/brands", async (c) => {
  const body = await readJsonBody(c);
  const supplierId = typeof body.supplier_id === "string" ? body.supplier_id.trim() : "";
  const brandName =
    typeof body.brand_name === "string" ? body.brand_name.trim().toUpperCase() : "";

  if (!supplierId || !brandName) {
    return c.json({ error: "Supplier ID and Brand Name are required." }, 400);
  }

  const now = Date.now();
  const id = `BRD-${normalizeId(supplierId)}-${normalizeId(brandName)}-${now.toString(36)}`;
  const created = await supabaseQuery<SupplierBrandRecord>(c.env, "supplier_brands", {
    method: "POST",
    body: {
      id,
      supplier_id: supplierId,
      brand_name: brandName,
      created_at: now,
      updated_at: now,
    },
    single: true,
  });

  await invalidateKvKeys(c.env, SUPPLIER_KV_KEYS);
  return c.json({ brand: created }, 201);
});

// PATCH /api/suppliers/brands/:id
suppliersRoutes.patch("/brands/:id", async (c) => {
  const id = c.req.param("id");
  const body = await readJsonBody(c);
  const brandName =
    typeof body.brand_name === "string" ? body.brand_name.trim().toUpperCase() : "";

  if (!brandName) {
    return c.json({ error: "Brand Name is required." }, 400);
  }

  const updated = await supabaseQuery<SupplierBrandRecord>(c.env, "supplier_brands", {
    method: "PATCH",
    filters: { id },
    body: { brand_name: brandName, updated_at: Date.now() },
    single: true,
  });
  if (!updated) {
    return c.json({ error: "Brand not found." }, 404);
  }

  await invalidateKvKeys(c.env, SUPPLIER_KV_KEYS);
  return c.json({ brand: updated });
});

// DELETE /api/suppliers/brands/:id
suppliersRoutes.delete("/brands/:id", async (c) => {
  const id = c.req.param("id");
  await supabaseQuery(c.env, "supplier_brands", {
    method: "DELETE",
    filters: { id },
  });
  await invalidateKvKeys(c.env, SUPPLIER_KV_KEYS);
  return c.json({ deleted: true, id });
});

// GET /api/suppliers/addresses
suppliersRoutes.get("/addresses", async (c) => {
  const pageParam = c.req.query("page");
  const limitParam = c.req.query("limit");
  const search = (c.req.query("search") || "").trim();
  const supplierIdFilter = (c.req.query("supplier_id") || "").trim();
  const brandIdFilter = (c.req.query("brand_id") || "").trim();

  const [allSuppliers, allBrands] = await Promise.all([
    cachedKvValue(c.env, "table:suppliers", 0, async () => {
      return (
        (await supabaseQuery<SupplierRegistryRecord[]>(c.env, "supplier_registries", {
          order: "supplier_name.asc",
        })) || []
      );
    }),
    cachedKvValue(c.env, "table:supplier_brands", 0, async () => {
      return (
        (await supabaseQuery<SupplierBrandRecord[]>(c.env, "supplier_brands", {
          order: "brand_name.asc",
        })) || []
      );
    }),
  ]);

  const supplierById = new Map<string, SupplierRegistryRecord>();
  for (const s of allSuppliers) supplierById.set(s.id, s);

  const brandById = new Map<string, SupplierBrandRecord>();
  for (const b of allBrands) brandById.set(b.id, b);

  const enrich = (addr: SupplierAddressRecord) => {
    const sup = supplierById.get(addr.supplier_id);
    const br = addr.brand_id ? brandById.get(addr.brand_id) : undefined;
    return {
      ...addr,
      supplier_name: sup?.supplier_name || addr.supplier_id,
      company_code: sup?.company_code || "",
      brand_name: br?.brand_name || "",
    };
  };

  if (pageParam || limitParam) {
    const page = Math.max(1, parseInt(pageParam || "1", 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(limitParam || "10", 10) || 10));
    const offset = (page - 1) * limit;

    const filters: Record<string, string> = {};
    if (supplierIdFilter) filters.supplier_id = supplierIdFilter;
    if (brandIdFilter) filters.brand_id = brandIdFilter;

    const rawParams: string[] = [];
    if (search) {
      const safe = search.replace(/[,()*]/g, " ").trim();
      if (safe) {
        const pattern = `*${safe}*`;
        const orExpr = [
          `location_name.ilike.${pattern}`,
          `address.ilike.${pattern}`,
          `address_type.ilike.${pattern}`,
          `postal_code.ilike.${pattern}`,
          `country.ilike.${pattern}`,
          `supplier_id.ilike.${pattern}`,
          `brand_id.ilike.${pattern}`,
        ].join(",");
        rawParams.push(`or=(${encodeURIComponent(orExpr)})`);
      }
    }

    const { data, total } = await supabasePagedQuery<SupplierAddressRecord>(
      c.env,
      "supplier_addresses",
      {
        filters: Object.keys(filters).length > 0 ? filters : undefined,
        rawParams: rawParams.length > 0 ? rawParams : undefined,
        order: "created_at.desc",
        limit,
        offset,
      }
    );

    return c.json({
      addresses: data.map(enrich),
      total,
      page,
      limit,
      total_pages: Math.max(1, Math.ceil(total / limit)),
    });
  }

  const filters: Record<string, string> = {};
  if (supplierIdFilter) filters.supplier_id = supplierIdFilter;
  if (brandIdFilter) filters.brand_id = brandIdFilter;

  const addresses =
    (await supabaseQuery<SupplierAddressRecord[]>(c.env, "supplier_addresses", {
      filters: Object.keys(filters).length > 0 ? filters : undefined,
      order: "created_at.desc",
    })) || [];

  return c.json({ addresses: addresses.map(enrich) });
});

// POST /api/suppliers/addresses
suppliersRoutes.post("/addresses", async (c) => {
  const body = await readJsonBody(c);
  const supplierId = typeof body.supplier_id === "string" ? body.supplier_id.trim() : "";
  const brandId = typeof body.brand_id === "string" ? body.brand_id.trim() : "";
  const addressType =
    typeof body.address_type === "string" && body.address_type.trim()
      ? body.address_type.trim()
      : "Manufacture";
  const brands = parseBrands(body.brands);
  const locationName = typeof body.location_name === "string" ? body.location_name.trim() : "";
  const address = typeof body.address === "string" ? body.address.trim() : "";
  const postalCode = typeof body.postal_code === "string" ? body.postal_code.trim() : "";
  const country = typeof body.country === "string" ? body.country.trim() : "";
  const contactPerson = typeof body.contact_person === "string" ? body.contact_person.trim() : "";
  const phone = typeof body.phone === "string" ? body.phone.trim() : "";

  if (!supplierId || !address) {
    return c.json({ error: "Supplier and Address are required." }, 400);
  }

  const now = Date.now();
  const id = `supaddr-${now}-${Math.random().toString(36).slice(2, 7)}`;

  const created = await supabaseQuery<SupplierAddressRecord>(c.env, "supplier_addresses", {
    method: "POST",
    body: {
      id,
      supplier_id: supplierId,
      brand_id: brandId,
      address_type: addressType,
      brands,
      location_name: locationName,
      address,
      postal_code: postalCode,
      country,
      contact_person: contactPerson,
      phone,
      created_at: now,
      updated_at: now,
    },
    single: true,
  });

  await invalidateKvKeys(c.env, SUPPLIER_KV_KEYS);
  return c.json({ address: created }, 201);
});

// PATCH /api/suppliers/addresses/:id
suppliersRoutes.patch("/addresses/:id", async (c) => {
  const id = c.req.param("id");
  const existing = await supabaseQuery<SupplierAddressRecord>(c.env, "supplier_addresses", {
    filters: { id },
    single: true,
  });
  if (!existing) {
    return c.json({ error: "Supplier address not found." }, 404);
  }

  const body = await readJsonBody(c);
  const patch: Record<string, unknown> = { updated_at: Date.now() };
  if (typeof body.supplier_id === "string") patch.supplier_id = body.supplier_id.trim();
  if (typeof body.brand_id === "string") patch.brand_id = body.brand_id.trim();
  if (typeof body.address_type === "string") patch.address_type = body.address_type.trim();
  if (body.brands !== undefined) patch.brands = parseBrands(body.brands);
  if (typeof body.location_name === "string") patch.location_name = body.location_name.trim();
  if (typeof body.address === "string") patch.address = body.address.trim();
  if (typeof body.postal_code === "string") patch.postal_code = body.postal_code.trim();
  if (typeof body.country === "string") patch.country = body.country.trim();
  if (typeof body.contact_person === "string") patch.contact_person = body.contact_person.trim();
  if (typeof body.phone === "string") patch.phone = body.phone.trim();

  const updated = await supabaseQuery<SupplierAddressRecord>(c.env, "supplier_addresses", {
    method: "PATCH",
    filters: { id },
    body: patch,
    single: true,
  });

  await invalidateKvKeys(c.env, SUPPLIER_KV_KEYS);
  return c.json({ address: updated });
});

// DELETE /api/suppliers/addresses/:id
suppliersRoutes.delete("/addresses/:id", async (c) => {
  const id = c.req.param("id");
  await supabaseQuery(c.env, "supplier_addresses", {
    method: "DELETE",
    filters: { id },
  });
  await invalidateKvKeys(c.env, SUPPLIER_KV_KEYS);
  return c.json({ deleted: true, id });
});

// GET /api/suppliers/contacts?supplier_id=&address_id=
suppliersRoutes.get("/contacts", async (c) => {
  const supplierId = (c.req.query("supplier_id") || "").trim();
  const addressId = (c.req.query("address_id") || "").trim();
  const allContacts = await cachedTableMirror<SupplierContactRecord[]>(
    c.env,
    "supplier_contacts",
    async () =>
      (await supabaseQuery<SupplierContactRecord[]>(c.env, "supplier_contacts", {
        order: "created_at.desc",
        limit: 2000,
      })) || []
  );
  const filtered = allContacts
    .filter((row) => {
      if (supplierId && row.supplier_id !== supplierId) return false;
      if (addressId && row.address_id !== addressId) return false;
      return true;
    })
    .map(({ portal_password_hash: _hash, ...rest }) => rest);
  return c.json({ contacts: filtered });
});

// POST /api/suppliers/contacts
suppliersRoutes.post("/contacts", async (c) => {
  const body = await readJsonBody(c);
  const supplierId = typeof body.supplier_id === "string" ? body.supplier_id.trim() : "";
  const addressId =
    typeof body.address_id === "string" && body.address_id.trim()
      ? body.address_id.trim()
      : null;
  const contactName =
    typeof body.contact_name === "string" ? body.contact_name.trim() : "";
  const role = typeof body.role === "string" ? body.role.trim() : "";
  const description =
    typeof body.description === "string" ? body.description.trim() : "";
  const phone = typeof body.phone === "string" ? body.phone.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";

  if (!supplierId || (!contactName && !email)) {
    return c.json({ error: "Supplier and Contact Name or Email are required." }, 400);
  }

  const now = Date.now();
  const created = await supabaseQuery<SupplierContactRecord>(c.env, "supplier_contacts", {
    method: "POST",
    body: {
      id: `SCON-${now}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
      supplier_id: supplierId,
      address_id: addressId,
      contact_name: contactName || email.split("@")[0] || "Contact",
      role,
      description,
      phone,
      email,
      is_active: true,
      created_at: now,
      updated_at: now,
    },
    single: true,
  });
  await invalidateTableCache(c.env, "supplier_contacts");
  return c.json({ contact: created }, 201);
});

// PATCH /api/suppliers/contacts/:id
suppliersRoutes.patch("/contacts/:id", async (c) => {
  const id = c.req.param("id");
  const body = await readJsonBody(c);
  const patch: Record<string, unknown> = { updated_at: Date.now() };

  if (Object.prototype.hasOwnProperty.call(body, "address_id")) {
    patch.address_id =
      typeof body.address_id === "string" && body.address_id.trim()
        ? body.address_id.trim()
        : null;
  }
  if (typeof body.contact_name === "string") patch.contact_name = body.contact_name.trim();
  if (typeof body.role === "string") patch.role = body.role.trim();
  if (typeof body.description === "string") patch.description = body.description.trim();
  if (typeof body.phone === "string") patch.phone = body.phone.trim();
  if (typeof body.email === "string") patch.email = body.email.trim().toLowerCase();
  if (typeof body.is_active === "boolean") patch.is_active = body.is_active;

  const updated = await supabaseQuery<SupplierContactRecord>(c.env, "supplier_contacts", {
    method: "PATCH",
    filters: { id },
    body: patch,
    single: true,
  });
  if (!updated) return c.json({ error: "Contact not found." }, 404);
  await invalidateTableCache(c.env, "supplier_contacts");
  return c.json({ contact: updated });
});

// DELETE /api/suppliers/contacts/:id
suppliersRoutes.delete("/contacts/:id", async (c) => {
  const id = c.req.param("id");
  await supabaseQuery(c.env, "supplier_contacts", {
    method: "DELETE",
    filters: { id },
  });
  await invalidateTableCache(c.env, "supplier_contacts");
  return c.json({ success: true });
});

// POST /api/suppliers/contacts/:id/portal-access (Admin approve or revoke Trade portal login)
suppliersRoutes.post("/contacts/:id/portal-access", async (c) => {
  const id = c.req.param("id");
  const body = await readJsonBody(c);
  const action = body.action === "approve" ? "approve" : body.action === "revoke" ? "revoke" : "";
  const actionBy =
    typeof body.action_by === "string" && body.action_by.trim()
      ? body.action_by.trim()
      : "Admin";
  if (!action) {
    return c.json({ error: "action must be 'approve' or 'revoke'." }, 400);
  }
  const now = Date.now();
  const patch: Record<string, unknown> =
    action === "approve"
      ? {
          portal_status: "approved",
          portal_approved_by: actionBy,
          portal_approved_at: now,
          updated_at: now,
        }
      : {
          portal_status: "revoked",
          updated_at: now,
        };
  const updated = await supabaseQuery<SupplierContactRecord>(c.env, "supplier_contacts", {
    method: "PATCH",
    filters: { id },
    body: patch,
    single: true,
  });
  if (!updated) return c.json({ error: "Contact not found." }, 404);
  await invalidateTableCache(c.env, "supplier_contacts");
  const { portal_password_hash: _hash, ...safeContact } = updated;
  return c.json({ contact: safeContact });
});
