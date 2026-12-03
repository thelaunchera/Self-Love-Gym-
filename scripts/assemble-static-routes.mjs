import { access, copyFile, cp, mkdir, readFile, rm } from "node:fs/promises";
import { resolve } from "node:path";

const root = process.cwd();
const dist = resolve(root, "dist");
const target = resolve(dist, "apps/self-love-gym");
await mkdir(target, { recursive: true });

const required = ["coach-desk.html", "favicon.svg", "manifest.json", "privacy.html", "terms.html"];
for (const file of required) {
  const source = resolve(dist, file);
  await access(source);
  await copyFile(source, resolve(target, file === "coach-desk.html" ? "index.html" : file));
}

await rm(resolve(target, "assets"), { recursive: true, force: true });
await cp(resolve(dist, "assets"), resolve(target, "assets"), { recursive: true });

const deployed = await readFile(resolve(target, "index.html"), "utf8");
if (!deployed.includes("<title>Self Love Gym | Coach Desk</title>")) {
  throw new Error("Standalone Coach Desk route does not contain the expected application entry.");
}
await access(resolve(target, "assets"));
console.log("Assembled standalone Coach Desk at /apps/self-love-gym/; landing page remains at /self-love-gym/.");
