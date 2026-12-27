import { Hono } from "hono";
import {
  cachedTableMirror,
  generateNextBuyerAddressId,
  invalidateTableCache,
  supabaseQuery,
} from "../lib/supabase";
import type { AppEnv } from "./users";
import type {
  BuyerAddressRecord,
  BuyerChainRecord,
  BuyerContactRecord,
  BuyerRegistryRecord,
} from "./buyers";
import type {
  BuyerPriceSheetItemRecord,
  BuyerPriceSheetRecord,
} from "./buyer-listing";
import type { CatalogProductRecord } from "./catalog-products";
import { hashPassword, verifyPassword } from "./auth";
import { uploadPickerProofToR2 } from "./picker";
import { loadDocumentsFromKv } from "./documents";
import { generateRunningDocNumber, type OrderRecord } from "./orders-trade";
import type { SupplierContactRecord, SupplierRegistryRecord } from "./suppliers";

export const b2bPortalRoutes = new Hono<AppEnv>();

async function readJsonBody(c: {
  req: { json: <T>() => Promise<T> };
}): Promise<Record<string, unknown>> {
  try {
    const data = await c.req.json<Record<string, unknown>>();
    return data && typeof data === "object" ? data : {};
  } catch {
    return {};
  }
}

async function loadCatalogFromKv(env: AppEnv["Bindings"]) {
  return cachedTableMirror<CatalogProductRecord[]>(env, "catalog_products", async () => {
    return (
      (await supabaseQuery<CatalogProductRecord[]>(env, "catalog_products", {
        order: "product_name.asc",
        limit: 2000,
      })) || []
    );
  });
}

async function loadBuyersFromKv(env: AppEnv["Bindings"]) {
  return cachedTableMirror<BuyerRegistryRecord[]>(env, "buyer_registries", async () => {
    return (
      (await supabaseQuery<BuyerRegistryRecord[]>(env, "buyer_registries", {
        order: "buyer_name.asc",
        limit: 1000,
      })) || []
    );
  });
}

async function loadChainsFromKv(env: AppEnv["Bindings"]) {
  return cachedTableMirror<BuyerChainRecord[]>(env, "buyer_chains", async () => {
    return (
      (await supabaseQuery<BuyerChainRecord[]>(env, "buyer_chains", {
        order: "chain_name.asc",
        limit: 2000,
      })) || []
    );
  });
}

async function loadAddressesFromKv(env: AppEnv["Bindings"]) {
  return cachedTableMirror<BuyerAddressRecord[]>(env, "buyer_addresses", async () => {
    return (
      (await supabaseQuery<BuyerAddressRecord[]>(env, "buyer_addresses", {
        order: "location_name.asc",
        limit: 5000,
      })) || []
    );
  });
}

async function loadContactsFromKv(env: AppEnv["Bindings"]) {
  return cachedTableMirror<BuyerContactRecord[]>(env, "buyer_contacts", async () => {
    return (
      (await supabaseQuery<BuyerContactRecord[]>(env, "buyer_contacts", {
        order: "created_at.desc",
        limit: 2000,
      })) || []
    );
  });
}

async function loadPriceSheetsFromKv(env: AppEnv["Bindings"]) {
  return cachedTableMirror<BuyerPriceSheetRecord[]>(env, "buyer_price_sheets", async () => {
    return (
      (await supabaseQuery<BuyerPriceSheetRecord[]>(env, "buyer_price_sheets", {
        order: "created_at.desc",
        limit: 1000,
      })) || []
    );
  });
}

async function loadPriceSheetItemsFromKv(env: AppEnv["Bindings"]) {
  return cachedTableMirror<BuyerPriceSheetItemRecord[]>(
    env,
    "buyer_price_sheet_items",
    async () => {
      return (
        (await supabaseQuery<BuyerPriceSheetItemRecord[]>(env, "buyer_price_sheet_items", {
          limit: 5000,
        })) || []
      );
    }
  );
}

async function buildVerifiedBuyerSession(
  env: AppEnv["Bindings"],
  buyer: BuyerRegistryRecord,
  contact: BuyerContactRecord,
  portalApproved = false
) {
  const [allChains, allAddresses, allSheets, allSheetItems] = await Promise.all([
    loadChainsFromKv(env),
    loadAddressesFromKv(env),
    loadPriceSheetsFromKv(env),
    loadPriceSheetItemsFromKv(env),
  ]);

  const chains = allChains.filter((ch) => ch.buyer_id === buyer.id);
  const buyerAddresses = allAddresses.filter(
    (a) =>
      a.buyer_id === buyer.id &&
      a.is_active !== false &&
      (a.address_type === "delivery" || a.address_type === "both" || !a.address_type)
  );
  // If contact is scoped to a specific outlet/address, prioritize/scope to that address; otherwise all buyer addresses
  const scopedAddresses = contact.address_id
    ? buyerAddresses.filter((a) => a.id === contact.address_id)
    : buyerAddresses;

  const matchingSheets = allSheets.filter((s) => {
    if (s.buyer_id === buyer.id) return true;
    return Array.isArray(s.buyer_ids) && s.buyer_ids.includes(buyer.id);
  });
  const sheetIds = new Set(matchingSheets.map((s) => s.id));
  const priceItems = allSheetItems
    .filter(
      (it) =>
        sheetIds.has(it.sheet_id) &&
        String(it.status || "active").trim().toLowerCase() === "active"
    )
    .map((it) => ({
      sku: it.product_sku,
      buyer_sku: it.buyer_sku || "",
      product_name: it.product_name,
      buyer_price: it.buyer_price,
      promo_price: it.promo_price,
      market_price: it.market_price ?? null,
      listing_type: (it as unknown as { listing_type?: string }).listing_type || "Permanent",
      uom: it.uom || "CTN",
      pack_size: it.pack_size || "",
    }));

  const { portal_password_hash: _hash, ...safeContact } = contact;

  return {
    status: "verified" as const,
    portal_access_level: portalApproved ? ("approved" as const) : ("basic" as const),
    portal_status: (contact.portal_status || "none") as
      | "none"
      | "pending"
      | "approved"
      | "revoked",
    scoped_address_id: contact.address_id || null,
    buyer: {
      id: buyer.id,
      company_code: buyer.company_code,
      buyer_name: buyer.buyer_name,
      channel: buyer.channel,
      payment_terms_days: Number(buyer.payment_terms_days ?? 30),
    },
    contact: safeContact,
    chains: chains.map((c) => ({ id: c.id, chain_name: c.chain_name })),
    addresses: scopedAddresses.length > 0 ? scopedAddresses : buyerAddresses,
    has_price_listing: priceItems.length > 0,
    price_sheet_name: matchingSheets[0]?.name || "",
    price_items: priceItems,
  };
}

// GET /api/b2b-portal/catalog — Public B2B product catalog from CACHE_KV (no prices exposed)
b2bPortalRoutes.get("/catalog", async (c) => {
  const allProducts = await loadCatalogFromKv(c.env);
  const products = allProducts
    .filter(
      (p) =>
        (p.status || "Active") === "Active" &&
        p.is_salable !== false &&
        p.sell_b2b === true
    )
    .map((p) => ({
      id: p.id,
      sku: p.sku,
      product_name: p.product_name,
      brand: p.brand || "",
      category: p.category || "",
      uom: p.uom || "CTN",
      pack_size: p.pack_size || "",
      single_barcode: p.single_barcode || "",
      carton_barcode: p.carton_barcode || "",
      image_url: p.image_url || p.image_front_url || "",
      image_front_url: p.image_front_url || "",
      image_side_url: p.image_side_url || "",
      image_back_url: p.image_back_url || "",
      description: p.description || "",
      shelf_life: p.shelf_life || "",
      storage_condition: p.storage_condition || "",
      status: p.status || "Active",
      is_salable: p.is_salable !== false,
      packaging_material: p.packaging_material || "",
      ea_unit_type: p.ea_unit_type || "",
      single_weight_g: p.single_weight_g ?? null,
      volume_ml: p.volume_ml ?? null,
      carton_weight: p.carton_weight ?? null,
      pallet_size: p.pallet_size ?? null,
      carton_l_mm: p.carton_l_mm ?? null,
      carton_w_mm: p.carton_w_mm ?? null,
      carton_h_mm: p.carton_h_mm ?? null,
      ea_facing_mm: p.ea_facing_mm ?? null,
      ea_depth_mm: p.ea_depth_mm ?? null,
      ea_height_mm: p.ea_height_mm ?? null,
      has_display_box: Boolean(p.has_display_box),
      display_box_same_as_carton: Boolean(p.display_box_same_as_carton),
      display_box_l_mm: p.display_box_l_mm ?? null,
      display_box_w_mm: p.display_box_w_mm ?? null,
      display_box_h_mm: p.display_box_h_mm ?? null,
      handling_flags: Array.isArray(p.handling_flags) ? p.handling_flags : [],
      rsp: p.rsp ?? null,
    }));
  return c.json({ products });
});

// POST /api/b2b-portal/gate — Lightweight entry gate by Company Code + Email (+ Password when approved)
b2bPortalRoutes.post("/gate", async (c) => {
  const body = await readJsonBody(c);
  const accountType = body.account_type === "supplier" ? "supplier" : "buyer";
  const code = typeof body.company_code === "string" ? body.company_code.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const basicOnly = body.basic_only === true;

  if (!code || !email) {
    return c.json({ error: "Company Code and Email are required." }, 400);
  }

  const norm = (s: string) => s.trim().toLowerCase();

  if (accountType === "supplier") {
    const [suppliers, supplierContacts] = await Promise.all([
      supabaseQuery<SupplierRegistryRecord[]>(c.env, "supplier_registries", {
        order: "supplier_name.asc",
      }).then((r) => r || []),
      cachedTableMirror<SupplierContactRecord[]>(c.env, "supplier_contacts", async () =>
        (await supabaseQuery<SupplierContactRecord[]>(c.env, "supplier_contacts", {
          order: "created_at.desc",
          limit: 2000,
        })) || []
      ),
    ]);
    const supplier = suppliers.find(
      (s) => norm(s.company_code || "") === norm(code) || norm(s.id) === norm(code)
    );
    if (!supplier) {
      return c.json({ error: "Company Code not found." }, 404);
    }

    const matchedContact = supplierContacts.find(
      (ct) =>
        ct.supplier_id === supplier.id &&
        ct.is_active !== false &&
        norm(ct.email || "") === email
    );
    if (!matchedContact) {
      return c.json({
        status: "confirm_new_email",
        account_type: "supplier",
        supplier_id: supplier.id,
        buyer_id: supplier.id,
        buyer_name: supplier.supplier_name,
        company_code: supplier.company_code,
        email,
      });
    }

    if (!matchedContact.portal_password_hash) {
      return c.json({
        status: "supplier_set_password",
        account_type: "supplier",
        supplier_id: supplier.id,
        supplier_name: supplier.supplier_name,
        company_code: supplier.company_code,
        email,
      });
    }

    if (!password) {
      return c.json({
        status: "password_required",
        account_type: "supplier",
        supplier_id: supplier.id,
        supplier_name: supplier.supplier_name,
        company_code: supplier.company_code,
        email,
        contact_name: matchedContact.contact_name || supplier.supplier_name,
      });
    }

    const ok = await verifyPassword(password, String(matchedContact.portal_password_hash));
    if (!ok) {
      return c.json({ error: "Incorrect password." }, 403);
    }

    return c.json({
      status: "verified",
      account_type: "supplier",
      portal_access_level:
        matchedContact.portal_status === "approved" ? "approved" : "pending",
      supplier: {
        id: supplier.id,
        contact_id: matchedContact.id,
        company_code: supplier.company_code,
        supplier_name: supplier.supplier_name,
        contact_person: matchedContact.contact_name || supplier.contact_person || "",
        role: matchedContact.role || "",
        email,
        phone: matchedContact.phone || supplier.phone || "",
        portal_requested_at: matchedContact.portal_requested_at ?? undefined,
        portal_approved_at: matchedContact.portal_approved_at ?? undefined,
        on_consignment: Boolean(supplier.on_consignment),
        consignment_buyer_ids: Array.isArray(supplier.consignment_buyer_ids)
          ? supplier.consignment_buyer_ids
          : [],
        consignment_outlet_ids: Array.isArray(supplier.consignment_outlet_ids)
          ? supplier.consignment_outlet_ids
          : [],
      },
    });
  }

  const [buyers, contacts] = await Promise.all([
    loadBuyersFromKv(c.env),
    loadContactsFromKv(c.env),
  ]);

  const buyer = buyers.find(
    (b) => norm(b.company_code) === norm(code) || norm(b.id) === norm(code)
  );
  if (!buyer) {
    return c.json({ error: "Company Code not found." }, 404);
  }

  const matchedContact = contacts.find(
    (ct) =>
      ct.buyer_id === buyer.id &&
      ct.is_active !== false &&
      norm(ct.email) === email
  );

  if (!matchedContact) {
    return c.json({
      status: "confirm_new_email",
      buyer_id: buyer.id,
      buyer_name: buyer.buyer_name,
      company_code: buyer.company_code,
      email,
    });
  }

  const isApproved = matchedContact.portal_status === "approved";
  if (isApproved && !basicOnly) {
    if (!password) {
      return c.json({
        status: "password_required",
        buyer_id: buyer.id,
        buyer_name: buyer.buyer_name,
        company_code: buyer.company_code,
        email,
        contact_name: matchedContact.contact_name,
      });
    }
    const storedHash = String(matchedContact.portal_password_hash || "");
    const ok = storedHash ? await verifyPassword(password, storedHash) : false;
    if (!ok) {
      return c.json({ error: "Incorrect password." }, 403);
    }
    const session = await buildVerifiedBuyerSession(c.env, buyer, matchedContact, true);
    return c.json(session);
  }

  const session = await buildVerifiedBuyerSession(c.env, buyer, matchedContact, false);
  return c.json(session);
});

// POST /api/b2b-portal/refresh-buyer-session — Re-fetches fresh price_items/addresses for an active buyer session
b2bPortalRoutes.post("/refresh-buyer-session", async (c) => {
  const body = await readJsonBody(c);
  const code = typeof body.company_code === "string" ? body.company_code.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!code || !email) {
    return c.json({ error: "Company Code and Email are required." }, 400);
  }
  const norm = (s: string) => s.trim().toLowerCase();
  const [buyers, contacts] = await Promise.all([
    loadBuyersFromKv(c.env),
    loadBuyerContactsFromKv(c.env),
  ]);
  const buyer = buyers.find(
    (b) => norm(b.company_code || "") === norm(code) || norm(b.id) === norm(code)
  );
  if (!buyer) return c.json({ error: "Buyer not found." }, 404);
  const matchedContact = contacts.find(
    (ct) => ct.buyer_id === buyer.id && norm(ct.email) === norm(email)
  );
  if (!matchedContact || matchedContact.is_active === false) {
    return c.json({ error: "Contact not found or inactive." }, 403);
  }
  const isApproved = matchedContact.portal_status === "approved";
  const session = await buildVerifiedBuyerSession(c.env, buyer, matchedContact, isApproved);
  return c.json(session);
});

// POST /api/b2b-portal/supplier/set-password — Supplier sets password & submits pending Trade activation request
b2bPortalRoutes.post("/supplier/set-password", async (c) => {
  const body = await readJsonBody(c);
  const supplierId = typeof body.supplier_id === "string" ? body.supplier_id.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";

  if (!supplierId || !email) {
    return c.json({ error: "supplier_id and email are required." }, 400);
  }
  if (password.trim().length < 4) {
    return c.json({ error: "Password must be at least 4 characters." }, 400);
  }

  const [existingSupplier, supplierContacts] = await Promise.all([
    supabaseQuery<SupplierRegistryRecord>(c.env, "supplier_registries", {
      filters: { id: supplierId },
      single: true,
    }),
    cachedTableMirror<SupplierContactRecord[]>(c.env, "supplier_contacts", async () =>
      (await supabaseQuery<SupplierContactRecord[]>(c.env, "supplier_contacts", {
        order: "created_at.desc",
        limit: 2000,
      })) || []
    ),
  ]);
  if (!existingSupplier) {
    return c.json({ error: "Supplier not found." }, 404);
  }

  const contact = supplierContacts.find(
    (ct) =>
      ct.supplier_id === supplierId &&
      ct.is_active !== false &&
      ct.email.trim().toLowerCase() === email
  );
  if (!contact) {
    return c.json({ error: "Supplier contact not found." }, 404);
  }

  const now = Date.now();
  const passwordHash = await hashPassword(password);
  const nextStatus = contact.portal_status === "approved" ? "approved" : "pending";

  await supabaseQuery<SupplierContactRecord>(c.env, "supplier_contacts", {
    method: "PATCH",
    filters: { id: contact.id, supplier_id: supplierId },
    body: {
      portal_password_hash: passwordHash,
      portal_status: nextStatus,
      portal_requested_at: now,
      updated_at: now,
    },
    single: true,
  });
  await invalidateTableCache(c.env, "supplier_contacts");

  return c.json({
    status: "verified",
    account_type: "supplier",
    portal_access_level: nextStatus === "approved" ? "approved" : "pending",
    supplier: {
      id: existingSupplier.id,
      contact_id: contact.id,
      company_code: existingSupplier.company_code,
      supplier_name: existingSupplier.supplier_name,
      contact_person: contact.contact_name || existingSupplier.contact_person || "",
      role: contact.role || "",
      email,
      phone: contact.phone || existingSupplier.phone || "",
      portal_requested_at: now,
      portal_approved_at: contact.portal_approved_at ?? undefined,
    },
  });
});

// POST /api/b2b-portal/supplier/refresh — Refresh supplier session status & profile from Supabase
b2bPortalRoutes.post("/supplier/refresh", async (c) => {
  const body = await readJsonBody(c);
  const supplierId = typeof body.supplier_id === "string" ? body.supplier_id.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!supplierId || !email) {
    return c.json({ error: "supplier_id and email are required." }, 400);
  }

  const [existingSupplier, supplierContacts] = await Promise.all([
    supabaseQuery<SupplierRegistryRecord>(c.env, "supplier_registries", {
      filters: { id: supplierId },
      single: true,
    }),
    supabaseQuery<SupplierContactRecord[]>(c.env, "supplier_contacts", {
      filters: { supplier_id: supplierId },
      order: "created_at.desc",
      limit: 500,
    }).then((r) => r || []),
  ]);
  if (!existingSupplier) {
    return c.json({ error: "Supplier not found." }, 404);
  }

  const contact = supplierContacts.find(
    (ct) => ct.is_active !== false && (ct.email || "").trim().toLowerCase() === email
  );
  if (!contact) {
    return c.json({ error: "Supplier contact not found." }, 404);
  }

  return c.json({
    status: "verified",
    account_type: "supplier",
    portal_access_level: contact.portal_status === "approved" ? "approved" : "pending",
    supplier: {
      id: existingSupplier.id,
      contact_id: contact.id,
      company_code: existingSupplier.company_code,
      supplier_name: existingSupplier.supplier_name,
      contact_person: contact.contact_name || existingSupplier.contact_person || "",
      role: contact.role || "",
      email,
      phone: contact.phone || existingSupplier.phone || "",
      portal_requested_at: contact.portal_requested_at ?? undefined,
      portal_approved_at: contact.portal_approved_at ?? undefined,
      on_consignment: Boolean(existingSupplier.on_consignment),
      consignment_buyer_ids: Array.isArray(existingSupplier.consignment_buyer_ids)
        ? existingSupplier.consignment_buyer_ids
        : [],
      consignment_outlet_ids: Array.isArray(existingSupplier.consignment_outlet_ids)
        ? existingSupplier.consignment_outlet_ids
        : [],
    },
  });
});

// POST /api/b2b-portal/request-access — Contact sets password & requests Admin approval for Phase 2
b2bPortalRoutes.post("/request-access", async (c) => {
  const body = await readJsonBody(c);
  const contactId = typeof body.contact_id === "string" ? body.contact_id.trim() : "";
  const buyerId = typeof body.buyer_id === "string" ? body.buyer_id.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";

  if (!contactId || !buyerId) {
    return c.json({ error: "contact_id and buyer_id are required." }, 400);
  }
  if (password.trim().length < 4) {
    return c.json({ error: "Password must be at least 4 characters." }, 400);
  }

  const contacts = await loadContactsFromKv(c.env);
  const existing = contacts.find((ct) => ct.id === contactId && ct.buyer_id === buyerId);
  if (!existing) {
    return c.json({ error: "Contact not found." }, 404);
  }

  const now = Date.now();
  const passwordHash = await hashPassword(password);
  const nextStatus = existing.portal_status === "approved" ? "approved" : "pending";

  await supabaseQuery<BuyerContactRecord>(c.env, "buyer_contacts", {
    method: "PATCH",
    filters: { id: contactId, buyer_id: buyerId },
    body: {
      portal_password_hash: passwordHash,
      portal_status: nextStatus,
      portal_requested_at: now,
      updated_at: now,
    },
    single: true,
  });
  await invalidateTableCache(c.env, "buyer_contacts");

  return c.json({
    portal_status: nextStatus,
    portal_requested_at: now,
  });
});

// POST /api/b2b-portal/change-password — Verify current password & update portal password
b2bPortalRoutes.post("/change-password", async (c) => {
  const body = await readJsonBody(c);
  const accountType = body.account_type === "supplier" ? "supplier" : "buyer";
  const contactId = typeof body.contact_id === "string" ? body.contact_id.trim() : "";
  const buyerId = typeof body.buyer_id === "string" ? body.buyer_id.trim() : "";
  const supplierId = typeof body.supplier_id === "string" ? body.supplier_id.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const currentPassword =
    typeof body.current_password === "string" ? body.current_password : "";
  const newPassword = typeof body.new_password === "string" ? body.new_password : "";

  if (!currentPassword) {
    return c.json({ error: "Current password is required." }, 400);
  }
  if (newPassword.trim().length < 6) {
    return c.json({ error: "New password must be at least 6 characters." }, 400);
  }

  if (accountType === "supplier") {
    if (!supplierId || (!contactId && !email)) {
      return c.json({ error: "supplier_id and contact_id or email are required." }, 400);
    }
    const supplierContacts =
      (await supabaseQuery<SupplierContactRecord[]>(c.env, "supplier_contacts", {
        filters: { supplier_id: supplierId },
        limit: 500,
      })) || [];
    const existing = supplierContacts.find(
      (ct) =>
        (contactId ? ct.id === contactId : true) &&
        (email ? (ct.email || "").trim().toLowerCase() === email : true)
    );
    if (!existing) {
      return c.json({ error: "Contact not found." }, 404);
    }
    if (!existing.portal_password_hash) {
      return c.json({ error: "No password is set for this contact." }, 400);
    }
    const ok = await verifyPassword(currentPassword, existing.portal_password_hash);
    if (!ok) {
      return c.json({ error: "Current password is incorrect." }, 400);
    }
    const now = Date.now();
    const nextHash = await hashPassword(newPassword);
    await supabaseQuery<SupplierContactRecord>(c.env, "supplier_contacts", {
      method: "PATCH",
      filters: { id: existing.id, supplier_id: supplierId },
      body: {
        portal_password_hash: nextHash,
        portal_requested_at: now,
        updated_at: now,
      },
      single: true,
    });
    await invalidateTableCache(c.env, "supplier_contacts");
    return c.json({ ok: true, password_changed_at: now });
  }

  if (!contactId || !buyerId) {
    return c.json({ error: "contact_id and buyer_id are required." }, 400);
  }

  const contacts = await loadContactsFromKv(c.env);
  const existing = contacts.find((ct) => ct.id === contactId && ct.buyer_id === buyerId);
  if (!existing) {
    return c.json({ error: "Contact not found." }, 404);
  }
  if (!existing.portal_password_hash) {
    return c.json({ error: "No password is set for this contact." }, 400);
  }

  const ok = await verifyPassword(currentPassword, existing.portal_password_hash);
  if (!ok) {
    return c.json({ error: "Current password is incorrect." }, 400);
  }

  const now = Date.now();
  const nextHash = await hashPassword(newPassword);
  await supabaseQuery<BuyerContactRecord>(c.env, "buyer_contacts", {
    method: "PATCH",
    filters: { id: contactId, buyer_id: buyerId },
    body: {
      portal_password_hash: nextHash,
      portal_requested_at: now,
      updated_at: now,
    },
    single: true,
  });
  await invalidateTableCache(c.env, "buyer_contacts");

  return c.json({
    ok: true,
    password_changed_at: now,
  });
});

// GET /api/b2b-portal/documents — Approved Buyer Portal contacts list Buyer Documents
b2bPortalRoutes.get("/documents", async (c) => {
  const buyerId = (c.req.query("buyer_id") || "").trim();
  const contactId = (c.req.query("contact_id") || "").trim();
  if (!buyerId || !contactId) {
    return c.json({ error: "buyer_id and contact_id are required." }, 400);
  }

  const contacts = await loadContactsFromKv(c.env);
  const contact = contacts.find(
    (ct) => ct.id === contactId && ct.buyer_id === buyerId && ct.is_active !== false
  );
  if (!contact || contact.portal_status !== "approved") {
    return c.json({ error: "Full portal access not approved for this contact." }, 403);
  }

  const allDocs = await loadDocumentsFromKv(c.env);
  const buyerDocs = allDocs
    .filter(
      (doc) =>
        doc.category === "buyer" &&
        (doc.buyer_id === buyerId || doc.buyer_id === "ALL")
    )
    .map((doc) => ({
      id: doc.id,
      file_name: doc.file_name,
      description: doc.description,
      file_size: doc.file_size,
      created_at: doc.created_at,
    }));

  return c.json({ documents: buyerDocs });
});

// GET /api/b2b-portal/documents/:id/file — Stream Buyer Document PDF from R2
b2bPortalRoutes.get("/documents/:id/file", async (c) => {
  const id = c.req.param("id");
  const buyerId = (c.req.query("buyer_id") || "").trim();
  const contactId = (c.req.query("contact_id") || "").trim();
  if (!buyerId || !contactId) {
    return c.json({ error: "buyer_id and contact_id are required." }, 400);
  }

  const contacts = await loadContactsFromKv(c.env);
  const contact = contacts.find(
    (ct) => ct.id === contactId && ct.buyer_id === buyerId && ct.is_active !== false
  );
  if (!contact || contact.portal_status !== "approved") {
    return c.json({ error: "Full portal access not approved." }, 403);
  }

  const allDocs = await loadDocumentsFromKv(c.env);
  const doc = allDocs.find(
    (d) =>
      d.id === id &&
      d.category === "buyer" &&
      (d.buyer_id === buyerId || d.buyer_id === "ALL")
  );
  if (!doc) {
    return c.json({ error: "Document not found." }, 404);
  }
  if (!c.env.R2_BUCKET) {
    return c.json({ error: "Storage bucket is not configured." }, 500);
  }

  const obj = await c.env.R2_BUCKET.get(doc.r2_key);
  if (!obj) {
    return c.json({ error: "PDF file not found in storage." }, 404);
  }

  const safeName = (doc.file_name || "document.pdf").replace(/["\r\n]/g, "");
  return new Response(obj.body, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${safeName}"`,
      "Cache-Control": "private, max-age=300",
    },
  });
});

// GET /api/b2b-portal/orders-history — Approved contacts view company (or scoped outlet) B2B orders
b2bPortalRoutes.get("/orders-history", async (c) => {
  const buyerId = (c.req.query("buyer_id") || "").trim();
  const contactId = (c.req.query("contact_id") || "").trim();
  if (!buyerId || !contactId) {
    return c.json({ error: "buyer_id and contact_id are required." }, 400);
  }

  const contacts = await loadContactsFromKv(c.env);
  const contact = contacts.find(
    (ct) => ct.id === contactId && ct.buyer_id === buyerId && ct.is_active !== false
  );
  if (!contact || contact.portal_status !== "approved") {
    return c.json({ error: "Full portal access not approved for this contact." }, 403);
  }

  const rawOrders =
    (await supabaseQuery<OrderRecord[]>(c.env, "orders", {
      select:
        "doc_number,po_number,channel,source,status,create_date,delivery_date,updated_at,fulfillment_status,fulfillment_type,buyer_details,order_items,ref_document,pod_details,final_invoice,issue_remark",
      filters: { channel: "B2B" },
      rawParams: [
        `buyer_details->>buyer_id=eq.${encodeURIComponent(buyerId)}`,
        "status=neq.Cancelled",
        "status=neq.Deleted",
      ],
      order: "create_date.desc",
      limit: 200,
    })) || [];

  let filteredOrders = rawOrders;
  if (contact.address_id) {
    const allAddresses = await loadAddressesFromKv(c.env);
    const scopedAddr = allAddresses.find((a) => a.id === contact.address_id);
    const scopedLocLower = (scopedAddr?.location_name || "").trim().toLowerCase();
    filteredOrders = rawOrders.filter((ord) => {
      const ordAddrId = (ord.buyer_details as Record<string, unknown> | undefined)?.address_id;
      if (typeof ordAddrId === "string" && ordAddrId === contact.address_id) return true;
      const ordLoc = String(ord.buyer_details?.location_name || "").trim().toLowerCase();
      return Boolean(scopedLocLower && ordLoc && ordLoc === scopedLocLower);
    });
  }

  const buyers = await loadBuyersFromKv(c.env);
  const buyerTerms = Number(
    buyers.find((b) => b.id === buyerId)?.payment_terms_days ?? 30
  );

  return c.json({
    orders: filteredOrders.map((o) => ({
      ...o,
      payment_terms_days: buyerTerms,
    })),
  });
});

// POST /api/b2b-portal/orders/:docNumber/buyer-grn — Submit Buyer GRN discrepancy (does NOT change INV/GDN)
b2bPortalRoutes.post("/orders/:docNumber/buyer-grn", async (c) => {
  const docNumber = c.req.param("docNumber");
  const body = await readJsonBody(c);
  const buyerId = typeof body.buyer_id === "string" ? body.buyer_id.trim() : "";
  const contactId = typeof body.contact_id === "string" ? body.contact_id.trim() : "";
  const remark = typeof body.remark === "string" ? body.remark.trim() : "";
  const rawImages = Array.isArray(body.images)
    ? body.images.map((v) => (typeof v === "string" ? v.trim() : "")).filter(Boolean)
    : [];
  const rawItems = Array.isArray(body.items) ? body.items : [];

  if (!buyerId || !contactId) {
    return c.json({ error: "buyer_id and contact_id are required." }, 400);
  }
  if (rawImages.length < 2 || rawImages.length > 10) {
    return c.json(
      { error: "Please upload between 2 and 10 images to submit a Buyer GRN." },
      400
    );
  }

  const contacts = await loadContactsFromKv(c.env);
  const contact = contacts.find(
    (ct) => ct.id === contactId && ct.buyer_id === buyerId && ct.is_active !== false
  );
  if (!contact || contact.portal_status !== "approved") {
    return c.json({ error: "Full portal access not approved." }, 403);
  }

  const existing = await supabaseQuery<OrderRecord>(c.env, "orders", {
    filters: { doc_number: docNumber },
    single: true,
  });
  if (!existing || existing.buyer_details?.buyer_id !== buyerId) {
    return c.json({ error: "Order not found." }, 404);
  }
  if (!c.env.R2_BUCKET) {
    return c.json({ error: "Storage bucket is not configured." }, 500);
  }

  const uploadedUrls: string[] = [];
  for (let i = 0; i < rawImages.length; i++) {
    const url = await uploadPickerProofToR2(
      c.env.R2_BUCKET,
      docNumber,
      rawImages[i],
      `buyer-grn-${i + 1}`
    );
    if (url) uploadedUrls.push(url);
  }
  if (uploadedUrls.length < 2) {
    return c.json({ error: "At least 2 valid proof images are required." }, 400);
  }

  const cleanItems = rawItems
    .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === "object"))
    .map((it) => ({
      sku: String(it.sku || "").trim(),
      product_name: String(it.product_name || "").trim(),
      uom: String(it.uom || "EA").trim(),
      gdn_qty: Number(it.gdn_qty || 0),
      buyer_received_qty: Number(it.buyer_received_qty || 0),
      remark: String(it.remark || "").trim(),
    }));

  const now = Date.now();
  const actor = contact.contact_name || contact.email || "Buyer";
  const buyerGrn = {
    submitted_at: now,
    submitted_by: actor,
    contact_id: contactId,
    remark,
    items: cleanItems,
    images: uploadedUrls,
    status: "Pending Review",
  };

  const nextPod = {
    ...(existing.pod_details || {}),
    buyer_grn: buyerGrn,
  };
  const nextLogs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    {
      action: "Buyer GRN Submitted",
      actionBy: actor,
      remark: `${cleanItems.filter((i) => i.buyer_received_qty !== i.gdn_qty).length} item(s) flagged${remark ? ` · ${remark}` : ""}`,
      timestamp: now,
      photoUrl: uploadedUrls[0],
    },
  ];

  const updated = await supabaseQuery<OrderRecord>(c.env, "orders", {
    method: "PATCH",
    filters: { doc_number: docNumber },
    body: {
      pod_details: nextPod,
      logs: nextLogs,
      updated_at: now,
    },
    single: true,
  });

  return c.json({ order: updated, buyer_grn: buyerGrn });
});

// POST /api/b2b-portal/outlets — Approved company-wide contacts can create outlet addresses
b2bPortalRoutes.post("/outlets", async (c) => {
  const body = await readJsonBody(c);
  const buyerId = typeof body.buyer_id === "string" ? body.buyer_id.trim() : "";
  const contactId = typeof body.contact_id === "string" ? body.contact_id.trim() : "";
  const locationName = typeof body.location_name === "string" ? body.location_name.trim() : "";
  const address = typeof body.address === "string" ? body.address.trim() : "";
  const postalCode = typeof body.postal_code === "string" ? body.postal_code.trim() : "";

  if (!buyerId || !contactId || !locationName || !address) {
    return c.json({ error: "Outlet name and address are required." }, 400);
  }

  const contacts = await loadContactsFromKv(c.env);
  const contact = contacts.find(
    (ct) => ct.id === contactId && ct.buyer_id === buyerId && ct.is_active !== false
  );
  if (!contact || contact.portal_status !== "approved") {
    return c.json({ error: "Full portal access not approved." }, 403);
  }
  if (contact.address_id) {
    return c.json({ error: "Outlet-scoped contacts cannot create new outlets." }, 403);
  }

  const now = Date.now();
  const id = await generateNextBuyerAddressId(c.env);
  const created = await supabaseQuery<BuyerAddressRecord>(c.env, "buyer_addresses", {
    method: "POST",
    body: {
      id,
      buyer_id: buyerId,
      chain_id: null,
      location_type: "Outlet",
      outlet_id: "",
      location_name: locationName,
      address_type: "delivery",
      address,
      postal_code: postalCode,
      lat_lng: "",
      is_active: true,
      created_at: now,
      updated_at: now,
    },
    single: true,
  });
  await invalidateTableCache(c.env, "buyer_addresses");
  return c.json({ address: created }, 201);
});

// PATCH /api/b2b-portal/outlets/:id — Approved contacts can update permitted outlet address
b2bPortalRoutes.patch("/outlets/:id", async (c) => {
  const id = c.req.param("id");
  const body = await readJsonBody(c);
  const buyerId = typeof body.buyer_id === "string" ? body.buyer_id.trim() : "";
  const contactId = typeof body.contact_id === "string" ? body.contact_id.trim() : "";
  const locationName = typeof body.location_name === "string" ? body.location_name.trim() : "";
  const address = typeof body.address === "string" ? body.address.trim() : "";
  const postalCode = typeof body.postal_code === "string" ? body.postal_code.trim() : "";

  if (!buyerId || !contactId || !locationName || !address) {
    return c.json({ error: "Outlet name and address are required." }, 400);
  }

  const contacts = await loadContactsFromKv(c.env);
  const contact = contacts.find(
    (ct) => ct.id === contactId && ct.buyer_id === buyerId && ct.is_active !== false
  );
  if (!contact || contact.portal_status !== "approved") {
    return c.json({ error: "Full portal access not approved." }, 403);
  }
  if (contact.address_id && contact.address_id !== id) {
    return c.json({ error: "You can only edit your assigned outlet address." }, 403);
  }

  const updated = await supabaseQuery<BuyerAddressRecord>(c.env, "buyer_addresses", {
    method: "PATCH",
    filters: { id, buyer_id: buyerId },
    body: {
      location_name: locationName,
      address,
      postal_code: postalCode,
      updated_at: Date.now(),
    },
    single: true,
  });
  if (!updated) return c.json({ error: "Outlet address not found." }, 404);
  await invalidateTableCache(c.env, "buyer_addresses");
  return c.json({ address: updated });
});

// POST /api/b2b-portal/gate/confirm — User confirms "Yes, I am from {Buyer Name}" for new email
b2bPortalRoutes.post("/gate/confirm", async (c) => {
  const body = await readJsonBody(c);
  const accountType = body.account_type === "supplier" ? "supplier" : "buyer";
  const code = typeof body.company_code === "string" ? body.company_code.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const contactName =
    typeof body.contact_name === "string" ? body.contact_name.trim() : "";
  const phone = typeof body.phone === "string" ? body.phone.trim() : "";
  const role =
    typeof body.role === "string" && body.role.trim()
      ? body.role.trim()
      : accountType === "supplier"
      ? "Supplier / Account"
      : "Buyer";

  if (!code || !email) {
    return c.json({ error: "Company Code and Email are required." }, 400);
  }

  const norm = (s: string) => s.trim().toLowerCase();

  if (accountType === "supplier") {
    const [suppliers, supplierContacts] = await Promise.all([
      supabaseQuery<SupplierRegistryRecord[]>(c.env, "supplier_registries", {
        order: "supplier_name.asc",
      }).then((r) => r || []),
      cachedTableMirror<SupplierContactRecord[]>(c.env, "supplier_contacts", async () =>
        (await supabaseQuery<SupplierContactRecord[]>(c.env, "supplier_contacts", {
          order: "created_at.desc",
          limit: 2000,
        })) || []
      ),
    ]);
    const supplier = suppliers.find(
      (s) => norm(s.company_code || "") === norm(code) || norm(s.id) === norm(code)
    );
    if (!supplier) {
      return c.json({ error: "Company Code not found." }, 404);
    }

    let contact = supplierContacts.find(
      (ct) => ct.supplier_id === supplier.id && norm(ct.email || "") === email
    );

    if (!contact) {
      const now = Date.now();
      contact = (await supabaseQuery<SupplierContactRecord>(c.env, "supplier_contacts", {
        method: "POST",
        body: {
          id: `SCON-${now}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
          supplier_id: supplier.id,
          address_id: null,
          contact_name: contactName || email.split("@")[0] || "Supplier Contact",
          role,
          description: "Added via Trade Portal Gate",
          phone,
          email,
          is_active: true,
          portal_status: "none",
          portal_password_hash: "",
          created_at: now,
          updated_at: now,
        },
        single: true,
      })) as SupplierContactRecord;
      await invalidateTableCache(c.env, "supplier_contacts");
    }

    if (contact.portal_password_hash) {
      return c.json({
        status: "password_required",
        account_type: "supplier",
        supplier_id: supplier.id,
        supplier_name: supplier.supplier_name,
        company_code: supplier.company_code,
        email,
        contact_name: contact.contact_name || supplier.supplier_name,
      });
    }

    return c.json({
      status: "supplier_set_password",
      account_type: "supplier",
      supplier_id: supplier.id,
      supplier_name: supplier.supplier_name,
      company_code: supplier.company_code,
      email,
    });
  }

  const buyers = await loadBuyersFromKv(c.env);
  const buyer = buyers.find(
    (b) => norm(b.company_code) === norm(code) || norm(b.id) === norm(code)
  );
  if (!buyer) {
    return c.json({ error: "Company Code not found." }, 404);
  }

  const contacts = await loadContactsFromKv(c.env);
  let contact = contacts.find(
    (ct) => ct.buyer_id === buyer.id && norm(ct.email) === email
  );

  if (!contact) {
    const now = Date.now();
    contact = (await supabaseQuery<BuyerContactRecord>(c.env, "buyer_contacts", {
      method: "POST",
      body: {
        id: `BCON-${now}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
        buyer_id: buyer.id,
        address_id: null,
        contact_name: contactName || email.split("@")[0] || "Portal Contact",
        role,
        description: "Added via B2B Portal Gate",
        phone,
        email,
        is_active: true,
        created_at: now,
        updated_at: now,
      },
      single: true,
    })) as BuyerContactRecord;
    await invalidateTableCache(c.env, "buyer_contacts");
  }

  const session = await buildVerifiedBuyerSession(c.env, buyer, contact);
  return c.json(session);
});

// PATCH /api/b2b-portal/account — Update verified buyer or supplier contact's name, phone, and role
b2bPortalRoutes.patch("/account", async (c) => {
  const body = await readJsonBody(c);
  const accountType = body.account_type === "supplier" ? "supplier" : "buyer";
  const contactId = typeof body.contact_id === "string" ? body.contact_id.trim() : "";
  const buyerId = typeof body.buyer_id === "string" ? body.buyer_id.trim() : "";
  const supplierId = typeof body.supplier_id === "string" ? body.supplier_id.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const contactName =
    typeof body.contact_name === "string" ? body.contact_name.trim() : "";
  const phone = typeof body.phone === "string" ? body.phone.trim() : "";
  const role = typeof body.role === "string" ? body.role.trim() : "";

  if (!contactName) {
    return c.json({ error: "Name is required." }, 400);
  }

  if (accountType === "supplier") {
    if (!supplierId || (!contactId && !email)) {
      return c.json({ error: "Supplier ID and Contact ID or Email are required." }, 400);
    }
    const supplierContacts =
      (await supabaseQuery<SupplierContactRecord[]>(c.env, "supplier_contacts", {
        filters: { supplier_id: supplierId },
        limit: 500,
      })) || [];
    const existing = supplierContacts.find(
      (ct) =>
        ct.is_active !== false &&
        (contactId ? ct.id === contactId : true) &&
        (email ? (ct.email || "").trim().toLowerCase() === email : true)
    );
    if (!existing) {
      return c.json({ error: "Supplier contact not found." }, 404);
    }
    const updated = (await supabaseQuery<SupplierContactRecord>(c.env, "supplier_contacts", {
      method: "PATCH",
      filters: { id: existing.id },
      body: {
        contact_name: contactName,
        phone,
        role,
        updated_at: Date.now(),
      },
      single: true,
    })) as SupplierContactRecord;
    await invalidateTableCache(c.env, "supplier_contacts");
    return c.json({ contact: updated });
  }

  if (!contactId || !buyerId) {
    return c.json({ error: "Contact ID and Buyer ID are required." }, 400);
  }

  const contacts = await loadContactsFromKv(c.env);
  const existing = contacts.find(
    (ct) => ct.id === contactId && ct.buyer_id === buyerId && ct.is_active !== false
  );
  if (!existing) {
    return c.json({ error: "Account contact not found." }, 404);
  }

  const updated = (await supabaseQuery<BuyerContactRecord>(c.env, "buyer_contacts", {
    method: "PATCH",
    filters: { id: contactId },
    body: {
      contact_name: contactName,
      phone,
      role,
      updated_at: Date.now(),
    },
    single: true,
  })) as BuyerContactRecord;

  await invalidateTableCache(c.env, "buyer_contacts");
  return c.json({ contact: updated });
});

async function loadPortalSettingsFromKv(env: AppEnv["Bindings"]): Promise<{
  id: string;
  notification_emails: string[];
  updated_by: string;
  updated_at: number;
}> {
  const rows = await cachedTableMirror<
    Array<{
      id: string;
      notification_emails?: string[];
      updated_by?: string;
      updated_at?: number;
    }>
  >(env, "b2b_portal_settings", async () => {
    return (
      (await supabaseQuery<
        Array<{
          id: string;
          notification_emails?: string[];
          updated_by?: string;
          updated_at?: number;
        }>
      >(env, "b2b_portal_settings", { filters: { id: "default" }, limit: 1 })) || []
    );
  });
  const row = rows[0];
  const raw = Array.isArray(row?.notification_emails)
    ? row.notification_emails
    : ["sales@hsg-global.com", "", "", ""];
  const padded = [0, 1, 2, 3].map((i) => String(raw[i] || "").trim());
  return {
    id: row?.id || "default",
    notification_emails: padded,
    updated_by: row?.updated_by || "",
    updated_at: Number(row?.updated_at || 0),
  };
}

function escapeHtml(val: string): string {
  return val
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildSimpleOrderEmailHtml(params: {
  title: string;
  subtitle: string;
  rows: Array<{ label: string; value: string }>;
  footerNote: string;
}): string {
  const rowHtml = params.rows
    .filter((r) => r.value)
    .map(
      (r) => `
      <tr>
        <td style="padding:8px 0;font-size:13px;color:#64748b;width:150px;vertical-align:top;border-bottom:1px solid #f1f5f9;">${escapeHtml(r.label)}</td>
        <td style="padding:8px 0;font-size:13px;color:#0f172a;font-weight:600;vertical-align:top;border-bottom:1px solid #f1f5f9;">${escapeHtml(r.value)}</td>
      </tr>`
    )
    .join("");

  return `
  <div style="font-family:Arial,Helvetica,sans-serif;background:#f8fafc;padding:24px;">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:10px;overflow:hidden;">
      <div style="background:#1c2818;color:#ffffff;padding:18px 22px;">
        <div style="font-size:11px;letter-spacing:1.2px;text-transform:uppercase;opacity:0.8;">HSG Global Pte Ltd</div>
        <div style="font-size:18px;font-weight:700;margin-top:4px;">${escapeHtml(params.title)}</div>
      </div>
      <div style="padding:20px 22px;">
        <p style="margin:0 0 14px;font-size:13.5px;color:#334155;line-height:1.5;">${escapeHtml(params.subtitle)}</p>
        <table style="width:100%;border-collapse:collapse;">
          ${rowHtml}
        </table>
        <p style="margin:18px 0 0;font-size:12.5px;color:#64748b;line-height:1.5;">${escapeHtml(params.footerNote)}</p>
      </div>
    </div>
  </div>`.trim();
}

async function sendPortalNotificationEmail(
  env: AppEnv["Bindings"],
  recipients: string[],
  subject: string,
  textBody: string,
  replyTo?: string,
  htmlBody?: string
): Promise<boolean> {
  const cleanRecipients = recipients.map((e) => e.trim()).filter((e) => e.includes("@"));
  if (cleanRecipients.length === 0) return false;

  // Check env.RESEND_API_KEY first, then fallback to Resend_API in setting_api
  try {
    let resendKey = String(env.RESEND_API_KEY || "").trim();
    if (!resendKey) {
      const apiRows = await supabaseQuery<Array<Record<string, unknown>>>(env, "setting_api", {
        filters: { id: "Resend_API" },
      });
      resendKey = apiRows?.[0] ? String(apiRows[0].key || apiRows[0].Key || "").trim() : "";
    }
    if (resendKey) {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: "HSG Global B2B <no-reply@hsgglobal.sg>",
          to: cleanRecipients,
          ...(replyTo ? { reply_to: replyTo } : {}),
          subject,
          text: textBody,
          ...(htmlBody ? { html: htmlBody } : {}),
        }),
      });
      if (res.ok) return true;
    }
  } catch {
    // Non-fatal; fallback below
  }

  // MailChannels fallback (works on Cloudflare Workers when domain SPF is configured)
  try {
    const res = await fetch("https://api.mailchannels.net/tx/v1/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        personalizations: [
          {
            to: cleanRecipients.map((email) => ({ email })),
          },
        ],
        from: { email: "noreply@hsg-global.com", name: "HSG Global B2B Portal" },
        ...(replyTo ? { reply_to: { email: replyTo } } : {}),
        subject,
        content: [{ type: "text/plain", value: textBody }],
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

// GET /api/b2b-portal/settings — Read 4 notification email slots
b2bPortalRoutes.get("/settings", async (c) => {
  const settings = await loadPortalSettingsFromKv(c.env);
  return c.json({ settings });
});

// PATCH /api/b2b-portal/settings — Update 4 notification email slots
b2bPortalRoutes.patch("/settings", async (c) => {
  const body = await readJsonBody(c);
  const raw = Array.isArray(body.notification_emails) ? body.notification_emails : [];
  const padded = [0, 1, 2, 3].map((i) => String(raw[i] || "").trim().toLowerCase());
  const updatedBy =
    typeof body.updated_by === "string" && body.updated_by.trim()
      ? body.updated_by.trim()
      : "Admin";
  const now = Date.now();

  const updated = await supabaseQuery<Record<string, unknown>>(
    c.env,
    "b2b_portal_settings",
    {
      method: "PATCH",
      filters: { id: "default" },
      body: {
        notification_emails: padded,
        updated_by: updatedBy,
        updated_at: now,
      },
      single: true,
    }
  );
  await invalidateTableCache(c.env, "b2b_portal_settings");
  return c.json({ settings: updated });
});

async function nextOrderDocNumber(env: AppEnv["Bindings"]): Promise<string> {
  return generateRunningDocNumber(env);
}

// POST /api/b2b-portal/orders — Submit B2B Order or Quote directly into public.orders (doc_number only, no PO)
b2bPortalRoutes.post("/orders", async (c) => {
  const body = await readJsonBody(c);
  const mode =
    body.mode === "inquiry" || body.mode === "quote" ? "inquiry" : "order";
  const buyerId = typeof body.buyer_id === "string" ? body.buyer_id.trim() : "";
  const addressId = typeof body.address_id === "string" ? body.address_id.trim() : "";
  const contactName = typeof body.contact_name === "string" ? body.contact_name.trim() : "";
  const contactEmail = typeof body.contact_email === "string" ? body.contact_email.trim() : "";
  const contactPhone = typeof body.contact_phone === "string" ? body.contact_phone.trim() : "";
  const contactRole = typeof body.contact_role === "string" ? body.contact_role.trim() : "";
  const remark = typeof body.remark === "string" ? body.remark.trim() : "";
  const deliveryDateMs =
    typeof body.delivery_date === "number" && Number.isFinite(body.delivery_date)
      ? body.delivery_date
      : Date.now() + 2 * 86400_000;

  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (rawItems.length === 0) {
    return c.json({ error: "At least 1 item is required." }, 400);
  }

  const [buyers, addresses, chains, portalSettings] = await Promise.all([
    loadBuyersFromKv(c.env),
    loadAddressesFromKv(c.env),
    loadChainsFromKv(c.env),
    loadPortalSettingsFromKv(c.env),
  ]);

  const buyer = buyers.find((b) => b.id === buyerId);
  const addr = addresses.find((a) => a.id === addressId);
  const chain = addr?.chain_id ? chains.find((ch) => ch.id === addr.chain_id) : undefined;
  const buyerName =
    buyer?.buyer_name ||
    (typeof body.buyer_name === "string" ? body.buyer_name.trim() : "B2B Visitor");
  const chainName =
    chain?.chain_name ||
    (typeof body.chain_name === "string" ? body.chain_name.trim() : "");
  const locationName =
    addr?.location_name ||
    (typeof body.location_name === "string" ? body.location_name.trim() : "");
  const deliveryAddress =
    addr?.address ||
    (typeof body.delivery_address === "string" ? body.delivery_address.trim() : "");
  const postalCode =
    addr?.postal_code ||
    (typeof body.postal_code === "string" ? body.postal_code.trim() : "");

  const recipients = portalSettings.notification_emails.filter((e) => e.includes("@"));
  if (recipients.length === 0) recipients.push("sales@hsg-global.com");

  // INQUIRY MODE: Do NOT create any paper/PDF or row in public.orders — email sales notification only (no qty)
  if (mode === "inquiry") {
    const itemLines = rawItems
      .map((raw, idx) => {
        const it = raw as Record<string, unknown>;
        return `${idx + 1}. [${String(it.sku || "-")}] ${String(it.product_name || "-")} (${String(it.uom || "CTN")})`;
      })
      .join("\n");

    const textBody = [
      "New B2B Product Inquiry",
      "",
      `Buyer / Company: ${buyerName}`,
      locationName ? `Outlet: ${locationName}` : "",
      deliveryAddress ? `Address: ${deliveryAddress} ${postalCode}`.trim() : "",
      `Contact: ${contactName || "-"} (${contactRole || "Visitor"})`,
      `Email: ${contactEmail || "-"}`,
      `Phone: ${contactPhone || "-"}`,
      remark ? `Inquiry / Questions: ${remark}` : "",
      "",
      "Inquired Products:",
      itemLines,
    ]
      .filter(Boolean)
      .join("\n");

    const emailSent = await sendPortalNotificationEmail(
      c.env,
      recipients,
      `[B2B Product Inquiry] ${buyerName}${contactEmail ? ` — ${contactEmail}` : ""}`,
      textBody,
      contactEmail || undefined
    );

    return c.json(
      {
        mode: "inquiry",
        sent_to: recipients,
        email_sent: emailSent,
      },
      200
    );
  }

  const docNumber = await nextOrderDocNumber(c.env);
  const now = Date.now();

  const poItems = rawItems.map((raw) => {
    const it = raw as Record<string, unknown>;
    const qty = Math.max(1, Number(it.qty || 1));
    const packing = Math.max(1, Number(it.packing || 1));
    const unitPrice = Number(it.unit_price || 0);
    return {
      sku: String(it.sku || "").trim(),
      buyer_sku: String(it.buyer_sku || "").trim(),
      product_name: String(it.product_name || "").trim(),
      uom: String(it.uom || "EA").trim(),
      packing,
      qty,
      unit_price: unitPrice,
      remark: remark || undefined,
    };
  });

  const subtotal = poItems.reduce(
    (s, it) => s + Number(it.qty || 0) * Number(it.unit_price || 0),
    0
  );

  const created = await supabaseQuery<Record<string, unknown>>(c.env, "orders", {
    method: "POST",
    body: {
      doc_number: docNumber,
      po_number: docNumber, // Direct B2B portal order uses doc_number as PO number too
      channel: "B2B",
      source: "direct",
      status: "Pending",
      create_date: now,
      delivery_date: deliveryDateMs,
      lat_lng: addr?.lat_lng ? String(addr.lat_lng).trim() : "",
      buyer_details: {
        buyer_id: buyer?.id || buyerId || "",
        address_id: addr?.id || addressId || "",
        buyer_name: buyerName,
        chain_name: chainName,
        location_name: locationName,
        delivery_address: deliveryAddress,
        postal_code: postalCode,
        contact_name: contactName,
        contact_email: contactEmail,
        contact_phone: contactPhone,
        contact_role: contactRole,
      },
      order_items: {
        po_items: poItems,
        do_items: poItems,
        gdn_items: [],
      },
      ref_document: {
        deliver_method: "Company Delivery",
        portal_mode: "order",
      },
      final_invoice: {},
      logs: [
        {
          action: "B2B Order Submitted",
          actionBy: contactName || contactEmail || "B2B Portal",
          remark: `${docNumber}${remark ? ` · ${remark}` : ""}`,
          timestamp: now,
        },
      ],
      issue_remark: "",
      created_by: contactName || contactEmail || "B2B Portal",
      updated_at: now,
    },
    single: true,
  });

  const deliveryDateFormatted = new Date(deliveryDateMs).toLocaleDateString("en-SG", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });

  // 1. Admin Template Email (to General Settings notification emails)
  const adminRows = [
    { label: "Order Reference", value: docNumber },
    { label: "Buyer", value: buyerName },
    { label: "Outlet", value: locationName || "-" },
    { label: "Contact", value: `${contactName || "-"} (${contactEmail || "-"})` },
    { label: "Delivery Date", value: deliveryDateFormatted },
    { label: "Total Items", value: String(poItems.length) },
    { label: "Total Amount", value: `$${subtotal.toFixed(2)}` },
    ...(remark ? [{ label: "Remark", value: remark }] : []),
  ];
  const adminText = [
    "A new B2B order has been submitted and received in OrbitPanel.",
    "",
    ...adminRows.map((r) => `${r.label}: ${r.value}`),
    "",
    "Please open OrbitPanel > B2B Orders to view full details and process this order.",
  ].join("\n");
  const adminHtml = buildSimpleOrderEmailHtml({
    title: "New B2B Order Submitted",
    subtitle: "A new B2B order has been submitted and received in OrbitPanel.",
    rows: adminRows,
    footerNote: "Please open OrbitPanel > B2B Orders to view full details and process this order.",
  });

  void sendPortalNotificationEmail(
    c.env,
    recipients,
    `[New B2B Order ${docNumber}] ${buyerName}`,
    adminText,
    contactEmail || undefined,
    adminHtml
  );

  // 2. Buyer Template Email (confirmation to buyer's contactEmail)
  const salesContactEmail = recipients[0] || "sales@hsg-global.com";
  if (contactEmail && contactEmail.includes("@")) {
    const buyerRows = [
      { label: "Order Reference", value: docNumber },
      { label: "Company", value: buyerName },
      { label: "Outlet", value: locationName || "-" },
      { label: "Requested Delivery", value: deliveryDateFormatted },
      { label: "Total Items", value: String(poItems.length) },
      { label: "Total Amount", value: `$${subtotal.toFixed(2)}` },
    ];
    const buyerFooter = `This is an automated no-reply email. If you need any changes, please contact ${salesContactEmail}.`;
    const buyerText = [
      `Dear ${contactName || buyerName},`,
      "",
      "Thank you for your order with HSG Global Pte Ltd. We have received your order and our team is processing it.",
      "",
      ...buyerRows.map((r) => `${r.label}: ${r.value}`),
      "",
      buyerFooter,
    ].join("\n");
    const buyerHtml = buildSimpleOrderEmailHtml({
      title: "Order Received",
      subtitle: `Dear ${contactName || buyerName}, thank you for your order with HSG Global Pte Ltd. We have received your order and our team is processing it.`,
      rows: buyerRows,
      footerNote: buyerFooter,
    });

    void sendPortalNotificationEmail(
      c.env,
      [contactEmail],
      `[Order Received - ${docNumber}] HSG Global Pte Ltd`,
      buyerText,
      undefined,
      buyerHtml
    );
  }

  return c.json({ order: created, doc_number: docNumber, mode: "order" }, 201);
});

// POST /api/b2b-portal/test-email — Send sample Admin & Buyer order email templates
b2bPortalRoutes.post("/test-email", async (c) => {
  const body = await readJsonBody(c);
  const to = typeof body.to === "string" ? body.to.trim() : "";
  if (!to || !to.includes("@")) {
    return c.json({ error: "Valid 'to' email is required." }, 400);
  }

  const sampleDoc = "O20261208001";
  const sampleBuyer = "NTUC FAIRPRICE CO-OPERATIVE LIMITED";
  const sampleOutlet = "304 BUKIT BATOK MRT";
  const sampleContact = "Anas Nazean";
  const sampleDelivery = "10/12/2026";
  const sampleTotal = "$712.80";

  const adminRows = [
    { label: "Order Reference", value: sampleDoc },
    { label: "Buyer", value: sampleBuyer },
    { label: "Outlet", value: sampleOutlet },
    { label: "Contact", value: `${sampleContact} (${to})` },
    { label: "Delivery Date", value: sampleDelivery },
    { label: "Total Items", value: "4" },
    { label: "Total Amount", value: sampleTotal },
  ];
  const adminSent = await sendPortalNotificationEmail(
    c.env,
    [to],
    `[TEST Admin] [New B2B Order ${sampleDoc}] ${sampleBuyer}`,
    `A new B2B order has been submitted and received in OrbitPanel.\n\n${adminRows
      .map((r) => `${r.label}: ${r.value}`)
      .join("\n")}\n\nPlease open OrbitPanel > B2B Orders to view full details and process this order.`,
    to,
    buildSimpleOrderEmailHtml({
      title: "New B2B Order Submitted",
      subtitle: "A new B2B order has been submitted and received in OrbitPanel.",
      rows: adminRows,
      footerNote: "Please open OrbitPanel > B2B Orders to view full details and process this order.",
    })
  );

  const portalSettings = await loadPortalSettingsFromKv(c.env);
  const salesContactEmail =
    portalSettings.notification_emails.find((e) => e && e.includes("@")) ||
    "sales@hsg-global.com";
  const buyerFooter = `This is an automated no-reply email. If you need any changes, please contact ${salesContactEmail}.`;

  const buyerRows = [
    { label: "Order Reference", value: sampleDoc },
    { label: "Company", value: sampleBuyer },
    { label: "Outlet", value: sampleOutlet },
    { label: "Requested Delivery", value: sampleDelivery },
    { label: "Total Items", value: "4" },
    { label: "Total Amount", value: sampleTotal },
  ];
  const buyerSent = await sendPortalNotificationEmail(
    c.env,
    [to],
    `[TEST Buyer] [Order Received - ${sampleDoc}] HSG Global Pte Ltd`,
    `Dear ${sampleContact},\n\nThank you for your order with HSG Global Pte Ltd. We have received your order and our team is processing it.\n\n${buyerRows
      .map((r) => `${r.label}: ${r.value}`)
      .join("\n")}\n\n${buyerFooter}`,
    undefined,
    buildSimpleOrderEmailHtml({
      title: "Order Received",
      subtitle: `Dear ${sampleContact}, thank you for your order with HSG Global Pte Ltd. We have received your order and our team is processing it.`,
      rows: buyerRows,
      footerNote: buyerFooter,
    })
  );

  return c.json({ to, admin_sent: adminSent, buyer_sent: buyerSent });
});
