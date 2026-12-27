import { Hono } from "hono";
import {
  cachedTableMirror,
  invalidateTableCache,
  supabaseQuery,
} from "../lib/supabase";
import type { AppEnv } from "./users";
import { resolveSessionAccount } from "./auth";

export type DocumentCategory =
  | "my_document"
  | "company"
  | "personal"
  | "buyer"
  | "supplier";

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
  is_locked?: boolean;
  file_hash?: string;
  doc_number?: string;
  created_at: number;
  updated_at: number;
}

const VALID_CATEGORIES = new Set<DocumentCategory>([
  "my_document",
  "company",
  "personal",
  "buyer",
  "supplier",
]);

const MAX_FILE_BYTES = 500 * 1024 * 1024; // 500 MB (multipart for >20 MB)

const ALLOWED_EXTENSIONS = new Set([
  "pdf",
  "doc",
  "docx",
  "xls",
  "xlsx",
  "csv",
  "ppt",
  "pptx",
  "txt",
  "png",
  "jpg",
  "jpeg",
  "webp",
]);

function inferContentType(ext: string, fallbackType?: string): string {
  switch (ext) {
    case "pdf":
      return "application/pdf";
    case "doc":
      return "application/msword";
    case "docx":
      return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    case "xls":
      return "application/vnd.ms-excel";
    case "xlsx":
      return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    case "csv":
      return "text/csv";
    case "ppt":
      return "application/vnd.ms-powerpoint";
    case "pptx":
      return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
    case "txt":
      return "text/plain; charset=utf-8";
    case "png":
      return "image/png";
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "webp":
      return "image/webp";
    default:
      return fallbackType || "application/octet-stream";
  }
}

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
  account: { id: string; role: string; name?: string; email?: string } | null,
  doc: DocumentRecord
): boolean {
  if (!account) return false;
  const userIds = Array.isArray(doc.allowed_user_ids)
    ? doc.allowed_user_ids
    : [];
  // My Document is strictly private to its owner — never shared with other users or admins
  if (doc.category === "my_document") {
    if (userIds.includes(account.id)) return true;
    const ownerLabel = account.name || account.email || account.id;
    return Boolean(ownerLabel && doc.uploaded_by === ownerLabel && userIds.length === 0);
  }
  if (account.role === "Director" || account.role === "Administrator") {
    return true;
  }
  const roles = Array.isArray(doc.allowed_roles) ? doc.allowed_roles : [];
  if (roles.includes(account.role)) return true;
  if (userIds.includes(account.id)) return true;
  return false;
}

export const documentsRoutes = new Hono<AppEnv>();

function formatDocRunningNumber(n: number): string {
  return `DOC-${String(Math.max(1, Math.trunc(n))).padStart(4, "0")}`;
}

// GET /api/documents/letterhead/next-number — Peek next DOC running number without incrementing
documentsRoutes.get("/letterhead/next-number", async (c) => {
  const account = await resolveSessionAccount(
    c.env,
    c.req.header("Authorization")
  );
  if (!account) {
    return c.json({ error: "Unauthorized." }, 401);
  }
  const row = await supabaseQuery<{ id: string; next_number: number }>(
    c.env,
    "letterhead_sequences",
    { filters: { id: "DOC" }, single: true }
  );
  const nextNumber = Number(row?.next_number || 1);
  return c.json({
    next_number: nextNumber,
    doc_number: formatDocRunningNumber(nextNumber),
  });
});

// POST /api/documents/letterhead/allocate — Allocate next DOC running number and increment sequence
documentsRoutes.post("/letterhead/allocate", async (c) => {
  const account = await resolveSessionAccount(
    c.env,
    c.req.header("Authorization")
  );
  if (!account) {
    return c.json({ error: "Unauthorized." }, 401);
  }
  const existing = await supabaseQuery<{ id: string; next_number: number }>(
    c.env,
    "letterhead_sequences",
    { filters: { id: "DOC" }, single: true }
  );
  const current = Number(existing?.next_number || 1);
  const now = Date.now();
  if (existing) {
    await supabaseQuery(c.env, "letterhead_sequences", {
      method: "PATCH",
      filters: { id: "DOC" },
      body: { next_number: current + 1, updated_at: now },
      single: true,
    });
  } else {
    await supabaseQuery(c.env, "letterhead_sequences", {
      method: "POST",
      body: { id: "DOC", next_number: current + 1, updated_at: now },
      single: true,
    });
  }
  return c.json({
    number: current,
    doc_number: formatDocRunningNumber(current),
    next_number: current + 1,
  });
});

// POST /api/documents/letterhead/extract-pdf — Convert uploaded PDF to clean semantic HTML (preserving tables & headings)
documentsRoutes.post("/letterhead/extract-pdf", async (c) => {
  const account = await resolveSessionAccount(
    c.env,
    c.req.header("Authorization")
  );
  if (!account) {
    return c.json({ error: "Unauthorized." }, 401);
  }
  const body = (await c.req.json().catch(() => ({}))) as { pdf_base64?: string };
  const rawB64 = String(body.pdf_base64 || "").trim();
  const base64Data = rawB64.includes(",") ? rawB64.split(",").pop() || "" : rawB64;
  if (!base64Data) {
    return c.json({ error: "pdf_base64 is required." }, 400);
  }

  const keyRows = await supabaseQuery<Array<Record<string, unknown>>>(
    c.env,
    "setting_api",
    { filters: { id: "Gemini_API" }, limit: 1 }
  );
  const apiKey = String(
    keyRows?.[0]?.api_key ?? keyRows?.[0]?.value ?? keyRows?.[0]?.key ?? ""
  ).trim();
  if (!apiKey) {
    return c.json({ error: "Gemini API key is not configured in Settings." }, 500);
  }

  const prompt = `Convert this PDF document into clean semantic HTML for a rich-text letterhead editor.
Rules:
1. Return ONLY a JSON object with a single key "html": { "html": "..." }.
2. Use only clean HTML tags: <h1>, <h2>, <h3>, <p>, <strong>, <em>, <u>, <ul>, <ol>, <li>, <table>, <thead>, <tbody>, <tr>, <th>, <td>.
3. Preserve all tables accurately using <table>, <thead>, <tbody>, <tr>, <th>, and <td> — do NOT flatten tables into paragraphs.
4. Preserve headings (<h2>/<h3>), bold text (<strong>), and bullet/numbered lists.
5. Do not include inline styles, <style>, <script>, or markdown code fences.`;

  const models = ["gemini-2.5-flash", "gemini-2.0-flash", "gemini-flash-latest"];
  let lastError = "";
  for (const model of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: prompt },
              { inline_data: { mime_type: "application/pdf", data: base64Data } },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: "application/json",
        },
      }),
    });
    if (!res.ok) {
      lastError = await res.text().catch(() => `HTTP ${res.status}`);
      continue;
    }
    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text || "";
    if (!rawText.trim()) continue;
    try {
      const parsed = JSON.parse(rawText) as { html?: string };
      const html = String(parsed?.html || "").trim();
      if (html) return c.json({ html });
    } catch {
      return c.json({ html: rawText.trim() });
    }
  }
  return c.json({ error: lastError || "Failed to extract PDF content." }, 502);
});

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
    return c.json({ error: "File is required." }, 400);
  }
  const fileEntry = rawFile as {
    name: string;
    type: string;
    size: number;
    arrayBuffer: () => Promise<ArrayBuffer>;
  };
  const extMatch = fileEntry.name.toLowerCase().match(/\.([a-z0-9]+)$/);
  const ext = extMatch ? extMatch[1] : fileEntry.type === "application/pdf" ? "pdf" : "";
  if (!ext || !ALLOWED_EXTENSIONS.has(ext)) {
    return c.json(
      { error: "Unsupported file type. Allowed: PDF, Word, Excel, CSV, PowerPoint, TXT, and images." },
      400
    );
  }
  if (fileEntry.size <= 0 || fileEntry.size > MAX_FILE_BYTES) {
    return c.json(
      { error: "File must be between 1 byte and 500 MB." },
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
  const fileName = rawFileName || fileEntry.name || `Document.${ext}`;
  const description = String(form.get("description") || "").trim();

  const buyerId = String(form.get("buyer_id") || "").trim() || null;
  const supplierId = String(form.get("supplier_id") || "").trim() || null;
  const staffName = String(form.get("staff_name") || "").trim() || null;
  const physicalLocation = String(form.get("physical_location") || "").trim();
  const allowedRoles =
    category === "my_document" ? [] : parseJsonStringArray(form.get("allowed_roles"));
  const allowedUserIds =
    category === "my_document"
      ? [account.id]
      : parseJsonStringArray(form.get("allowed_user_ids"));
  const isLocked = String(form.get("is_locked") || "").trim().toLowerCase() === "true";
  const docNumber = String(form.get("doc_number") || "").trim();

  const now = Date.now();
  const id = `doc-${now}-${Math.random().toString(36).slice(2, 7)}`;
  const r2Key = `documents/${category}/${id}.${ext}`;
  const contentType = inferContentType(ext, fileEntry.type);

  const buf = await fileEntry.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", buf);
  const computedHash = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  const fileHash = String(form.get("file_hash") || "").trim() || computedHash;

  await c.env.R2_BUCKET.put(r2Key, buf, {
    httpMetadata: {
      contentType,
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
      is_locked: isLocked,
      file_hash: fileHash,
      doc_number: docNumber,
      created_at: now,
      updated_at: now,
    },
    single: true,
  });

  await invalidateTableCache(c.env, "documents");
  return c.json({ document: created });
});

// POST /api/documents/multipart/start
documentsRoutes.post("/multipart/start", async (c) => {
  const account = await resolveSessionAccount(
    c.env,
    c.req.header("Authorization")
  );
  if (!account) return c.json({ error: "Unauthorized." }, 401);
  if (!canManageDocuments(account)) return c.json({ error: "Forbidden." }, 403);
  if (!c.env.R2_BUCKET) return c.json({ error: "R2 storage bucket is not configured." }, 500);

  const body = (await c.req.json().catch(() => ({}))) as {
    category?: string;
    file_name?: string;
    file_size?: number;
    content_type?: string;
  };
  const category = String(body.category || "").trim().toLowerCase() as DocumentCategory;
  if (!VALID_CATEGORIES.has(category)) {
    return c.json({ error: "Invalid document category." }, 400);
  }
  const origName = String(body.file_name || "").trim();
  const extMatch = origName.toLowerCase().match(/\.([a-z0-9]+)$/);
  const ext = extMatch ? extMatch[1] : "";
  if (!ext || !ALLOWED_EXTENSIONS.has(ext)) {
    return c.json({ error: "Unsupported file type." }, 400);
  }
  const fileSize = Number(body.file_size || 0);
  if (fileSize <= 0 || fileSize > MAX_FILE_BYTES) {
    return c.json({ error: "File must be between 1 byte and 500 MB." }, 400);
  }

  const now = Date.now();
  const id = `doc-${now}-${Math.random().toString(36).slice(2, 7)}`;
  const r2Key = `documents/${category}/${id}.${ext}`;
  const contentType = inferContentType(ext, body.content_type);
  const upload = await c.env.R2_BUCKET.createMultipartUpload(r2Key, {
    httpMetadata: { contentType },
  });

  return c.json({ id, key: r2Key, upload_id: upload.uploadId });
});

// PUT /api/documents/multipart/part
documentsRoutes.put("/multipart/part", async (c) => {
  const account = await resolveSessionAccount(
    c.env,
    c.req.header("Authorization")
  );
  if (!account) return c.json({ error: "Unauthorized." }, 401);
  if (!canManageDocuments(account)) return c.json({ error: "Forbidden." }, 403);
  if (!c.env.R2_BUCKET) return c.json({ error: "R2 storage bucket is not configured." }, 500);

  const key = String(c.req.query("key") || "").trim();
  const uploadId = String(c.req.query("upload_id") || "").trim();
  const partNumber = Number(c.req.query("part_number") || 0);
  if (!key || !uploadId || !Number.isInteger(partNumber) || partNumber < 1) {
    return c.json({ error: "Invalid multipart part parameters." }, 400);
  }

  const buf = await c.req.arrayBuffer();
  const upload = c.env.R2_BUCKET.resumeMultipartUpload(key, uploadId);
  const uploaded = await upload.uploadPart(partNumber, buf);
  return c.json({ partNumber: uploaded.partNumber, etag: uploaded.etag });
});

// POST /api/documents/multipart/complete
documentsRoutes.post("/multipart/complete", async (c) => {
  const account = await resolveSessionAccount(
    c.env,
    c.req.header("Authorization")
  );
  if (!account) return c.json({ error: "Unauthorized." }, 401);
  if (!canManageDocuments(account)) return c.json({ error: "Forbidden." }, 403);
  if (!c.env.R2_BUCKET) return c.json({ error: "R2 storage bucket is not configured." }, 500);

  const body = (await c.req.json().catch(() => ({}))) as {
    id?: string;
    key?: string;
    upload_id?: string;
    parts?: Array<{ partNumber: number; etag: string }>;
    category?: string;
    file_name?: string;
    file_size?: number;
    description?: string;
    physical_location?: string;
    buyer_id?: string | null;
    supplier_id?: string | null;
    staff_name?: string | null;
    allowed_roles?: string[];
    allowed_user_ids?: string[];
  };
  const key = String(body.key || "").trim();
  const uploadId = String(body.upload_id || "").trim();
  const parts = Array.isArray(body.parts) ? body.parts : [];
  const category = String(body.category || "").trim().toLowerCase() as DocumentCategory;
  if (!body.id || !key || !uploadId || parts.length === 0 || !VALID_CATEGORIES.has(category)) {
    return c.json({ error: "Invalid multipart completion payload." }, 400);
  }

  const upload = c.env.R2_BUCKET.resumeMultipartUpload(key, uploadId);
  await upload.complete(parts);

  const now = Date.now();
  const allowedRoles = category === "my_document" ? [] : Array.isArray(body.allowed_roles) ? body.allowed_roles : [];
  const allowedUserIds =
    category === "my_document"
      ? [account.id]
      : Array.isArray(body.allowed_user_ids)
        ? body.allowed_user_ids
        : [];

  const created = await supabaseQuery<DocumentRecord>(c.env, "documents", {
    method: "POST",
    body: {
      id: body.id,
      category,
      file_name: String(body.file_name || "Document").trim(),
      description: String(body.description || "").trim(),
      physical_location: String(body.physical_location || "").trim(),
      buyer_id: body.buyer_id || null,
      supplier_id: body.supplier_id || null,
      staff_name: body.staff_name || null,
      allowed_roles: allowedRoles,
      allowed_user_ids: allowedUserIds,
      r2_key: key,
      file_size: Number(body.file_size || 0),
      uploaded_by: account.name || account.email || account.id,
      is_locked: false,
      file_hash: "",
      doc_number: "",
      created_at: now,
      updated_at: now,
    },
    single: true,
  });

  await invalidateTableCache(c.env, "documents");
  return c.json({ document: created });
});

export interface OpenDropItem {
  id: string;
  kind: "file" | "text";
  file_name: string | null;
  mime_type: string;
  file_size: number;
  r2_key: string | null;
  text_content: string | null;
  uploaded_by: string;
  created_at: number;
  expires_at: number;
}

const OPEN_DROP_TTL_MS = 60 * 60 * 1000; // 1 hour

async function loadOpenDropFromKv(
  env: AppEnv["Bindings"]
): Promise<OpenDropItem[]> {
  return cachedTableMirror<OpenDropItem[]>(env, "open_drop_items", async () => {
    return (
      (await supabaseQuery<OpenDropItem[]>(env, "open_drop_items", {
        order: "created_at.desc",
        limit: 500,
      })) || []
    );
  });
}

// GET /api/documents/open-drop
documentsRoutes.get("/open-drop", async (c) => {
  const account = await resolveSessionAccount(
    c.env,
    c.req.header("Authorization")
  );
  if (!account) {
    return c.json({ error: "Unauthorized." }, 401);
  }

  const now = Date.now();
  const all = await loadOpenDropFromKv(c.env);
  const active = all.filter((item) => Number(item.expires_at || 0) > now);
  const expired = all.filter((item) => Number(item.expires_at || 0) <= now);

  if (expired.length > 0) {
    c.executionCtx.waitUntil(
      (async () => {
        for (const exp of expired) {
          if (c.env.R2_BUCKET && exp.r2_key) {
            await c.env.R2_BUCKET.delete(exp.r2_key).catch(() => {});
          }
          await supabaseQuery(c.env, "open_drop_items", {
            method: "DELETE",
            filters: { id: exp.id },
          }).catch(() => {});
        }
        await invalidateTableCache(c.env, "open_drop_items");
      })()
    );
  }

  return c.json({ items: active });
});

// POST /api/documents/open-drop
documentsRoutes.post("/open-drop", async (c) => {
  const account = await resolveSessionAccount(
    c.env,
    c.req.header("Authorization")
  );
  if (!account) {
    return c.json({ error: "Unauthorized." }, 401);
  }

  const contentType = (c.req.header("Content-Type") || "").toLowerCase();
  const now = Date.now();
  const expiresAt = now + OPEN_DROP_TTL_MS;
  const id = `OD-${now}-${crypto.randomUUID().slice(0, 8)}`;
  const uploadedBy = account.name || account.email || account.id;

  if (contentType.includes("application/json")) {
    const body = (await c.req.json().catch(() => ({}))) as {
      text_content?: string;
    };
    const textContent = String(body.text_content || "");
    if (!textContent.trim()) {
      return c.json({ error: "Empty content." }, 400);
    }
    const created = await supabaseQuery<OpenDropItem>(c.env, "open_drop_items", {
      method: "POST",
      body: {
        id,
        kind: "text",
        file_name: null,
        mime_type: "text/plain; charset=utf-8",
        file_size: new TextEncoder().encode(textContent).byteLength,
        r2_key: null,
        text_content: textContent,
        uploaded_by: uploadedBy,
        created_at: now,
        expires_at: expiresAt,
      },
      single: true,
    });
    await invalidateTableCache(c.env, "open_drop_items");
    return c.json({ item: created });
  }

  if (!c.env.R2_BUCKET) {
    return c.json({ error: "R2 storage bucket is not configured." }, 500);
  }
  const form = await c.req.formData();
  const file = form.get("file");
  if (!file || typeof file === "string") {
    return c.json({ error: "File is required." }, 400);
  }
  const rawName = String(form.get("file_name") || file.name || "drop-file").trim();
  const safeName = rawName.replace(/[^a-zA-Z0-9._-]/g, "_");
  const r2Key = `open-drop/${id}/${safeName}`;
  const extMatch = rawName.toLowerCase().match(/\.([a-z0-9]+)$/);
  const mimeType =
    file.type || inferContentType(extMatch ? extMatch[1] : "", "application/octet-stream");

  const buffer = await file.arrayBuffer();
  await c.env.R2_BUCKET.put(r2Key, buffer, {
    httpMetadata: { contentType: mimeType },
  });

  const created = await supabaseQuery<OpenDropItem>(c.env, "open_drop_items", {
    method: "POST",
    body: {
      id,
      kind: "file",
      file_name: rawName,
      mime_type: mimeType,
      file_size: file.size || buffer.byteLength,
      r2_key: r2Key,
      text_content: null,
      uploaded_by: uploadedBy,
      created_at: now,
      expires_at: expiresAt,
    },
    single: true,
  });

  await invalidateTableCache(c.env, "open_drop_items");
  return c.json({ item: created });
});

// GET /api/documents/open-drop/:id/file
documentsRoutes.get("/open-drop/:id/file", async (c) => {
  const queryToken = (c.req.query("token") || "").trim();
  const authHeader =
    c.req.header("Authorization") ||
    (queryToken ? `Bearer ${queryToken}` : undefined);
  const account = await resolveSessionAccount(c.env, authHeader);
  if (!account) {
    return c.json({ error: "Unauthorized." }, 401);
  }
  const id = c.req.param("id");
  const all = await loadOpenDropFromKv(c.env);
  const existing = all.find((item) => item.id === id);
  if (!existing || Number(existing.expires_at || 0) <= Date.now()) {
    return c.json({ error: "Open Drop item expired or not found." }, 404);
  }
  if (!existing.r2_key || !c.env.R2_BUCKET) {
    return c.json({ error: "File not available." }, 404);
  }
  const obj = await c.env.R2_BUCKET.get(existing.r2_key);
  if (!obj) {
    return c.json({ error: "File not found in storage." }, 404);
  }
  const safeName = (existing.file_name || "drop-file").replace(/["\r\n]/g, "");
  const contentType = obj.httpMetadata?.contentType || existing.mime_type || "application/octet-stream";
  const isInline =
    contentType.startsWith("image/") ||
    contentType === "application/pdf" ||
    contentType.startsWith("text/");
  return new Response(obj.body, {
    headers: {
      "Content-Type": contentType,
      "Content-Disposition": `${isInline ? "inline" : "attachment"}; filename="${safeName}"`,
      "Cache-Control": "private, max-age=60",
    },
  });
});

// POST /api/documents/open-drop/:id/assign
documentsRoutes.post("/open-drop/:id/assign", async (c) => {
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
  const id = c.req.param("id");
  const all = await loadOpenDropFromKv(c.env);
  const existing = all.find((item) => item.id === id);
  if (!existing || Number(existing.expires_at || 0) <= Date.now()) {
    return c.json({ error: "Open Drop item expired or not found." }, 404);
  }

  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const category = String(body.category || "company").trim().toLowerCase() as DocumentCategory;
  if (!VALID_CATEGORIES.has(category)) {
    return c.json({ error: "Invalid category." }, 400);
  }

  const now = Date.now();
  const docId = `DOC-${now}-${crypto.randomUUID().slice(0, 8)}`;
  const resolvedName = String(
    body.file_name || existing.file_name || (existing.kind === "text" ? `note-${now}.txt` : "document")
  ).trim();
  const safeName = resolvedName.replace(/[^a-zA-Z0-9._-]/g, "_");
  const destKey = `documents/${category}/${docId}-${safeName}`;

  let fileSize = Number(existing.file_size || 0);
  if (existing.kind === "text") {
    const encoded = new TextEncoder().encode(existing.text_content || "");
    fileSize = encoded.byteLength;
    await c.env.R2_BUCKET.put(destKey, encoded, {
      httpMetadata: { contentType: "text/plain; charset=utf-8" },
    });
  } else if (existing.r2_key) {
    const obj = await c.env.R2_BUCKET.get(existing.r2_key);
    if (!obj) {
      return c.json({ error: "Source file not found in storage." }, 404);
    }
    const buf = await obj.arrayBuffer();
    fileSize = buf.byteLength;
    await c.env.R2_BUCKET.put(destKey, buf, {
      httpMetadata: { contentType: existing.mime_type || "application/octet-stream" },
    });
    await c.env.R2_BUCKET.delete(existing.r2_key).catch(() => {});
  }

  const created = await supabaseQuery<DocumentRecord>(c.env, "documents", {
    method: "POST",
    body: {
      id: docId,
      category,
      file_name: resolvedName,
      description: String(body.description || "").trim(),
      physical_location: String(body.physical_location || "").trim(),
      buyer_id:
        category === "buyer" && typeof body.buyer_id === "string" && body.buyer_id.trim()
          ? body.buyer_id.trim()
          : null,
      supplier_id:
        category === "supplier" && typeof body.supplier_id === "string" && body.supplier_id.trim()
          ? body.supplier_id.trim()
          : null,
      staff_name:
        category === "personal" && typeof body.staff_name === "string" && body.staff_name.trim()
          ? body.staff_name.trim()
          : null,
      allowed_roles:
        category === "my_document" ? [] : parseJsonStringArray(body.allowed_roles),
      allowed_user_ids:
        category === "my_document"
          ? [account.id]
          : parseJsonStringArray(body.allowed_user_ids),
      r2_key: destKey,
      file_size: fileSize,
      uploaded_by: account.name || account.email || account.id,
      is_locked: false,
      file_hash: "",
      doc_number: "",
      created_at: now,
      updated_at: now,
    },
    single: true,
  });

  await supabaseQuery(c.env, "open_drop_items", {
    method: "DELETE",
    filters: { id },
  });
  await Promise.all([
    invalidateTableCache(c.env, "documents"),
    invalidateTableCache(c.env, "open_drop_items"),
  ]);

  return c.json({ document: created });
});

// DELETE /api/documents/open-drop/:id
documentsRoutes.delete("/open-drop/:id", async (c) => {
  const account = await resolveSessionAccount(
    c.env,
    c.req.header("Authorization")
  );
  if (!account) {
    return c.json({ error: "Unauthorized." }, 401);
  }
  const id = c.req.param("id");
  const all = await loadOpenDropFromKv(c.env);
  const existing = all.find((item) => item.id === id);
  if (existing?.r2_key && c.env.R2_BUCKET) {
    await c.env.R2_BUCKET.delete(existing.r2_key).catch(() => {});
  }
  await supabaseQuery(c.env, "open_drop_items", {
    method: "DELETE",
    filters: { id },
  });
  await invalidateTableCache(c.env, "open_drop_items");
  return c.json({ ok: true });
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
  if (existing.is_locked) {
    return c.json(
      { error: "Published documents are locked and cannot be edited." },
      403
    );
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
    return c.json({ error: "File not found in storage." }, 404);
  }

  const safeName = (existing.file_name || "document").replace(/["\r\n]/g, "");
  const extMatch = (existing.r2_key || safeName).toLowerCase().match(/\.([a-z0-9]+)$/);
  const ext = extMatch ? extMatch[1] : "pdf";
  const contentType = obj.httpMetadata?.contentType || inferContentType(ext);
  const isInline = ext === "pdf" || ext === "png" || ext === "jpg" || ext === "jpeg" || ext === "webp" || ext === "txt";
  return new Response(obj.body, {
    headers: {
      "Content-Type": contentType,
      "Content-Disposition": `${isInline ? "inline" : "attachment"}; filename="${safeName}"`,
      "Cache-Control": "private, max-age=300",
    },
  });
});
