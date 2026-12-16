const MOBILE_BREAKPOINT_PX = 768;
const DEFAULT_LIVE_OP_URL = "https://orbit.hsgglobal.sg";
const DEFAULT_LIVE_OA_URL = "https://orbitapp.hsgglobal.sg";

type ViteEnv = {
  DEV?: boolean;
  VITE_OA_URL?: string;
  VITE_OP_URL?: string;
};

const viteEnv: ViteEnv =
  (import.meta as unknown as { env?: ViteEnv }).env || {};

function resolveTargetUrl(
  envValue: string | undefined,
  devPort: number,
  fromPrefix: string,
  toPrefix: string,
  defaultLiveUrl: string
): string {
  const configured = typeof envValue === "string" ? envValue.trim() : "";
  if (configured) return configured;
  if (typeof window !== "undefined") {
    const { protocol, hostname } = window.location;
    if (viteEnv.DEV) {
      return `${protocol}//${hostname}:${devPort}`;
    }
    if (hostname.startsWith(fromPrefix)) {
      return `${protocol}//${toPrefix}${hostname.slice(fromPrefix.length)}`;
    }
    return defaultLiveUrl;
  }
  return "";
}

function forwardTo(targetUrl: string): boolean {
  if (!targetUrl || typeof window === "undefined") return false;
  try {
    const targetOrigin = new URL(targetUrl, window.location.href).origin;
    if (targetOrigin === window.location.origin) return false;
  } catch {
    return false;
  }
  window.location.replace(targetUrl);
  return true;
}

/**
 * In OrbitPanel (Desktop/Tablet only): forwards mobile viewports (< 768px) to OrbitApp.
 * Returns true if an immediate redirect was triggered.
 */
export function enforceDesktopOrForwardToOA(): boolean {
  if (typeof window === "undefined") return false;
  const targetUrl = resolveTargetUrl(
    viteEnv.VITE_OA_URL,
    5174,
    "panel.",
    "app.",
    DEFAULT_LIVE_OA_URL
  );
  if (window.innerWidth < MOBILE_BREAKPOINT_PX && forwardTo(targetUrl)) {
    return true;
  }
  window.addEventListener("resize", () => {
    if (window.innerWidth < MOBILE_BREAKPOINT_PX) {
      forwardTo(targetUrl);
    }
  });
  return false;
}

/**
 * In OrbitApp (Mobile only): forwards Tablet/Desktop viewports (>= 768px) to OrbitPanel.
 * Returns true if an immediate redirect was triggered.
 */
export function isDesktopViewport(): boolean {
  return typeof window !== "undefined" && window.innerWidth >= MOBILE_BREAKPOINT_PX;
}

export function forwardToOrbitPanel(): boolean {
  if (typeof window === "undefined") return false;
  const targetUrl = resolveTargetUrl(
    viteEnv.VITE_OP_URL,
    5173,
    "app.",
    "panel.",
    DEFAULT_LIVE_OP_URL
  );
  return forwardTo(targetUrl);
}
