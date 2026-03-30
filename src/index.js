import { spawnSync } from "child_process";
import fs from "fs";
import http from "http";
import path from "path";
import { WebSocketServer } from "ws";
import { PRINT_AGENT_DIR } from "./load-env.js";
import { isPhysicalPrintEnabled } from "./print-flags.js";
import { groupOrderItemsByTarget, loadRoutesFile } from "./routing.js";
import { sendToTarget } from "./outputs.js";

const rootDir = PRINT_AGENT_DIR;

const API_BASE_URL = process.env.API_BASE_URL || "http://localhost:4000/api/v1";
const POLL_MS = Number(process.env.POLL_MS || 2000);
const OUTPUT_MODE = (process.env.OUTPUT_MODE || "console").trim().toLowerCase();
const SKIP_EXISTING_ON_START = process.env.SKIP_EXISTING_ON_START !== "false";
const ENABLE_WS_HUB = process.env.ENABLE_WS_HUB === "true";
const WS_HUB_PORT = Number(process.env.WS_HUB_PORT || 8765);
const ROUTES_FILE = path.isAbsolute(process.env.ROUTES_FILE || "")
  ? process.env.ROUTES_FILE
  : path.join(rootDir, process.env.ROUTES_FILE || "routes.json");
const OUTPUT_FILE = process.env.OUTPUT_FILE || "./out/receipts.log";
const PRINTER_HOST = process.env.PRINTER_HOST;
const PRINTER_PORT = Number(process.env.PRINTER_PORT || 9100);
const TCP_USE_ESCPOS = process.env.TCP_USE_ESCPOS !== "false";
const WINDOWS_PRINTER_NAME = process.env.WINDOWS_PRINTER_NAME;
const PHYSICAL_PRINT = isPhysicalPrintEnabled();
const ALLOW_DUPLICATE_AGENT = process.env.PRINT_AGENT_ALLOW_DUPLICATE === "true";

const lockPath = path.join(rootDir, ".print-agent.lock");

function tryOpenLock() {
  try {
    return fs.openSync(lockPath, "wx");
  } catch {
    return null;
  }
}

/** Windows'ta process.kill guvenilir degil; tasklist ile PID var mi bak. */
function processPidAlive(pid) {
  if (process.platform === "win32") {
    const r = spawnSync("tasklist", ["/FI", `PID eq ${pid}`, "/NH"], {
      encoding: "utf8",
      windowsHide: true,
    });
    const out = (r.stdout || "").trim();
    if (!out) return false;
    if (/INFO:|Bilgi:/i.test(out)) return false;
    return out.includes(String(pid));
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return /** @type {NodeJS.ErrnoException} */ (e).code !== "ESRCH";
  }
}

/** taskkill /F gibi aniden sonlanmada kilit kalir; PID artik yoksa kilidi sil. */
function removeStaleLockIfAny() {
  try {
    const raw = fs.readFileSync(lockPath, "utf8").trim();
    const oldPid = Number(raw);
    if (!Number.isInteger(oldPid) || oldPid <= 0) {
      fs.unlinkSync(lockPath);
      return;
    }
    if (!processPidAlive(oldPid)) {
      fs.unlinkSync(lockPath);
      console.warn("[print-agent] Eski kilit (PID artik yok) silindi:", lockPath);
    }
  } catch {
    /* dosya yok veya okunamadi */
  }
}

if (!ALLOW_DUPLICATE_AGENT) {
  let lockFd = tryOpenLock();
  if (!lockFd) {
    removeStaleLockIfAny();
    lockFd = tryOpenLock();
  }
  if (!lockFd) {
    console.error(
      "[print-agent] Kilit dosyasi var — baska bir print-agent calisiyor olabilir (.print-agent.lock). Tum node print-agent sureclerini kapatip kilidi silin, veya PRINT_AGENT_ALLOW_DUPLICATE=true (onerilmez).",
    );
    process.exit(1);
  }
  fs.writeSync(lockFd, String(process.pid), 0, "utf8");
  const unlock = () => {
    try {
      fs.closeSync(lockFd);
      fs.unlinkSync(lockPath);
    } catch {
      /* ignore */
    }
  };
  process.on("exit", unlock);
  process.on("SIGINT", () => {
    unlock();
    process.exit(0);
  });
  process.on("SIGTERM", () => {
    unlock();
    process.exit(0);
  });
}

const seen = new Set();
let primed = false;

/** @type {WebSocketServer | null} */
let wss = null;

if (ENABLE_WS_HUB) {
  const staticDir = path.join(rootDir, "static");
  const server = http.createServer((req, res) => {
    const url = (req.url || "/").split("?")[0];
    const staticPages = {
      "/": "kds.html",
      "/kds": "kds.html",
      "/kds/bar": "bar.html",
      "/kds/mutfak": "mutfak.html",
    };
    const fileName = staticPages[url];
    if (fileName) {
      const htmlPath = path.join(staticDir, fileName);
      if (!fs.existsSync(htmlPath)) {
        res.writeHead(500);
        res.end(`${fileName} missing`);
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      fs.createReadStream(htmlPath).pipe(res);
    } else {
      res.writeHead(404);
      res.end();
    }
  });

  const socketServer = new WebSocketServer({ server });
  socketServer.on("error", (err) => {
    console.warn("[kds-hub] WebSocket sunucu hatasi:", err.message);
  });

  server.once("error", (err) => {
    const code = "code" in err ? err.code : "";
    const hint =
      code === "EADDRINUSE"
        ? `Port ${WS_HUB_PORT} baska bir print-agent veya surec tarafindan kullaniliyor.`
        : "";
    console.warn(`[kds-hub] Acilamadi (${WS_HUB_PORT}): ${err.message}. ${hint} Siparis/yazdirma calismaya devam eder.`);
    try {
      socketServer.close();
    } catch {
      /* ignore */
    }
    wss = null;
  });

  wss = socketServer;
  server.listen(WS_HUB_PORT, () => {
    console.log(`[kds-hub] http://localhost:${WS_HUB_PORT}/kds`);
    console.log(`[kds-hub] Bar: http://localhost:${WS_HUB_PORT}/kds/bar`);
    console.log(`[kds-hub] Mutfak: http://localhost:${WS_HUB_PORT}/kds/mutfak`);
  });
}

/**
 * @param {import('./types.js').Order} order
 */
function broadcast(order) {
  if (!wss) return;
  const msg = JSON.stringify({ type: "new_order", order });
  for (const client of wss.clients) {
    if (client.readyState === 1) client.send(msg);
  }
}

/**
 * @param {import('./types.js').Order} order
 * @param {import('./types.js').OrderItem[]} items
 * @param {{ station?: string; ticketLabel?: string }} target
 */
function broadcastStation(order, items, target) {
  if (!wss) return;
  const station = (target.station || "genel").trim().toLowerCase();
  const msg = JSON.stringify({
    type: "station_ticket",
    station,
    ticketLabel: target.ticketLabel || station,
    order: {
      id: order.id,
      tableLabel: order.tableLabel,
      createdAt: order.createdAt,
      items,
    },
  });
  for (const client of wss.clients) {
    if (client.readyState === 1) client.send(msg);
  }
}

async function fetchOrders() {
  const res = await fetch(`${API_BASE_URL}/orders`);
  if (!res.ok) throw new Error(`GET /orders ${res.status}`);
  const data = await res.json();
  return data.orders || [];
}

/** API bazen category alanini farkli iletir; satirlarin mutlaka productCategory tasimasi icin. */
function enrichOrderForAgent(order) {
  return {
    ...order,
    items: (order.items || []).map((it) => {
      const pc = it.productCategory ?? it.category;
      const s = pc != null ? String(pc).trim() : "";
      return { ...it, productCategory: s || undefined };
    }),
  };
}

let routesConfig = null;
if (OUTPUT_MODE === "multi") {
  if (!fs.existsSync(ROUTES_FILE)) {
    console.error(`ROUTES_FILE missing: ${ROUTES_FILE}`);
    process.exit(1);
  }
  routesConfig = loadRoutesFile(ROUTES_FILE);
}

/**
 * @param {import('./types.js').Order} order
 */
function printerOptsForTarget(target) {
  if (target.type === "tcp") {
    return { escpos: TCP_USE_ESCPOS };
  }
  return {};
}

async function handleOrder(order) {
  if (OUTPUT_MODE !== "multi") {
    broadcast(order);
  }

  if (OUTPUT_MODE === "console") {
    if (PHYSICAL_PRINT) await sendToTarget(order, order.items, { type: "console" });
    return;
  }
  if (OUTPUT_MODE === "file") {
    if (PHYSICAL_PRINT) {
      const fp = path.isAbsolute(OUTPUT_FILE) ? OUTPUT_FILE : path.join(rootDir, OUTPUT_FILE);
      await sendToTarget(order, order.items, { type: "file", path: fp });
    }
    return;
  }
  if (OUTPUT_MODE === "tcp") {
    if (PHYSICAL_PRINT) {
      if (!PRINTER_HOST) {
        throw new Error("PRINTER_HOST required for OUTPUT_MODE=tcp");
      }
      await sendToTarget(
        order,
        order.items,
        { type: "tcp", host: PRINTER_HOST, port: PRINTER_PORT },
        { escpos: TCP_USE_ESCPOS },
      );
    }
    return;
  }
  if (OUTPUT_MODE === "win_printer") {
    if (PHYSICAL_PRINT) {
      if (!WINDOWS_PRINTER_NAME?.trim()) {
        throw new Error("WINDOWS_PRINTER_NAME required for OUTPUT_MODE=win_printer");
      }
      await sendToTarget(order, order.items, {
        type: "win_printer",
        printerName: WINDOWS_PRINTER_NAME.trim(),
      });
    }
    return;
  }
  if (OUTPUT_MODE === "multi" && routesConfig) {
    const groups = groupOrderItemsByTarget(order, routesConfig);
    const summary = groups.map((g) => `${g.target.station ?? "?"}:${g.items.length}`).join(" ");
    console.log(`[print-agent] Bolme ${order.id.slice(-10)} → ${summary}`);
    for (const g of groups) {
      if (g.items.length === 0) continue;
      const t = { ...g.target };
      if (t.type === "file" && t.path && !path.isAbsolute(t.path)) {
        t.path = path.join(rootDir, t.path);
      }
      broadcastStation(order, g.items, t);
      if (PHYSICAL_PRINT) await sendToTarget(order, g.items, t, printerOptsForTarget(t));
    }
    return;
  }
  throw new Error(`Unknown OUTPUT_MODE: ${OUTPUT_MODE}`);
}

let tickBusy = false;

async function tick() {
  if (tickBusy) return;
  tickBusy = true;
  try {
    const orders = await fetchOrders();
    const sorted = [...orders].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

    if (!primed) {
      if (SKIP_EXISTING_ON_START) {
        for (const o of sorted) seen.add(o.id);
        console.log(`[print-agent] Baslangic: ${seen.size} mevcut siparis atlandi (SKIP_EXISTING_ON_START=true).`);
      }
      primed = true;
    }

    for (const order of sorted) {
      if (seen.has(order.id)) continue;
      /* Yazdirma await uzun surer; seen sonra eklenirse bir sonraki tick ayni siparisi tekrar alirdi. */
      seen.add(order.id);
      const o = enrichOrderForAgent(order);
      console.log(`[print-agent] Yeni siparis: ${o.id} (${o.tableLabel})`);
      try {
        await handleOrder(o);
        console.log(`[print-agent] Siparis islendi (yazdirildi/kaydedildi): ${order.id.slice(-12)}`);
      } catch (e) {
        seen.delete(order.id);
        const msg = e instanceof Error ? e.message : String(e);
        console.error(
          `[print-agent] Siparis yazdirilamadi, sonraki turda tekrar denenecek: ${order.id} (${order.tableLabel})`,
          msg,
        );
      }
    }
  } catch (e) {
    console.error("[print-agent]", e instanceof Error ? e.message : e);
  } finally {
    tickBusy = false;
  }
}

console.log(`[print-agent] API=${API_BASE_URL} mode=${OUTPUT_MODE} poll=${POLL_MS}ms`);
if (OUTPUT_MODE === "tcp" && PRINTER_HOST) {
  console.log(`[print-agent] Yazici=${PRINTER_HOST}:${PRINTER_PORT} ESC/POS=${TCP_USE_ESCPOS}`);
}
if (OUTPUT_MODE === "win_printer" && WINDOWS_PRINTER_NAME) {
  console.log(`[print-agent] Windows yazici='${WINDOWS_PRINTER_NAME.trim()}'`);
}
if (OUTPUT_MODE === "multi" && routesConfig) {
  console.log(`[print-agent] multi mod: ${ROUTES_FILE}`);
}
console.log(
  `[print-agent] PHYSICAL_PRINT=${PHYSICAL_PRINT} (${PHYSICAL_PRINT ? "yazici acik" : "sadece KDS, yazici kapali"})`,
);
setInterval(tick, POLL_MS);
void tick();
