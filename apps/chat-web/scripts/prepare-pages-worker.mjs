import { copyFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const currentDir = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(currentDir, "..");
const sourceWorkerPath = resolve(appDir, "pages-worker.js");
const targetWorkerPath = resolve(appDir, "dist", "_worker.js");

await mkdir(dirname(targetWorkerPath), { recursive: true });
await copyFile(sourceWorkerPath, targetWorkerPath);

console.log(`Prepared Pages worker at ${targetWorkerPath}`);
