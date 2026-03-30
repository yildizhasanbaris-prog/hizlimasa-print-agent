#!/usr/bin/env node
/**
 * .env içindeki PRINTER_HOST / PRINTER_PORT ile TCP bağlantısını test eder.
 * PowerShell: Test-NetConnection -ComputerName IP -Port 9100
 */
import "dotenv/config";
import net from "net";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.join(__dirname, "..");
process.chdir(rootDir);

const host = process.env.PRINTER_HOST;
const port = Number(process.env.PRINTER_PORT || 9100);
const timeoutMs = Number(process.env.TCP_CONNECT_MS || 8000);

if (!host) {
  console.error("[check-printer] PRINTER_HOST .env içinde tanımlı değil.");
  process.exit(1);
}

console.log(`[check-printer] ${host}:${port} (${timeoutMs}ms timeout)...`);

try {
  await new Promise((resolve, reject) => {
    const socket = new net.Socket();
    const t = setTimeout(() => {
      socket.destroy();
      reject(new Error(`Zaman aşımı: ${host}:${port} (firewall / kapalı port / yanlış IP).`));
    }, timeoutMs);

    socket.connect(port, host, () => {
      clearTimeout(t);
      console.log("[check-printer] Bağlantı başarılı (port açık).");
      socket.destroy();
      resolve();
    });

    socket.on("error", (err) => {
      clearTimeout(t);
      reject(err);
    });
  });
} catch (err) {
  console.error("[check-printer] Hata:", err instanceof Error ? err.message : err);
  process.exit(1);
}
