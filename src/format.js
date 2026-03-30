/**
 * @param {import('./types.js').Order} order
 * @param {import('./types.js').OrderItem[]} [items]
 */
export function buildTextReceipt(order, items = order.items) {
  const lines = [
    `=== Siparis ${order.id.slice(-8)} ===`,
    `Masa: ${order.tableLabel}`,
    `Kaynak: ${order.source}`,
    `Durum: ${order.status}`,
    new Date(order.createdAt).toLocaleString("tr-TR"),
    "---",
    ...items.map((i) => `${i.quantity}x ${i.productName}${i.note ? ` (${i.note})` : ""}`),
    "---",
    `Toplam: ${order.total} TL`,
    "",
  ];
  return lines.join("\n");
}

const ESC = 0x1b;
const GS = 0x1d;

/**
 * Basit ESC/POS (UTF-8; yazıcı modeline göre Türkçe karakter desteği değişir).
 * @param {import('./types.js').Order} order
 * @param {import('./types.js').OrderItem[]} [items]
 */
export function buildEscPosBuffer(order, items = order.items) {
  const parts = [];
  parts.push(Buffer.from([ESC, 0x40]));
  parts.push(Buffer.from([ESC, 0x45, 0x01]));
  parts.push(Buffer.from(`Siparis ${order.id.slice(-8)}\n`, "utf8"));
  parts.push(Buffer.from([ESC, 0x45, 0x00]));
  parts.push(Buffer.from(`${order.tableLabel}\n`, "utf8"));
  parts.push(Buffer.from(`${new Date(order.createdAt).toLocaleString("tr-TR")}\n`, "utf8"));
  parts.push(Buffer.from("--------------------------------\n", "utf8"));
  for (const i of items) {
    parts.push(Buffer.from(`${i.quantity}x ${i.productName}\n`, "utf8"));
  }
  parts.push(Buffer.from("--------------------------------\n", "utf8"));
  parts.push(Buffer.from([0x0a, 0x0a]));
  parts.push(Buffer.from([GS, 0x56, 0x00]));
  return Buffer.concat(parts);
}

/**
 * Windows PowerShell `Out-Printer` için CRLF metin (EPSON vb. sürücü kuyruğu).
 * @param {import('./types.js').Order} order
 * @param {import('./types.js').OrderItem[]} [items]
 */
/**
 * @param {import('./types.js').Order} order
 * @param {import('./types.js').OrderItem[]} [items]
 * @param {{ ticketLabel?: string; stationTitle?: string }} [meta]
 */
export function buildWinPrinterText(order, items = order.items, meta = {}) {
  const banner = (meta.ticketLabel || meta.stationTitle || "SIPARIS").trim();
  const noteParts = items.map((i) => i.note?.trim()).filter(Boolean);
  const notLine = noteParts.length ? noteParts.join("; ") : "";
  const lines = [
    "================================",
    banner,
    "================================",
    `MASA: ${order.tableLabel}`,
    `SAAT: ${new Date(order.createdAt).toLocaleTimeString("tr-TR")}`,
    "================================",
    ...items.map((u) => `${u.quantity}x  ${u.productName}`),
    "================================",
    notLine ? `NOT: ${notLine}` : "",
    "",
    "",
    "",
  ];
  return lines.join("\r\n");
}
