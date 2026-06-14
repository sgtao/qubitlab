import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

export default defineConfig({
  base: "/qubitlab/",
  plugins: [react()],
  resolve: {
    alias: {
      "@qse/qsim": fileURLToPath(new URL("../../packages/qsim/src/index.js", import.meta.url)),
    },
  },
  server: { open: true, port: 5173 },
});
