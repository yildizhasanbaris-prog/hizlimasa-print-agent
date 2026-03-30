import fs from "fs";

/** DB'deki kategori ile routes.json'daki yazımı hizala (İçecek / Icecek / ICECEK vb.). */
function normalizeCategoryKey(s) {
  let t = String(s ?? "").trim().toLocaleLowerCase("tr-TR");
  t = t.replace(/ı/g, "i");
  t = t.replace(/ğ/g, "g").replace(/ü/g, "u").replace(/ş/g, "s").replace(/ö/g, "o").replace(/ç/g, "c");
  return t;
}

/** Urun adindan kelime cikar (cay / latte yanlis pozitif olmasin diye). */
function productNameTokens(item) {
  const nameKey = normalizeCategoryKey(item.productName || "");
  return new Set(nameKey.split(/[^a-z0-9]+/).filter(Boolean));
}

/**
 * Kural: asagidakilerden herhangi biri tutarsa eslesir (OR).
 * @param {import('./types.js').OrderItem} item
 * @param {{
 *   productNameContains?: string;
 *   productCategoryIn?: string[];
 *   productCategoryIncludesAny?: string[];
 *   productNameWordsAny?: string[];
 * }} match
 */
function itemMatches(item, match) {
  if (!match) return true;

  const cat = (item.productCategory || "").trim();
  const catKey = cat ? normalizeCategoryKey(cat) : "";

  if (match.productCategoryIn?.length && catKey) {
    if (match.productCategoryIn.some((c) => normalizeCategoryKey(c) === catKey)) return true;
  }

  if (match.productCategoryIncludesAny?.length && catKey) {
    const needles = match.productCategoryIncludesAny.map((n) => normalizeCategoryKey(n)).filter(Boolean);
    if (needles.some((n) => catKey.includes(n))) return true;
  }

  if (match.productNameWordsAny?.length) {
    const words = productNameTokens(item);
    if (match.productNameWordsAny.some((w) => words.has(normalizeCategoryKey(w)))) return true;
  }

  const name = (item.productName || "").toLowerCase();
  if (match.productNameContains) {
    if (name.includes(String(match.productNameContains).toLowerCase())) return true;
  }

  return false;
}

/**
 * @typedef {object} RouteRule
 * @property {{ productNameContains?: string; productCategoryIn?: string[]; productCategoryIncludesAny?: string[]; productNameWordsAny?: string[] }} match
 * @property {{ type: string; host?: string; port?: number; path?: string; printerName?: string; station?: string; ticketLabel?: string }} target
 */

/**
 * @param {string} filePath
 */
export function loadRoutesFile(filePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  const data = JSON.parse(raw);
  if (!data.default || !data.default.type) {
    throw new Error("routes.json: 'default' target required");
  }
  return {
    defaultTarget: data.default,
    rules: /** @type {RouteRule[]} */ (data.rules || []),
  };
}

/**
 * Ürün satırlarını kurala göre grupla; eşleşmeyenler default hedefe.
 * @param {import('./types.js').Order} order
 * @param {{ defaultTarget: object; rules: RouteRule[] }} config
 */
export function groupOrderItemsByTarget(order, config) {
  /** @type {Map<string, { target: object; items: import('./types.js').OrderItem[] }>} */
  const map = new Map();

  function keyForTarget(t) {
    if (t.type === "tcp") return `tcp:${t.host}:${t.port ?? 9100}`;
    if (t.type === "file") return `file:${t.path}`;
    if (t.type === "win_printer") {
      const n = (t.printerName || "env").trim();
      const s = (t.station || t.ticketLabel || "default").trim();
      return `win:${n}:${s}`;
    }
    return `console`;
  }

  function add(target, item) {
    const k = keyForTarget(target);
    let g = map.get(k);
    if (!g) {
      g = { target, items: [] };
      map.set(k, g);
    }
    g.items.push(item);
  }

  for (const item of order.items) {
    let matched = false;
    for (const rule of config.rules) {
      if (itemMatches(item, rule.match)) {
        add(rule.target, item);
        matched = true;
        break;
      }
    }
    if (!matched) {
      add(config.defaultTarget, item);
    }
  }

  return [...map.values()];
}
