import type { SupabaseEnv } from "../lib/supabase";

export type AppEnv = {
  Bindings: SupabaseEnv & {
    R2_BUCKET?: R2Bucket;
    IB_R2_BUCKET?: R2Bucket;
    CACHE_KV?: KVNamespace;
    RESEND_API_KEY?: string;
    IB_SUPABASE_KEY?: string;
    ONEMAP_EMAIL?: string;
    ONEMAP_PASSWORD?: string;
  };
};
