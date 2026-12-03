const number = new Intl.NumberFormat("en-US");
export function flybyDistance(ld: number, km: number) {
  const comparison = ld >= 0.475 && ld <= 0.525 ? "about halfway to the mean lunar distance" : `${ld.toFixed(2)} times the mean lunar distance`;
  return `${number.format(Math.round(km / 1000) * 1000)} km · ${comparison}`;
}
export function captureAge(clock: string | null | undefined, now: number) {
  const minutes = Math.floor((now - Date.parse(clock ?? "")) / 60000);
  if (!Number.isFinite(minutes)) return "Age unavailable";
  if (minutes < 0) return "Capture clock is ahead of this device";
  if (minutes < 1) return "Less than a minute old";
  if (minutes < 60) return `${minutes} min old`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours} h ${minutes % 60} min old` : `${Math.floor(hours / 24)} d ${hours % 24} h old`;
}
export function rarity(percentile: number) {
  return `Top ${(100 - percentile).toFixed(1)}% by rarity in the fitted reference, not danger`;
}
