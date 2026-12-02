import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const publish = new URL("publish/", root);
const manifest = JSON.parse(await readFile(new URL("package.json", root), "utf8"));
const publishFields = [
  "name", "version", "description", "author", "license", "type",
  "main", "module", "types", "exports", "typesVersions", "files", "engines",
  "sideEffects", "dependencies", "peerDependencies", "peerDependenciesMeta",
  "repository", "homepage", "bugs", "keywords", "funding", "publishConfig",
];
const publishManifest = Object.fromEntries(
  publishFields
    .filter((field) => Object.hasOwn(manifest, field))
    .map((field) => [field, manifest[field]])
);

await rm(publish, { recursive: true, force: true });
await mkdir(publish);
for (const entry of ["dist", "README.md", "LICENSE", "CHANGELOG.md"]) {
  await cp(new URL(entry, root), new URL(entry, publish), { recursive: true });
}
await writeFile(new URL("package.json", publish), `${JSON.stringify(publishManifest, null, 2)}\n`);
console.log(`Prepared publish package: ${fileURLToPath(publish)}`);
