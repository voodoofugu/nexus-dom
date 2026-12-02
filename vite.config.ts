import { fileURLToPath, URL } from "node:url";

import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

import ndDocs from "./site/plugins/docs.ts";
import ndReadme from "./site/plugins/readme.ts";

export default defineConfig({
  root: "site",
  plugins: [react(), ndDocs(), ndReadme()],
  resolve: {
    alias: {
      "@nexus-dom/src": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  server: {
    fs: {
      allow: [".."],
    },
  },
});
