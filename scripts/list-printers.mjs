#!/usr/bin/env node
/**
 * WINDOWS_PRINTER_NAME .env değerinin Ayarlar ile birebir eşleşmesi gerekir.
 * Bu betik PowerShell'deki yazıcı adlarını listeler.
 */
import { execFile as execFileCallback } from "child_process";
import { promisify } from "util";

const execFile = promisify(execFileCallback);

const cmd = "Get-Printer | Select-Object -ExpandProperty Name | ForEach-Object { $_ }";
try {
  const { stdout, stderr } = await execFile(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", cmd],
    { windowsHide: true, encoding: "utf8" },
  );
  if (stderr?.trim()) console.error(stderr);
  console.log("[list-printers] Windows yazici adlari (WINDOWS_PRINTER_NAME icin tam metin kopyala):\n");
  console.log(stdout?.trim() || "(bos)");
} catch (e) {
  console.error("[list-printers] Hata:", e instanceof Error ? e.message : e);
  process.exit(1);
}
