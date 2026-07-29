import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { "/api": "http://localhost:6688", "/assets": "http://localhost:6688" }
  },
  build: { outDir: "dist", assetsDir: "static" }
});
