import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { describe, it } from "node:test";
import path from "node:path";
import { fileURLToPath } from "node:url";

const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 45671;

const waitForHealth = async (timeoutMs = 20000) => {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/health`);
      if (res.ok) return res;
      lastError = new Error(`health returned ${res.status}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw lastError || new Error("server did not become healthy");
};

describe("server startup, health and graceful shutdown", () => {
  it("boots, serves /health, and exits 0 on SIGTERM", async () => {
    const child = spawn(process.execPath, ["server.js"], {
      cwd: serverDir,
      env: { ...process.env, PORT: String(PORT) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (d) => { output += d; });
    child.stderr.on("data", (d) => { output += d; });

    try {
      const healthRes = await waitForHealth().catch((error) => {
        throw new Error(`server did not start: ${error.message}\n${output}`);
      });
      const health = await healthRes.json();
      assert.equal(health.success, true);
      assert.equal(health.status, "ok");
      assert.equal(health.database, "connected");

      const rootRes = await fetch(`http://127.0.0.1:${PORT}/`);
      assert.equal(rootRes.status, 200);
      assert.match(await rootRes.text(), /server is live/);

      const exited = new Promise((resolve) => child.once("exit", (code, signal) => resolve({ code, signal })));
      child.kill("SIGTERM");
      const { code, signal } = await Promise.race([
        exited,
        new Promise((resolve) => setTimeout(() => resolve({ code: null, signal: "timeout" }), 15000)),
      ]);
      assert.equal(signal, null, `server did not exit on SIGTERM; output:\n${output}`);
      assert.equal(code, 0, `expected exit 0, got ${code}; output:\n${output}`);
    } finally {
      if (child.exitCode === null) child.kill("SIGKILL");
    }
  });
});
