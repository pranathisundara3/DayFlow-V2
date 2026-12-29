// Cross-platform: static-export build for Tauri (sets TAURI_BUILD=1).
import { spawnSync } from "node:child_process";
const r = spawnSync("npx", ["next", "build", "--webpack"], {
  stdio: "inherit",
  shell: true,
  env: { ...process.env, TAURI_BUILD: "1" },
});
process.exit(r.status ?? 1);
