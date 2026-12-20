export interface CompanyDetails {
  company_name: string;
  reg_no: string;
  address: string;
  email: string;
  phone: string;
  updated_at?: number | null;
}

export const DEFAULT_COMPANY_DETAILS: CompanyDetails = {
  company_name: "HSG GLOBAL PTE LTD",
  reg_no: "201627632D",
  address: "NO. 9 EUNOS AVE 8A, #02-00, STIE BUILDING, SG 409461",
  email: "sales@hsg-global.com",
  phone: "+65 8089 2248",
};

let cachedCompanyDetails: { value: CompanyDetails; fetchedAt: number } | null = null;
const CACHE_TTL_MS = 10 * 60_000;

export function invalidateSharedCompanyDetailsCache(): void {
  cachedCompanyDetails = null;
}

export async function getSharedCompanyDetails(
  apiBase = "https://orbit.hsgglobalpteltd.workers.dev"
): Promise<CompanyDetails> {
  if (cachedCompanyDetails && Date.now() - cachedCompanyDetails.fetchedAt < CACHE_TTL_MS) {
    return cachedCompanyDetails.value;
  }
  try {
    const res = await fetch(`${apiBase}/api/company-details`);
    if (!res.ok) return DEFAULT_COMPANY_DETAILS;
    const data = (await res.json()) as Partial<CompanyDetails>;
    const normalized: CompanyDetails = {
      company_name: data.company_name || DEFAULT_COMPANY_DETAILS.company_name,
      reg_no: data.reg_no || DEFAULT_COMPANY_DETAILS.reg_no,
      address: data.address || DEFAULT_COMPANY_DETAILS.address,
      email: data.email || DEFAULT_COMPANY_DETAILS.email,
      phone: data.phone || DEFAULT_COMPANY_DETAILS.phone,
      updated_at: data.updated_at ?? null,
    };
    cachedCompanyDetails = { value: normalized, fetchedAt: Date.now() };
    return normalized;
  } catch {
    return DEFAULT_COMPANY_DETAILS;
  }
}
