import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // The Worker serves dist/. `wrangler dev` and `wrangler deploy` read wrangler.jsonc directly.
  build: { outDir: "dist", emptyOutDir: true, target: "es2023" },
  resolve: { alias: { "@shared": fileURLToPath(new URL("./shared", import.meta.url)) } },
});
