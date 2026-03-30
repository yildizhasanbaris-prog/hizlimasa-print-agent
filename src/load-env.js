import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";

const here = path.dirname(fileURLToPath(import.meta.url));
/** lab/print-agent — cwd'den bagimsiz */
export const PRINT_AGENT_DIR = path.join(here, "..");

dotenv.config({ path: path.join(PRINT_AGENT_DIR, ".env") });
