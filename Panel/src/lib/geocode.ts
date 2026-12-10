import { apiFetch } from "./api";

export interface GeocodePinResult {
  coords: string;
  matchedLabel: string;
}

export async function lookupSingaporePin(params: {
  postalCode?: string;
  address?: string;
  locationName?: string;
}): Promise<GeocodePinResult | null> {
  const location_name = (params.locationName || "").trim();
  const delivery_address = (params.address || "").trim();
  const postal_code = (params.postalCode || "").trim();

  if (!location_name && !delivery_address && !postal_code) {
    return null;
  }

  const res = await apiFetch<{
    lat_lng?: string;
    place_name?: string;
  }>("/api/buyers/lookup-pin", {
    method: "POST",
    body: JSON.stringify({
      location_name,
      delivery_address,
      postal_code,
    }),
  });

  const coords = (res?.lat_lng || "").trim();
  if (!coords) return null;

  return {
    coords,
    matchedLabel: (res?.place_name || location_name || delivery_address || postal_code).trim(),
  };
}
