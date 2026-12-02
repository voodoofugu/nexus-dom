import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import type { Plugin } from "vite";

// Read public JSDoc for the short API card descriptions.
const VIRTUAL_ID = "virtual:nd-docs";
const RESOLVED_ID = "\0" + VIRTUAL_ID;
const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "../../src");
const FILES = [
  "app.ts", "error-boundary.ts", "index.ts", "list.ts",
  "owner.ts", "server.ts", "store-view.ts", "types.ts",
];

const firstParagraph = (raw: string) => {
  const lines = raw.split("\n").map((line) => line.trim());
  while (lines.length && (lines[0] === "" || lines[0] === "---" || lines[0].startsWith("#"))) {
    lines.shift();
  }
  const end = lines.indexOf("");
  return (end < 0 ? lines : lines.slice(0, end)).join(" ").trim();
};

const docOf = (node: ts.Node) => {
  const blocks = ts.getJSDocCommentsAndTags(node).filter(
    (item): item is ts.JSDoc => ts.isJSDoc(item) && item.parent === node,
  );
  return firstParagraph(ts.getTextOfJSDocComment(blocks[blocks.length - 1]?.comment) ?? "");
};

function collectDocs() {
  const docs: Record<string, { text: string }> = {};

  for (const file of FILES) {
    const path = resolve(SRC, file);
    const source = ts.createSourceFile(path, ts.sys.readFile(path) ?? "", ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node) => {
      const candidate = "name" in node ? node.name as ts.Node | undefined : undefined;
      const name = candidate && ts.isIdentifier(candidate) ? candidate.text : undefined;
      const text = docOf(node);
      if (name && text && !docs[name]) docs[name] = { text };

      if (ts.isVariableStatement(node) && text) {
        for (const declaration of node.declarationList.declarations) {
          if (ts.isIdentifier(declaration.name) && !docs[declaration.name.text]) {
            docs[declaration.name.text] = { text };
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }

  return docs;
}

export default function ndDocs(): Plugin {
  const watched = FILES.map((file) => resolve(SRC, file));
  return {
    name: "nd-docs",
    resolveId(id) {
      return id === VIRTUAL_ID ? RESOLVED_ID : null;
    },
    load(id) {
      return id === RESOLVED_ID ? `export default ${JSON.stringify(collectDocs())};` : null;
    },
    configureServer(server) {
      watched.forEach((file) => server.watcher.add(file));
      server.watcher.on("change", (file) => {
        if (!watched.includes(file)) return;
        const graph = server.environments.client.moduleGraph;
        const module = graph.getModuleById(RESOLVED_ID);
        if (module) graph.invalidateModule(module);
        server.hot.send({ type: "full-reload" });
      });
    },
  };
}
