import { cp, mkdir, readdir, writeFile } from "node:fs/promises";
import path from "node:path";

const dist = path.join(process.cwd(), "dist");
const esm = path.join(dist, "esm");
const cjs = path.join(dist, "cjs");

async function copyDeclarations(source, destination) {
  for (const entry of await readdir(source, { withFileTypes: true })) {
    const sourcePath = path.join(source, entry.name);
    const destinationPath = path.join(destination, entry.name);

    if (entry.isDirectory()) {
      await copyDeclarations(sourcePath, destinationPath);
    } else if (entry.isFile() && entry.name.endsWith(".d.ts")) {
      await mkdir(destination, { recursive: true });
      await cp(sourcePath, destinationPath);
    }
  }
}

await mkdir(esm, { recursive: true });
await mkdir(cjs, { recursive: true });

await copyDeclarations(esm, cjs);

await writeFile(
  path.join(esm, "package.json"),
  `${JSON.stringify({ type: "module" }, null, 2)}\n`
);
await writeFile(
  path.join(cjs, "package.json"),
  `${JSON.stringify({ type: "commonjs" }, null, 2)}\n`
);
