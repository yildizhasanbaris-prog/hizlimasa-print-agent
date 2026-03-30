import fs from "fs";
import path from "path";
import net from "net";
import os from "os";
import { execFile as execFileCallback } from "child_process";
import { promisify } from "util";
import { isPhysicalPrintEnabled } from "./print-flags.js";
import { buildTextReceipt, buildEscPosBuffer, buildWinPrinterText } from "./format.js";

const execFile = promisify(execFileCallback);

const TCP_CONNECT_MS = Number(process.env.TCP_CONNECT_MS || 8000);
const WIN_PRINTER_TIMEOUT_MS = Number(process.env.WIN_PRINTER_TIMEOUT_MS || 120000);

/** PowerShell tek tırnak içi kaçış */
function psEscapeSingle(s) {
  return s.replace(/'/g, "''");
}

/**
 * @param {string} filePath
 */
function ensureDir(filePath) {
  const dir = path.dirname(filePath);
  if (dir && dir !== "." && !fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

/**
 * @param {import('./types.js').Order} order
 * @param {import('./types.js').OrderItem[]} items
 * @param {{ type: string; host?: string; port?: number; path?: string; printerName?: string }} target
 * @param {{ escpos?: boolean; connectTimeoutMs?: number }} opts
 */
export async function sendToTarget(order, items, target, opts = {}) {
  if (!isPhysicalPrintEnabled()) return;

  const useEscpos = opts.escpos !== false && target.type === "tcp";
  const connectTimeoutMs = opts.connectTimeoutMs ?? TCP_CONNECT_MS;

  switch (target.type) {
    case "console": {
      const text = buildTextReceipt(order, items);
      console.log(text);
      console.log("---");
      return;
    }
    case "file": {
      const fp = target.path || "./out/receipts.log";
      ensureDir(fp);
      const text = buildTextReceipt(order, items);
      fs.appendFileSync(fp, text + "\n", "utf8");
      return;
    }
    case "tcp": {
      const host = target.host;
      const port = target.port ?? 9100;
      if (!host) throw new Error("tcp target requires host");
      const payload = useEscpos ? buildEscPosBuffer(order, items) : Buffer.from(buildTextReceipt(order, items), "utf8");
      await new Promise((resolve, reject) => {
        const socket = net.connect(port, host);
        let settled = false;
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          socket.destroy();
          reject(new Error(`TCP baglanti zaman asimi ${host}:${port} (${connectTimeoutMs}ms)`));
        }, connectTimeoutMs);

        const finish = (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (err) reject(err);
          else resolve();
        };

        socket.on("connect", () => {
          socket.write(payload, (writeErr) => {
            if (writeErr) {
              socket.destroy();
              finish(writeErr);
              return;
            }
            socket.end();
          });
        });
        socket.on("error", (e) => finish(e));
        socket.on("close", () => finish());
      });
      return;
    }
    case "win_printer": {
      const printerName = target.printerName || process.env.WINDOWS_PRINTER_NAME;
      if (!printerName?.trim()) {
        throw new Error("win_printer: WINDOWS_PRINTER_NAME veya target.printerName gerekli");
      }
      const metin = buildWinPrinterText(order, items, {
        ticketLabel: target.ticketLabel || target.station,
      });
      const safeId = order.id.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 48);
      const tmpFile = path.join(os.tmpdir(), `hizlimasa-${safeId}-${Date.now()}.txt`);
      fs.writeFileSync(tmpFile, metin, "utf8");
      try {
        const cmd =
          `Get-Content -LiteralPath '${psEscapeSingle(tmpFile)}' -Encoding UTF8 | Out-Printer -Name '${psEscapeSingle(printerName.trim())}'`;
        const { stdout, stderr } = await execFile(
          "powershell.exe",
          ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", cmd],
          {
            windowsHide: true,
            timeout: WIN_PRINTER_TIMEOUT_MS,
            encoding: "utf8",
          },
        );
        const errStr = typeof stderr === "string" ? stderr : stderr?.toString?.() ?? "";
        const outStr = typeof stdout === "string" ? stdout : stdout?.toString?.() ?? "";
        if (errStr.trim()) {
          console.warn("[print-agent] Out-Printer stderr:", errStr.trim());
        }
        if (outStr.trim()) {
          console.log("[print-agent] Out-Printer stdout:", outStr.trim());
        }
        console.log("[print-agent] Windows yaziciya gonderildi:", printerName.trim());
      } finally {
        try {
          fs.unlinkSync(tmpFile);
        } catch {
          /* ignore */
        }
      }
      return;
    }
    default:
      throw new Error(`Unknown target type: ${target.type}`);
  }
}
