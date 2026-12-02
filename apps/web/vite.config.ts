import { defineConfig } from "vite";
import { resolve } from "node:path";
export default defineConfig(({ mode }) => {
  const display = mode === "display";
  return {
    root: resolve("apps/web"),
    define: { __KIOSK__: display },
    esbuild: { jsx: "automatic", jsxImportSource: "preact" },
    build: {
      emptyOutDir: !display,
      rollupOptions: {
        input: {
          [display ? "view" : "editor"]: resolve(
            display ? "apps/web/view.html" : "apps/web/index.html",
          ),
        },
      },
    },
  };
});
