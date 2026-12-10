import { Hono } from "hono";
import {
  cachedTableMirror,
  invalidateTableCache,
  supabaseQuery,
} from "../lib/supabase";
import type { AppEnv } from "./users";
import { resolveSessionAccount } from "./auth";

export type DocumentCategory = "company" | "personal" | "buyer" | "supplier";

export interface DocumentRecord {
  id: string;
  category: DocumentCategory;
  file_name: string;
  description: string;
  physical_location?: string;
  buyer_id: string | null;
  supplier_id: string | null;
  staff_name: string | null;
  allowed_roles: string[];
  allowed_user_ids: string[];
  r2_key: string;
  file_size: number;
  uploaded_by: string;
  created_at: number;
  updated_at: number;
}

const VALID_CATEGORIES = new Set<DocumentCategory>([
  "company",
  "personal",
  "buyer",
  "supplier",
]);

const MAX_PDF_BYTES = 25 * 1024 * 1024; // 25 MB

export async function loadDocumentsFromKv(
  env: AppEnv["Bindings"]
): Promise<DocumentRecord[]> {
  return cachedTableMirror<DocumentRecord[]>(env, "documents", async () => {
    return (
      (await supabaseQuery<DocumentRecord[]>(env, "documents", {
        order: "created_at.desc",
        limit: 5000,
      })) || []
    );
  });
}

function parseJsonStringArray(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((v) => String(v || "").trim()).filter(Boolean);
  }
  if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((v) => String(v || "").trim()).filter(Boolean);
      }
    } catch {
      return raw
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean);
    }
  }
  return [];
}

function canAccountAccessDocument(
  account: { id: string; role: string } | null,
  doc: DocumentRecord
): boolean {
  if (!account) return false;
  if (account.role === "Director" || account.role === "Administrator") {
    return true;
  }
  const roles = Array.isArray(doc.allowed_roles) ? doc.allowed_roles : [];
  const userIds = Array.isArray(doc.allowed_user_ids)
    ? doc.allowed_user_ids
    : [];
  if (roles.length === 0 && userIds.length === 0) {
    return true;
  }
  if (roles.includes(account.role)) return true;
  if (userIds.includes(account.id)) return true;
  return false;
}

export const documentsRoutes = new Hono<AppEnv>();

// GET /api/documents?category=company|personal|buyer|supplier
documentsRoutes.get("/", async (c) => {
  const account = await resolveSessionAccount(
    c.env,
    c.req.header("Authorization")
  );
  if (!account) {
    return c.json({ error: "Unauthorized." }, 401);
  }

  const rawCategory = (c.req.query("category") || "").trim().toLowerCase();
  const all = await loadDocumentsFromKv(c.env);
  const filtered = all.filter((doc) => {
    if (
      rawCategory &&
      VALID_CATEGORIES.has(rawCategory as DocumentCategory) &&
      doc.category !== rawCategory
    ) {
      return false;
    }
    return canAccountAccessDocument(account, doc);
  });

  return c.json({ documents: filtered });
});

// POST /api/documents (multipart/form-data)
documentsRoutes.post("/", async (c) => {
  const account = await resolveSessionAccount(
    c.env,
    c.req.header("Authorization")
  );
  if (!account) {
    return c.json({ error: "Unauthorized." }, 401);
  }
  if (!c.env.R2_BUCKET) {
    return c.json({ error: "R2 storage bucket is not configured." }, 500);
  }

  const form = await c.req.formData();
  const rawFile = form.get("file") as unknown;
  if (!rawFile || typeof rawFile === "string" || typeof (rawFile as { arrayBuffer?: unknown }).arrayBuffer !== "function") {
    return c.json({ error: "PDF file is required." }, 400);
  }
  const fileEntry = rawFile as {
    name: string;
    type: string;
    size: number;
    arrayBuffer: () => Promise<ArrayBuffer>;
  };
  const isPdf =
    fileEntry.type === "application/pdf" ||
    fileEntry.name.toLowerCase().endsWith(".pdf");
  if (!isPdf) {
    return c.json({ error: "Only PDF files are allowed." }, 400);
  }
  if (fileEntry.size <= 0 || fileEntry.size > MAX_PDF_BYTES) {
    return c.json(
      { error: "PDF file must be between 1 byte and 25 MB." },
      400
    );
  }

  const category = String(form.get("category") || "")
    .trim()
    .toLowerCase() as DocumentCategory;
  if (!VALID_CATEGORIES.has(category)) {
    return c.json({ error: "Invalid document category." }, 400);
  }

  const rawFileName = String(form.get("file_name") || "").trim();
  const fileName = rawFileName || fileEntry.name || "Document.pdf";
  const description = String(form.get("description") || "").trim();
  if (!description) {
    return c.json({ error: "Description is required." }, 400);
  }

  const buyerId = String(form.get("buyer_id") || "").trim() || null;
  const supplierId = String(form.get("supplier_id") || "").trim() || null;
  const staffName = String(form.get("staff_name") || "").trim() || null;
  const physicalLocation = String(form.get("physical_location") || "").trim();
  const allowedRoles = parseJsonStringArray(form.get("allowed_roles"));
  const allowedUserIds = parseJsonStringArray(form.get("allowed_user_ids"));

  const now = Date.now();
  const id = `doc-${now}-${Math.random().toString(36).slice(2, 7)}`;
  const r2Key = `documents/${category}/${id}.pdf`;

  const buf = await fileEntry.arrayBuffer();
  await c.env.R2_BUCKET.put(r2Key, buf, {
    httpMetadata: {
      contentType: "application/pdf",
    },
  });

  const created = await supabaseQuery<DocumentRecord>(c.env, "documents", {
    method: "POST",
    body: {
      id,
      category,
      file_name: fileName,
      description,
      physical_location: physicalLocation,
      buyer_id: buyerId,
      supplier_id: supplierId,
      staff_name: staffName,
      allowed_roles: allowedRoles,
      allowed_user_ids: allowedUserIds,
      r2_key: r2Key,
      file_size: fileEntry.size,
      uploaded_by: account.name || account.email || account.id,
      created_at: now,
      updated_at: now,
    },
    single: true,
  });

  await invalidateTableCache(c.env, "documents");
  return c.json({ document: created });
});

// PATCH /api/documents/:id
documentsRoutes.patch("/:id", async (c) => {
  const account = await resolveSessionAccount(
    c.env,
    c.req.header("Authorization")
  );
  if (!account) {
    return c.json({ error: "Unauthorized." }, 401);
  }
  const id = c.req.param("id");
  const all = await loadDocumentsFromKv(c.env);
  const existing = all.find((d) => d.id === id);
  if (!existing) {
    return c.json({ error: "Document not found." }, 404);
  }
  if (!canAccountAccessDocument(account, existing)) {
    return c.json({ error: "Forbidden." }, 403);
  }

  let body: Record<string, unknown> = {};
  try {
    body = await c.req.json<Record<string, unknown>>();
  } catch {
    body = {};
  }

  const patch: Record<string, unknown> = { updated_at: Date.now() };
  if (typeof body.file_name === "string" && body.file_name.trim()) {
    patch.file_name = body.file_name.trim();
  }
  if (typeof body.description === "string") {
    patch.description = body.description.trim();
  }
  if (typeof body.physical_location === "string") {
    patch.physical_location = body.physical_location.trim();
  }
  if (body.buyer_id !== undefined) {
    patch.buyer_id =
      typeof body.buyer_id === "string" && body.buyer_id.trim()
        ? body.buyer_id.trim()
        : null;
  }
  if (body.supplier_id !== undefined) {
    patch.supplier_id =
      typeof body.supplier_id === "string" && body.supplier_id.trim()
        ? body.supplier_id.trim()
        : null;
  }
  if (body.staff_name !== undefined) {
    patch.staff_name =
      typeof body.staff_name === "string" && body.staff_name.trim()
        ? body.staff_name.trim()
        : null;
  }
  if (body.allowed_roles !== undefined) {
    patch.allowed_roles = parseJsonStringArray(body.allowed_roles);
  }
  if (body.allowed_user_ids !== undefined) {
    patch.allowed_user_ids = parseJsonStringArray(body.allowed_user_ids);
  }

  const updated = await supabaseQuery<DocumentRecord>(c.env, "documents", {
    method: "PATCH",
    filters: { id },
    body: patch,
    single: true,
  });

  await invalidateTableCache(c.env, "documents");
  return c.json({ document: updated });
});

// DELETE /api/documents/:id
documentsRoutes.delete("/:id", async (c) => {
  const account = await resolveSessionAccount(
    c.env,
    c.req.header("Authorization")
  );
  if (!account) {
    return c.json({ error: "Unauthorized." }, 401);
  }
  const id = c.req.param("id");
  const all = await loadDocumentsFromKv(c.env);
  const existing = all.find((d) => d.id === id);
  if (!existing) {
    return c.json({ error: "Document not found." }, 404);
  }
  if (!canAccountAccessDocument(account, existing)) {
    return c.json({ error: "Forbidden." }, 403);
  }

  if (c.env.R2_BUCKET && existing.r2_key) {
    try {
      await c.env.R2_BUCKET.delete(existing.r2_key);
    } catch {
      // Ignore missing R2 object
    }
  }

  await supabaseQuery(c.env, "documents", {
    method: "DELETE",
    filters: { id },
  });

  await invalidateTableCache(c.env, "documents");
  return c.json({ ok: true });
});

// GET /api/documents/:id/file
documentsRoutes.get("/:id/file", async (c) => {
  const queryToken = (c.req.query("token") || "").trim();
  const authHeader =
    c.req.header("Authorization") ||
    (queryToken ? `Bearer ${queryToken}` : undefined);
  const account = await resolveSessionAccount(c.env, authHeader);
  if (!account) {
    return c.json({ error: "Unauthorized." }, 401);
  }

  const id = c.req.param("id");
  const all = await loadDocumentsFromKv(c.env);
  const existing = all.find((d) => d.id === id);
  if (!existing) {
    return c.json({ error: "Document not found." }, 404);
  }
  if (!canAccountAccessDocument(account, existing)) {
    return c.json({ error: "Forbidden." }, 403);
  }
  if (!c.env.R2_BUCKET) {
    return c.json({ error: "R2 storage bucket is not configured." }, 500);
  }

  const obj = await c.env.R2_BUCKET.get(existing.r2_key);
  if (!obj) {
    return c.json({ error: "PDF file not found in storage." }, 404);
  }

  const safeName = (existing.file_name || "document.pdf").replace(/["\r\n]/g, "");
  return new Response(obj.body, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${safeName}"`,
      "Cache-Control": "private, max-age=300",
    },
  });
});
