// Type-checks the project after a .ts/.tsx edit; exit 2 feeds the errors back to Claude.
import { spawnSync } from "node:child_process";

const input = JSON.parse(await new Promise((r) => { let s = ""; process.stdin.on("data", (c) => (s += c)).on("end", () => r(s)); }));
if (!/\.tsx?$/.test(input.tool_input?.file_path ?? "")) process.exit(0);
const r = spawnSync("npx", ["tsc", "--noEmit"], { encoding: "utf8", shell: true });
if (r.status !== 0) {
  console.error((r.stdout + r.stderr).split("\n").slice(0, 30).join("\n"));
  process.exit(2);
}
