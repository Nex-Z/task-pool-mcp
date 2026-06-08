#!/usr/bin/env node
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const script = join(__dirname, "..", "dist", "index.js");

const child = spawn(process.execPath, [script], {
  stdio: "inherit",
});

child.on("error", (err) => {
  console.error("Failed to start task-pool-mcp:", err);
  process.exit(1);
});

child.on("exit", (code) => {
  process.exit(code ?? 0);
});
