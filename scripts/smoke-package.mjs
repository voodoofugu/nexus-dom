import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const directory = await mkdtemp(join(tmpdir(), "nexus-dom-package-"));
const packageSource = process.argv.includes("--staged")
  ? fileURLToPath(new URL("../publish/", import.meta.url))
  : fileURLToPath(new URL("../", import.meta.url));
const tsc = fileURLToPath(new URL("../node_modules/typescript/bin/tsc", import.meta.url));
const source = String.raw`
import { component, componentScope, createActs, createApp, store } from "nexus-dom";
import { jsx } from "nexus-dom/jsx-runtime";
import { jsxDEV } from "nexus-dom/jsx-dev-runtime";
import { renderToString } from "nexus-dom/server";

// @ts-expect-error Standalone integration is internal.
export type LegacyCore = typeof import("nexus-dom/core");

const message = store({ state: { text: "ready", visible: true } });
const view = componentScope({ message });
const Text = component((_, { text }: { text: string }) => jsx("p", { children: text }));
const Title = view(({ $, state }) =>
  $.message.visible.if(jsx(Text, { text: state.message.text }))
);
export const mount = (target: string | ParentNode) => createApp(jsx(Title, {}), target);
export function rejectsOldAppOptions() {
  // @ts-expect-error Application state is declared with store().
  return createApp({ state: { count: 0 } });
}
const app = createApp();
if ("view" in app || "$" in app || "nexus" in app || "list" in app) {
  throw new Error("Unexpected legacy app methods");
}
app.dispose();
const html = renderToString(jsxDEV(Title, {}));
if (html !== "<p>ready</p>") throw new Error("Unexpected SSR output: " + html);
const counterActs = createActs<{ count: number }, { increment(): void }>(({ get, set }) => ({
  increment() {
    set({ count: get("count") + 1 });
  },
}));
const counter = store({ state: { count: 2 }, acts: counterActs });
const Counter = component(({ acts, select }) => {
  const increment: () => void = acts.increment;
  return jsx("button", { onClick: increment, children: select(({ count }) => count * 2) });
}, [counter]);
if (renderToString(jsx(Counter, {})) !== "<button>4</button>") {
  throw new Error("Expected a typed action slice and a derived binding");
}
const Field = component(({ id }) => {
  const inputId: string = id;
  return jsx("input", { id: inputId });
});
const field = renderToString(jsx(Field, {}), { idPrefix: "form" });
if (!/^<input id="nxs-[A-Za-z0-9]{7}">$/.test(field)) {
  throw new Error("Expected a component ID string: " + field);
}
const tasks = store({ state: { items: ["Draft"] } });
const Tasks = component(({ $ }) =>
  jsx("ul", { children: $.items.each((task, { id }) => (
    jsx("li", { id, children: task.branch((title) => title) })
  )) }), [tasks]
);
const list = renderToString(jsx(Tasks, {}));
if (!/^<ul><li id="nxs-[A-Za-z0-9]{7}">Draft<\/li><\/ul>$/.test(list)) {
  throw new Error("Expected a row ID and local branch: " + list);
}
`;

try {
  const packed = execFileSync(
    "npm",
    ["pack", "--ignore-scripts", "--json", "--pack-destination", directory],
    { cwd: packageSource, encoding: "utf8" }
  );
  const [{ filename, files }] = JSON.parse(packed);
  if (files.some(({ path }) => /^dist\/(?:esm|cjs)\/core\./.test(path))) {
    throw new Error("Unexpected core entry in the package tarball");
  }
  if (files.some(({ path }) => /^dist\/types(?:-cjs)?\//.test(path))) {
    throw new Error("Declarations must be packaged alongside their runtime modules");
  }
  for (const format of ["esm", "cjs"]) {
    for (const entry of ["index", "jsx-runtime", "jsx-dev-runtime", "server"]) {
      for (const extension of ["js", "d.ts"]) {
        const path = `dist/${format}/${entry}.${extension}`;
        if (!files.some((file) => file.path === path)) {
          throw new Error(`Missing ${path} in the package tarball`);
        }
      }
    }
  }
  for (const required of ["README.md", "LICENSE"]) {
    if (!files.some(({ path }) => path === required)) {
      throw new Error(`Missing ${required} in the package tarball`);
    }
  }
  if (files.some(({ path }) => path === "CHANGELOG.md")) {
    throw new Error("Unexpected CHANGELOG.md in the package tarball");
  }
  execFileSync("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund", join(directory, filename)], {
    cwd: directory,
    stdio: "inherit",
  });
  for (const [input, output, module] of [
    ["consumer.mts", "consumer.mjs", "NodeNext"],
    ["consumer.cts", "consumer.cjs", "Node16"],
  ]) {
    await writeFile(join(directory, input), source);
    execFileSync(process.execPath, [tsc, "--strict", "--target", "ES2022", "--module", module, input], {
      cwd: directory,
      stdio: "inherit",
    });
    execFileSync(process.execPath, [output], { cwd: directory, stdio: "inherit" });
  }
  console.log("smoke: packed ESM and CommonJS consumers compiled and rendered");
  if (process.argv.includes("--browser")) {
    const { smokePackageBrowser } = await import("./smoke-package-browser.mjs");
    await smokePackageBrowser(directory);
  }
} finally {
  await rm(directory, { recursive: true, force: true });
}
