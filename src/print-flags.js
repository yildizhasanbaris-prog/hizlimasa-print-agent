import "./load-env.js";

/** Tırnaklı .env degerleri ("false") ve kapalı anlamlar */
export function isPhysicalPrintEnabled() {
  const raw = process.env.PHYSICAL_PRINT;
  if (raw === undefined || raw === null || String(raw).trim() === "") return true;
  let v = String(raw).trim().replace(/^["']|["']$/g, "").trim().toLowerCase();
  if (["false", "0", "off", "no", "hayir", "kapali", "disabled"].includes(v)) return false;
  if (["true", "1", "on", "yes", "evet", "acik", "enabled"].includes(v)) return true;
  return true;
}
