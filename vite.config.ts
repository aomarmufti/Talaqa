/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import { resolve } from "node:path";

// Relative base so the same build works at the root of a domain or under /Talaqa/ on GitHub Pages.
export default defineConfig({
  base: "./",
  build: {
    target: "es2022",
    rollupOptions: {
      input: {
        landing: resolve(import.meta.dirname, "index.html"),
        app: resolve(import.meta.dirname, "app/index.html"),
      },
    },
  },
  test: { include: ["tests/**/*.test.ts"] },
});
