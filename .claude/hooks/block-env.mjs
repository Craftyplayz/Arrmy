// Blocks edits to real .env files; .env.example stays editable.
import { basename } from "node:path";

const input = JSON.parse(await new Promise((r) => { let s = ""; process.stdin.on("data", (c) => (s += c)).on("end", () => r(s)); }));
const name = basename(input.tool_input?.file_path ?? "");
if (/^\.env(\..+)?$/.test(name) && name !== ".env.example") {
  console.error(`Blocked: ${name} holds real secrets. Edit .env.example, or ask the user to change it.`);
  process.exit(2);
}
