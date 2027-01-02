import { Hono } from "hono";
import type { AppEnv } from "./users";
import { resolveSessionAccount } from "./auth";
import { invalidateTableCache, supabaseQuery } from "../lib/supabase";

export const signStampRoutes = new Hono<AppEnv>();

function isAdminRole(role?: string): boolean {
  const r = String(role || "").trim().toLowerCase();
  return r === "administrator" || r === "director" || r === "admin";
}

function isManagerOrAbove(role?: string): boolean {
  const r = String(role || "").trim().toLowerCase();
  return isAdminRole(r) || r === "manager";
}

function randomId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

// GET /api/sign-stamp/available — Own signatures, active delegated signatures, and company stamps (Manager+)
signStampRoutes.get("/available", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const canUseStamps = isManagerOrAbove(account.role);
  const isAdmin = isAdminRole(account.role);

  const [ownSignatures, myGrants, allSignatures, companyStamps] = await Promise.all([
    supabaseQuery<Array<Record<string, unknown>>>(c.env, "user_signatures", {
      filters: { owner_user_id: account.id },
      order: "created_at.asc",
    }),
    supabaseQuery<Array<Record<string, unknown>>>(c.env, "user_signature_grants", {
      filters: { grantee_user_id: account.id },
      order: "created_at.asc",
    }),
    supabaseQuery<Array<Record<string, unknown>>>(c.env, "user_signatures", {
      order: "created_at.asc",
    }),
    canUseStamps
      ? supabaseQuery<Array<Record<string, unknown>>>(c.env, "company_stamps", {
          order: "created_at.asc",
        })
      : Promise.resolve([]),
  ]);

  const sigById = new Map<string, Record<string, unknown>>();
  for (const s of allSignatures || []) {
    sigById.set(String(s.id), s);
  }

  const delegatedSignatures = (myGrants || [])
    .filter((g) => Number(g.used_count || 0) < Number(g.max_uses || 0))
    .map((g) => {
      const sig = sigById.get(String(g.signature_id));
      if (!sig) return null;
      const maxUses = Number(g.max_uses || 0);
      const usedCount = Number(g.used_count || 0);
      return {
        grant_id: String(g.id),
        signature_id: String(sig.id),
        owner_user_id: String(sig.owner_user_id),
        owner_name: String(sig.owner_name || ""),
        label: String(sig.label || ""),
        image_url: String(sig.image_url || ""),
        max_uses: maxUses,
        used_count: usedCount,
        remaining_uses: Math.max(0, maxUses - usedCount),
      };
    })
    .filter(Boolean);

  return c.json({
    own_signatures: ownSignatures || [],
    delegated_signatures: delegatedSignatures,
    company_stamps: companyStamps || [],
    can_use_stamps: canUseStamps,
    is_admin: isAdmin,
  });
});

// GET /api/sign-stamp/my-signatures — User's own signatures (max 3), grants, usage logs, and active users list
signStampRoutes.get("/my-signatures", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const [signatures, grants, logs, accounts] = await Promise.all([
    supabaseQuery<Array<Record<string, unknown>>>(c.env, "user_signatures", {
      filters: { owner_user_id: account.id },
      order: "created_at.asc",
    }),
    supabaseQuery<Array<Record<string, unknown>>>(c.env, "user_signature_grants", {
      filters: { owner_user_id: account.id },
      order: "created_at.asc",
    }),
    supabaseQuery<Array<Record<string, unknown>>>(c.env, "sign_stamp_logs", {
      filters: { kind: "signature", owner_user_id: account.id },
      order: "created_at.desc",
    }),
    supabaseQuery<Array<Record<string, unknown>>>(c.env, "auth_accounts", {
      order: "name.asc",
    }),
  ]);

  const grantsBySig = new Map<string, Array<Record<string, unknown>>>();
  for (const g of grants || []) {
    const sid = String(g.signature_id);
    if (!grantsBySig.has(sid)) grantsBySig.set(sid, []);
    grantsBySig.get(sid)!.push(g);
  }

  const enriched = (signatures || []).map((s) => ({
    ...s,
    grants: grantsBySig.get(String(s.id)) || [],
  }));

  const users = (accounts || [])
    .filter((u) => u.active !== false && String(u.id) !== account.id)
    .map((u) => ({
      id: String(u.id),
      name: String(u.name || u.email || u.id),
      email: String(u.email || ""),
      role: String(u.role || ""),
    }));

  return c.json({
    signatures: enriched,
    logs: logs || [],
    users,
  });
});

// POST /api/sign-stamp/my-signatures — Upload personal signature PNG (max 3 per user)
signStampRoutes.post("/my-signatures", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);
  if (!c.env.R2_BUCKET) return c.json({ error: "R2 storage bucket is not configured." }, 500);

  const existing = await supabaseQuery<Array<Record<string, unknown>>>(c.env, "user_signatures", {
    filters: { owner_user_id: account.id },
  });
  if ((existing || []).length >= 3) {
    return c.json({ error: "Maximum of 3 personal signatures allowed." }, 400);
  }

  const form = await c.req.formData();
  const label = String(form.get("label") || "").trim() || `Signature ${(existing || []).length + 1}`;
  const rawFile = form.get("file") as unknown;
  if (!rawFile || typeof rawFile === "string" || typeof (rawFile as { arrayBuffer?: unknown }).arrayBuffer !== "function") {
    return c.json({ error: "Signature image file is required." }, 400);
  }
  const fileEntry = rawFile as { size: number; type: string; arrayBuffer: () => Promise<ArrayBuffer> };
  if (fileEntry.size <= 0 || fileEntry.size > 10 * 1024 * 1024) {
    return c.json({ error: "Signature image must be under 10 MB." }, 400);
  }

  const now = Date.now();
  const id = randomId("sig");
  const r2Key = `sign-stamp/signatures/${id}.png`;
  const origin = new URL(c.req.url).origin;
  const imageUrl = `${origin}/api/sign-stamp/image/signatures/${id}.png`;

  await c.env.R2_BUCKET.put(r2Key, await fileEntry.arrayBuffer(), {
    httpMetadata: { contentType: "image/png" },
  });

  const created = await supabaseQuery<Record<string, unknown>>(c.env, "user_signatures", {
    method: "POST",
    body: {
      id,
      owner_user_id: account.id,
      owner_name: account.name || account.email || account.id,
      label,
      image_url: imageUrl,
      r2_key: r2Key,
      created_at: now,
      updated_at: now,
    },
    single: true,
  });

  return c.json({ signature: { ...created, grants: [] } });
});

// DELETE /api/sign-stamp/my-signatures/:id — Delete personal signature & its grants
signStampRoutes.delete("/my-signatures/:id", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const id = c.req.param("id");
  const sig = await supabaseQuery<Record<string, unknown>>(c.env, "user_signatures", {
    filters: { id },
    single: true,
  });
  if (!sig) return c.json({ error: "Signature not found." }, 404);
  if (String(sig.owner_user_id) !== account.id) {
    return c.json({ error: "Forbidden." }, 403);
  }

  await supabaseQuery(c.env, "user_signature_grants", {
    method: "DELETE",
    filters: { signature_id: id },
  });
  await supabaseQuery(c.env, "user_signatures", {
    method: "DELETE",
    filters: { id },
  });

  if (c.env.R2_BUCKET && sig.r2_key) {
    await c.env.R2_BUCKET.delete(String(sig.r2_key)).catch(() => {});
  }

  return c.json({ ok: true });
});

// POST /api/sign-stamp/grants — Grant or update permission for another user to use a signature
signStampRoutes.post("/grants", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const body = (await c.req.json().catch(() => ({}))) as {
    signature_id?: string;
    grantee_user_id?: string;
    max_uses?: number;
  };
  const signatureId = String(body.signature_id || "").trim();
  const granteeUserId = String(body.grantee_user_id || "").trim();
  const maxUses = Math.max(1, Math.floor(Number(body.max_uses || 1)));

  if (!signatureId || !granteeUserId) {
    return c.json({ error: "signature_id and grantee_user_id are required." }, 400);
  }
  if (granteeUserId === account.id) {
    return c.json({ error: "You already have unlimited access to your own signature." }, 400);
  }

  const sig = await supabaseQuery<Record<string, unknown>>(c.env, "user_signatures", {
    filters: { id: signatureId },
    single: true,
  });
  if (!sig || String(sig.owner_user_id) !== account.id) {
    return c.json({ error: "Signature not found." }, 404);
  }

  const grantee = await supabaseQuery<Record<string, unknown>>(c.env, "auth_accounts", {
    filters: { id: granteeUserId },
    single: true,
  });
  if (!grantee) return c.json({ error: "Selected user not found." }, 404);

  const existing = await supabaseQuery<Array<Record<string, unknown>>>(c.env, "user_signature_grants", {
    filters: { signature_id: signatureId, grantee_user_id: granteeUserId },
  });

  const now = Date.now();
  if (existing && existing.length > 0) {
    const current = existing[0];
    const updated = await supabaseQuery<Record<string, unknown>>(c.env, "user_signature_grants", {
      method: "PATCH",
      filters: { id: String(current.id) },
      body: {
        max_uses: maxUses,
        grantee_name: String(grantee.name || grantee.email || granteeUserId),
        updated_at: now,
      },
      single: true,
    });
    return c.json({ grant: updated });
  }

  const created = await supabaseQuery<Record<string, unknown>>(c.env, "user_signature_grants", {
    method: "POST",
    body: {
      id: randomId("grant"),
      signature_id: signatureId,
      owner_user_id: account.id,
      grantee_user_id: granteeUserId,
      grantee_name: String(grantee.name || grantee.email || granteeUserId),
      max_uses: maxUses,
      used_count: 0,
      created_at: now,
      updated_at: now,
    },
    single: true,
  });

  return c.json({ grant: created });
});

// DELETE /api/sign-stamp/grants/:id — Revoke a signature grant
signStampRoutes.delete("/grants/:id", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const id = c.req.param("id");
  const grant = await supabaseQuery<Record<string, unknown>>(c.env, "user_signature_grants", {
    filters: { id },
    single: true,
  });
  if (!grant) return c.json({ error: "Grant not found." }, 404);
  if (String(grant.owner_user_id) !== account.id) {
    return c.json({ error: "Forbidden." }, 403);
  }

  await supabaseQuery(c.env, "user_signature_grants", {
    method: "DELETE",
    filters: { id },
  });

  return c.json({ ok: true });
});

// GET /api/sign-stamp/company-stamps — Admin only: list company stamps (max 5) + stamp logs
signStampRoutes.get("/company-stamps", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);
  if (!isAdminRole(account.role)) return c.json({ error: "Forbidden." }, 403);

  const [stamps, logs] = await Promise.all([
    supabaseQuery<Array<Record<string, unknown>>>(c.env, "company_stamps", {
      order: "created_at.asc",
    }),
    supabaseQuery<Array<Record<string, unknown>>>(c.env, "sign_stamp_logs", {
      filters: { kind: "stamp" },
      order: "created_at.desc",
    }),
  ]);

  return c.json({
    stamps: stamps || [],
    logs: logs || [],
  });
});

// POST /api/sign-stamp/company-stamps — Admin only: upload company stamp PNG (max 5)
signStampRoutes.post("/company-stamps", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);
  if (!isAdminRole(account.role)) return c.json({ error: "Forbidden." }, 403);
  if (!c.env.R2_BUCKET) return c.json({ error: "R2 storage bucket is not configured." }, 500);

  const existing = await supabaseQuery<Array<Record<string, unknown>>>(c.env, "company_stamps", {});
  if ((existing || []).length >= 5) {
    return c.json({ error: "Maximum of 5 company stamps allowed." }, 400);
  }

  const form = await c.req.formData();
  const label = String(form.get("label") || "").trim() || `Company Stamp ${(existing || []).length + 1}`;
  const rawFile = form.get("file") as unknown;
  if (!rawFile || typeof rawFile === "string" || typeof (rawFile as { arrayBuffer?: unknown }).arrayBuffer !== "function") {
    return c.json({ error: "Stamp image file is required." }, 400);
  }
  const fileEntry = rawFile as { size: number; arrayBuffer: () => Promise<ArrayBuffer> };
  if (fileEntry.size <= 0 || fileEntry.size > 10 * 1024 * 1024) {
    return c.json({ error: "Stamp image must be under 10 MB." }, 400);
  }

  const now = Date.now();
  const id = randomId("stamp");
  const r2Key = `sign-stamp/stamps/${id}.png`;
  const origin = new URL(c.req.url).origin;
  const imageUrl = `${origin}/api/sign-stamp/image/stamps/${id}.png`;

  await c.env.R2_BUCKET.put(r2Key, await fileEntry.arrayBuffer(), {
    httpMetadata: { contentType: "image/png" },
  });

  const created = await supabaseQuery<Record<string, unknown>>(c.env, "company_stamps", {
    method: "POST",
    body: {
      id,
      label,
      image_url: imageUrl,
      r2_key: r2Key,
      uploaded_by: account.name || account.email || account.id,
      created_at: now,
      updated_at: now,
    },
    single: true,
  });

  return c.json({ stamp: created });
});

// DELETE /api/sign-stamp/company-stamps/:id — Admin only: delete company stamp
signStampRoutes.delete("/company-stamps/:id", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);
  if (!isAdminRole(account.role)) return c.json({ error: "Forbidden." }, 403);

  const id = c.req.param("id");
  const stamp = await supabaseQuery<Record<string, unknown>>(c.env, "company_stamps", {
    filters: { id },
    single: true,
  });
  if (!stamp) return c.json({ error: "Company stamp not found." }, 404);

  await supabaseQuery(c.env, "company_stamps", {
    method: "DELETE",
    filters: { id },
  });

  if (c.env.R2_BUCKET && stamp.r2_key) {
    await c.env.R2_BUCKET.delete(String(stamp.r2_key)).catch(() => {});
  }

  return c.json({ ok: true });
});

// POST /api/sign-stamp/submit — Save signed document to My Document, deduct delegated quota, and write logs
signStampRoutes.post("/submit", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);
  if (!c.env.R2_BUCKET) return c.json({ error: "R2 storage bucket is not configured." }, 500);

  const form = await c.req.formData();
  const rawFile = form.get("file") as unknown;
  if (!rawFile || typeof rawFile === "string" || typeof (rawFile as { arrayBuffer?: unknown }).arrayBuffer !== "function") {
    return c.json({ error: "Signed document file is required." }, 400);
  }
  const fileEntry = rawFile as { name: string; size: number; arrayBuffer: () => Promise<ArrayBuffer> };
  if (fileEntry.size <= 0 || fileEntry.size > 100 * 1024 * 1024) {
    return c.json({ error: "File must be between 1 byte and 100 MB." }, 400);
  }

  const rawTitle = String(form.get("document_title") || "").trim();
  const rawFileName = String(form.get("file_name") || rawTitle || fileEntry.name || "Signed Document").trim();
  const fileName = rawFileName.toLowerCase().endsWith(".pdf") ? rawFileName : `${rawFileName}.pdf`;
  const documentTitle = rawTitle || fileName.replace(/\.pdf$/i, "");

  let usedAssetsRaw: Array<{ kind: "signature" | "stamp"; asset_id: string; grant_id?: string | null }> = [];
  try {
    const parsed = JSON.parse(String(form.get("used_assets") || "[]"));
    if (Array.isArray(parsed)) usedAssetsRaw = parsed;
  } catch {
    usedAssetsRaw = [];
  }

  // Deduplicate used assets per document submit
  const uniqueMap = new Map<string, { kind: "signature" | "stamp"; asset_id: string; grant_id?: string | null }>();
  for (const item of usedAssetsRaw) {
    if (!item || !item.asset_id || (item.kind !== "signature" && item.kind !== "stamp")) continue;
    uniqueMap.set(`${item.kind}:${item.asset_id}`, item);
  }
  const usedAssets = Array.from(uniqueMap.values());

  // Validate permissions & quotas before writing
  if (usedAssets.some((a) => a.kind === "stamp") && !isManagerOrAbove(account.role)) {
    return c.json({ error: "Only Manager and above can use Company Stamps." }, 403);
  }

  const validatedGrants: Array<{ grant: Record<string, unknown>; sig: Record<string, unknown> }> = [];
  const validatedOwnSigs: Array<Record<string, unknown>> = [];
  const validatedStamps: Array<Record<string, unknown>> = [];

  for (const item of usedAssets) {
    if (item.kind === "stamp") {
      const stamp = await supabaseQuery<Record<string, unknown>>(c.env, "company_stamps", {
        filters: { id: item.asset_id },
        single: true,
      });
      if (!stamp) return c.json({ error: "Selected company stamp no longer exists." }, 400);
      validatedStamps.push(stamp);
    } else if (item.grant_id) {
      const grant = await supabaseQuery<Record<string, unknown>>(c.env, "user_signature_grants", {
        filters: { id: item.grant_id },
        single: true,
      });
      if (!grant || String(grant.grantee_user_id) !== account.id || String(grant.signature_id) !== item.asset_id) {
        return c.json({ error: "You do not have permission to use this signature." }, 403);
      }
      if (Number(grant.used_count || 0) >= Number(grant.max_uses || 0)) {
        return c.json({ error: "Usage limit reached for this delegated signature." }, 400);
      }
      const sig = await supabaseQuery<Record<string, unknown>>(c.env, "user_signatures", {
        filters: { id: item.asset_id },
        single: true,
      });
      if (!sig) return c.json({ error: "Delegated signature no longer exists." }, 400);
      validatedGrants.push({ grant, sig });
    } else {
      const sig = await supabaseQuery<Record<string, unknown>>(c.env, "user_signatures", {
        filters: { id: item.asset_id },
        single: true,
      });
      if (!sig || String(sig.owner_user_id) !== account.id) {
        return c.json({ error: "Signature not found or not owned by you." }, 403);
      }
      validatedOwnSigs.push(sig);
    }
  }

  const now = Date.now();
  const docId = randomId("doc");
  const r2Key = `documents/my_document/${docId}.pdf`;
  const buf = await fileEntry.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", buf);
  const fileHash = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  await c.env.R2_BUCKET.put(r2Key, buf, {
    httpMetadata: { contentType: "application/pdf" },
  });

  const actorName = account.name || account.email || account.id;
  const createdDoc = await supabaseQuery<Record<string, unknown>>(c.env, "documents", {
    method: "POST",
    body: {
      id: docId,
      category: "my_document",
      file_name: fileName,
      description: `Signed & Stamped Document (SHA-256: ${fileHash.slice(0, 16)})`,
      physical_location: "",
      buyer_id: null,
      supplier_id: null,
      staff_name: null,
      allowed_roles: [],
      allowed_user_ids: [account.id],
      r2_key: r2Key,
      file_size: fileEntry.size,
      uploaded_by: actorName,
      is_locked: true,
      file_hash: fileHash,
      doc_number: "",
      created_at: now,
      updated_at: now,
    },
    single: true,
  });

  await invalidateTableCache(c.env, "documents");

  const origin = new URL(c.req.url).origin;
  const fileUrl = `${origin}/api/sign-stamp/file/${docId}.pdf`;

  // Update delegated grants and write sign_stamp_logs
  for (const { grant, sig } of validatedGrants) {
    await supabaseQuery(c.env, "user_signature_grants", {
      method: "PATCH",
      filters: { id: String(grant.id) },
      body: {
        used_count: Number(grant.used_count || 0) + 1,
        updated_at: now,
      },
    });
    await supabaseQuery(c.env, "sign_stamp_logs", {
      method: "POST",
      body: {
        id: randomId("log"),
        kind: "signature",
        asset_id: String(sig.id),
        asset_label: String(sig.label || "Signature"),
        owner_user_id: String(sig.owner_user_id),
        used_by_user_id: account.id,
        used_by_name: actorName,
        document_title: documentTitle,
        file_url: fileUrl,
        r2_key: r2Key,
        created_at: now,
      },
    });
  }

  for (const sig of validatedOwnSigs) {
    await supabaseQuery(c.env, "sign_stamp_logs", {
      method: "POST",
      body: {
        id: randomId("log"),
        kind: "signature",
        asset_id: String(sig.id),
        asset_label: String(sig.label || "Signature"),
        owner_user_id: String(sig.owner_user_id),
        used_by_user_id: account.id,
        used_by_name: actorName,
        document_title: documentTitle,
        file_url: fileUrl,
        r2_key: r2Key,
        created_at: now,
      },
    });
  }

  for (const stamp of validatedStamps) {
    await supabaseQuery(c.env, "sign_stamp_logs", {
      method: "POST",
      body: {
        id: randomId("log"),
        kind: "stamp",
        asset_id: String(stamp.id),
        asset_label: String(stamp.label || "Company Stamp"),
        owner_user_id: "",
        used_by_user_id: account.id,
        used_by_name: actorName,
        document_title: documentTitle,
        file_url: fileUrl,
        r2_key: r2Key,
        created_at: now,
      },
    });
  }

  return c.json({
    ok: true,
    document: createdDoc,
    file_url: fileUrl,
    file_name: fileName,
  });
});

// GET /api/sign-stamp/image/:folder/:filename — Serve signature/stamp PNG from R2
signStampRoutes.get("/image/:folder/:filename", async (c) => {
  if (!c.env.R2_BUCKET) return c.json({ error: "R2 not configured" }, 500);
  const folder = c.req.param("folder");
  const filename = c.req.param("filename");
  if (folder !== "signatures" && folder !== "stamps") {
    return c.json({ error: "Invalid folder" }, 400);
  }
  const obj = await c.env.R2_BUCKET.get(`sign-stamp/${folder}/${filename}`);
  if (!obj) return c.json({ error: "Image not found" }, 404);
  return new Response(obj.body, {
    headers: {
      "Content-Type": obj.httpMetadata?.contentType || "image/png",
      "Cache-Control": "public, max-age=31536000",
    },
  });
});

// GET /api/sign-stamp/file/:filename — Serve signed document from R2 (for log Download & PdfModule)
signStampRoutes.get("/file/:filename", async (c) => {
  if (!c.env.R2_BUCKET) return c.json({ error: "R2 not configured" }, 500);
  const filename = c.req.param("filename");
  const obj = await c.env.R2_BUCKET.get(`documents/my_document/${filename}`);
  if (!obj) return c.json({ error: "Document not found" }, 404);
  return new Response(obj.body, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${filename}"`,
      "Cache-Control": "private, max-age=300",
    },
  });
});
