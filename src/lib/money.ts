/** Amounts are stored as integers in the currency's minor unit (kobo, cents; UGX and RWF have none). */
export function currencyDecimals(currency: string): number {
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}
export const toMinor = (major: number, currency: string) => Math.round(major * 10 ** currencyDecimals(currency));
export const toMajor = (minor: number | bigint, currency: string) => Number(minor) / 10 ** currencyDecimals(currency);

export function formatMoney(minor: number | bigint, currency: string): string {
  const major = toMajor(minor, currency);
  try {
    return new Intl.NumberFormat("en", {
      style: "currency",
      currency,
      currencyDisplay: "narrowSymbol",
      minimumFractionDigits: Number.isInteger(major) ? 0 : undefined,
    }).format(major);
  } catch {
    return `${currency} ${major}`;
  }
}

export const COUNTRIES: Record<string, { name: string; currency: string; timezone: string }> = {
  NG: { name: "Nigeria", currency: "NGN", timezone: "Africa/Lagos" },
  GH: { name: "Ghana", currency: "GHS", timezone: "Africa/Accra" },
  KE: { name: "Kenya", currency: "KES", timezone: "Africa/Nairobi" },
  ZA: { name: "South Africa", currency: "ZAR", timezone: "Africa/Johannesburg" },
  UG: { name: "Uganda", currency: "UGX", timezone: "Africa/Kampala" },
  TZ: { name: "Tanzania", currency: "TZS", timezone: "Africa/Dar_es_Salaam" },
  RW: { name: "Rwanda", currency: "RWF", timezone: "Africa/Kigali" },
  ZM: { name: "Zambia", currency: "ZMW", timezone: "Africa/Lusaka" },
  ET: { name: "Ethiopia", currency: "ETB", timezone: "Africa/Addis_Ababa" },
  EG: { name: "Egypt", currency: "EGP", timezone: "Africa/Cairo" },
  MA: { name: "Morocco", currency: "MAD", timezone: "Africa/Casablanca" },
  SN: { name: "Senegal", currency: "XOF", timezone: "Africa/Dakar" },
  CI: { name: "Côte d'Ivoire", currency: "XOF", timezone: "Africa/Abidjan" },
  CM: { name: "Cameroon", currency: "XAF", timezone: "Africa/Douala" },
  SL: { name: "Sierra Leone", currency: "SLE", timezone: "Africa/Freetown" },
  LR: { name: "Liberia", currency: "USD", timezone: "Africa/Monrovia" },
  GM: { name: "The Gambia", currency: "GMD", timezone: "Africa/Banjul" },
  MW: { name: "Malawi", currency: "MWK", timezone: "Africa/Blantyre" },
  MZ: { name: "Mozambique", currency: "MZN", timezone: "Africa/Maputo" },
  BW: { name: "Botswana", currency: "BWP", timezone: "Africa/Gaborone" },
  NA: { name: "Namibia", currency: "NAD", timezone: "Africa/Windhoek" },
  ZW: { name: "Zimbabwe", currency: "USD", timezone: "Africa/Harare" },
  OTHER: { name: "Other", currency: "USD", timezone: "UTC" },
};
