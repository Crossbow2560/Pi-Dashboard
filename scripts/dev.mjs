import { spawn } from "node:child_process";
import { createServer } from "vite";
import { context } from "esbuild";
const port = Number(process.env.PORT || 8080);
const proxy = {
  "/api": { target: "http://127.0.0.1:" + port, changeOrigin: false },
  "/ws": { target: "ws://127.0.0.1:" + port, ws: true, changeOrigin: false },
  "/assets": { target: "http://127.0.0.1:" + port, changeOrigin: false },
  "/view": { target: "http://127.0.0.1:" + port, changeOrigin: false },
};
let server;
const bundler = await context({
  entryPoints: ["apps/server/index.ts"],
  platform: "node",
  format: "esm",
  packages: "external",
  bundle: true,
  outfile: "apps/server/dist/index.js",
  plugins: [
    {
      name: "restart-server",
      setup(build) {
        build.onEnd(async (result) => {
          if (result.errors.length) return;
          if (server?.exitCode === null && server.signalCode === null) {
            await new Promise((resolve) => {
              server.once("exit", resolve);
              server.kill("SIGTERM");
            });
          }
          server = spawn(process.execPath, ["apps/server/dist/index.js"], {
            stdio: "inherit",
            env: process.env,
          });
        });
      },
    },
  ],
});
const vite = await createServer({
  configFile: "apps/web/vite.config.ts",
  server: { host: "127.0.0.1", port: 5173, proxy },
});
await bundler.watch();
await vite.listen();
vite.printUrls();
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  await bundler.dispose();
  await vite.close();
  if (server?.exitCode === null) server.kill("SIGTERM");
}
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
