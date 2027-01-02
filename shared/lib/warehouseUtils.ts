export type ExpiryWindowFilter = "ALL" | "1M" | "3M" | "6M" | "12M";

export const EXPIRY_WINDOW_OPTIONS: Array<{ value: ExpiryWindowFilter; label: string }> = [
  { value: "ALL", label: "All" },
  { value: "1M", label: "< 1M" },
  { value: "3M", label: "< 3M" },
  { value: "6M", label: "< 6M" },
  { value: "12M", label: "< 12M" },
];

export const MONTH_SHORT_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

export function getSgTodayIso(nowMs = Date.now()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Singapore",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(nowMs));
}

export function formatGmt8Date(epochMs: number | null | undefined, withTime = false): string {
  if (!epochMs) return "-";
  const d = new Date(Number(epochMs) + 8 * 3_600_000);
  if (Number.isNaN(d.getTime())) return "-";
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const yyyy = d.getUTCFullYear();
  if (!withTime) return `${dd}/${mm}/${yyyy}`;
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const min = String(d.getUTCMinutes()).padStart(2, "0");
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}

export function formatCtnEa(qtyEa: number, packQty: number): string {
  const ea = Math.trunc(Number(qtyEa) || 0);
  if (ea === 0) return "0";
  const pack = Math.max(1, Math.trunc(Number(packQty) || 1));
  const sign = ea < 0 ? "-" : "";
  const abs = Math.abs(ea);
  const ctn = Math.floor(abs / pack);
  const rem = abs % pack;
  if (ctn > 0 && rem > 0) return `${sign}${ctn} CTN ${rem} EA`;
  if (ctn > 0) return `${sign}${ctn} CTN`;
  return `${sign}${rem} EA`;
}

export function normalizeExpiryMonth(raw: unknown): string {
  const str = String(raw || "").trim();
  if (!str) return "";
  const m = str.match(/^(\d{4})-(\d{1,2})/);
  if (!m) return "";
  const yr = Number(m[1]);
  const mo = Number(m[2]);
  if (yr < 2000 || yr > 2100 || mo < 1 || mo > 12) return "";
  return `${yr}-${String(mo).padStart(2, "0")}`;
}

export function formatExpiryMonth(ym: string | null | undefined, shortYear = false): string {
  const norm = normalizeExpiryMonth(ym);
  if (!norm) return "No Expiry";
  const [yrStr, moStr] = norm.split("-");
  const moIdx = Number(moStr) - 1;
  const mon = MONTH_SHORT_NAMES[moIdx] || moStr;
  return shortYear ? `${mon} ${yrStr.slice(-2)}` : `${mon} ${yrStr}`;
}

/**
 * Computes signed days left until the last day of the given YYYY-MM expiry month (GMT+8).
 * Returns null if no expiry month is set.
 */
export function getExpiryDaysLeft(ym: string | null | undefined, nowMs = Date.now()): number | null {
  const norm = normalizeExpiryMonth(ym);
  if (!norm) return null;
  const [yr, mo] = norm.split("-").map(Number);
  // Last millisecond of expiry month in GMT+8: 1st of next month 00:00+08:00 minus 1ms
  const endOfMonthMs = Date.UTC(yr, mo, 1, -8, 0, 0) - 1;
  return Math.ceil((endOfMonthMs - nowMs) / 86_400_000);
}

export function getWindowMaxDays(windowFilter: ExpiryWindowFilter): number | null {
  switch (windowFilter) {
    case "1M":
      return 31;
    case "3M":
      return 92;
    case "6M":
      return 184;
    case "12M":
      return 366;
    default:
      return null;
  }
}

export function matchesExpiryWindow(
  ym: string | null | undefined,
  windowFilter: ExpiryWindowFilter,
  nowMs = Date.now()
): boolean {
  if (windowFilter === "ALL") return true;
  const days = getExpiryDaysLeft(ym, nowMs);
  if (days === null) return false;
  const maxDays = getWindowMaxDays(windowFilter);
  if (maxDays === null) return true;
  return days <= maxDays;
}

export function computeDiscrepancy(systemQtyEa: number, countedQtyEa: number | null): {
  discrepancy_ea: number;
  discrepancy_pct: number;
  requires_reason: boolean;
} {
  const sys = Number(systemQtyEa) || 0;
  if (countedQtyEa === null || countedQtyEa === undefined) {
    return { discrepancy_ea: 0, discrepancy_pct: 0, requires_reason: false };
  }
  const cnt = Number(countedQtyEa) || 0;
  const diff = cnt - sys;
  let pct = 0;
  if (sys > 0) {
    pct = Math.round((Math.abs(diff) / sys) * 10000) / 100;
  } else if (diff !== 0) {
    pct = 100;
  }
  return {
    discrepancy_ea: diff,
    discrepancy_pct: pct,
    requires_reason: pct > 3,
  };
}

/**
 * Safe recursive-descent arithmetic expression evaluator for Quick Calc.
 * Supports +, -, *, /, parentheses, and decimals without eval() or Function().
 */
export function evaluateQuickCalc(raw: string): number | null {
  const cleaned = String(raw || "")
    .replace(/×/g, "*")
    .replace(/÷/g, "/")
    .replace(/\s+/g, "");
  if (!cleaned || !/^[0-9+\-*/().]+$/.test(cleaned)) return null;

  let pos = 0;
  const peek = () => cleaned[pos] || "";

  const parseExpression = (): number => {
    let left = parseTerm();
    while (peek() === "+" || peek() === "-") {
      const op = cleaned[pos++];
      const right = parseTerm();
      left = op === "+" ? left + right : left - right;
    }
    return left;
  };

  const parseTerm = (): number => {
    let left = parseFactor();
    while (peek() === "*" || peek() === "/") {
      const op = cleaned[pos++];
      const right = parseFactor();
      if (op === "/") {
        if (right === 0) throw new Error("Division by zero");
        left = left / right;
      } else {
        left = left * right;
      }
    }
    return left;
  };

  const parseFactor = (): number => {
    if (peek() === "+") {
      pos++;
      return parseFactor();
    }
    if (peek() === "-") {
      pos++;
      return -parseFactor();
    }
    if (peek() === "(") {
      pos++;
      const val = parseExpression();
      if (peek() !== ")") throw new Error("Unclosed parenthesis");
      pos++;
      return val;
    }
    const start = pos;
    let hasDot = false;
    while (pos < cleaned.length) {
      const ch = cleaned[pos];
      if (ch >= "0" && ch <= "9") {
        pos++;
      } else if (ch === "." && !hasDot) {
        hasDot = true;
        pos++;
      } else {
        break;
      }
    }
    if (pos === start) throw new Error("Expected number");
    const num = Number(cleaned.slice(start, pos));
    if (!Number.isFinite(num)) throw new Error("Invalid number");
    return num;
  };

  try {
    const val = parseExpression();
    if (pos !== cleaned.length || !Number.isFinite(val)) return null;
    return Math.round(val * 100) / 100;
  } catch {
    return null;
  }
}

export function compressImageFileToDataUrl(
  file: File,
  maxDim = 1280,
  quality = 0.78
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Failed to read image file."));
    reader.onload = () => {
      const rawUrl = String(reader.result || "");
      const img = new Image();
      img.onerror = () => resolve(rawUrl);
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(rawUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.src = rawUrl;
    };
    reader.readAsDataURL(file);
  });
}

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Failed to read file."));
    reader.readAsDataURL(file);
  });
}

export function resolveProductImageUrl(rawUrl: string | null | undefined, apiBase = ""): string {
  const link = String(rawUrl || "").trim();
  if (!link) return "";
  if (link.includes("drive.google.com") || link.includes("googleusercontent.com")) {
    let fileId = "";
    if (link.includes("/d/")) fileId = link.split("/d/")[1]?.split("/")[0] || "";
    else if (link.includes("id=")) fileId = link.split("id=")[1]?.split("&")[0] || "";
    if (fileId) return `https://drive.google.com/thumbnail?id=${fileId}&sz=w240`;
  }
  if (link.startsWith("http://") || link.startsWith("https://") || link.startsWith("data:")) {
    return link;
  }
  if (link.startsWith("/") && apiBase) {
    return `${apiBase.replace(/\/+$/, "")}${link}`;
  }
  return link;
}
