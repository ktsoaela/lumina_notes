// scripts/dev-electron.cjs
// Strict sequential launcher for desktop development:
//   1. Start FastAPI backend + SQLite DB and verify GET /health returns 200
//   2. Start Vite frontend, verify GET / returns 200, and pre-warm the login entry
//   3. Launch Electron only after backend, DB, and frontend are all verified ready
//   4. Tear down all child processes cleanly when Electron exits or on Ctrl+C

const http = require("http");
const path = require("path");
const { spawn } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const API_PORT = process.env.PORT || "58888";
const API_HEALTH_URL = `http://127.0.0.1:${API_PORT}/health`;
const VITE_BASE_URL = "http://127.0.0.1:5173";

const children = [];
let shuttingDown = false;

function httpGetStatus(url, timeoutMs = 15000) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    const req = http.get(url, (res) => {
      res.resume();
      finish({ ok: res.statusCode >= 200 && res.statusCode < 400, status: res.statusCode });
    });
    req.setTimeout(timeoutMs, () => {
      req.destroy();
      finish({ ok: false, status: 0, error: "timeout" });
    });
    req.on("error", (err) => {
      req.destroy();
      finish({ ok: false, status: 0, error: err.message });
    });
  });
}

async function waitForUrl(url, label, maxMs = 90000, proc = null) {
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    if (shuttingDown) throw new Error("Interrupted during startup");
    if (proc && proc.exitCode !== null) {
      throw new Error(`${label} exited prematurely with code ${proc.exitCode}`);
    }
    const res = await httpGetStatus(url, 10000);
    if (res.ok) {
      return Date.now() - start;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timed out waiting for ${label} at ${url}`);
}

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  try {
    if (process.platform === "win32") {
      spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true,
      });
    } else {
      child.kill("SIGTERM");
    }
  } catch {
    /* ignore */
  }
}

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    killTree(child);
  }
  setTimeout(() => process.exit(code), 300);
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

async function main() {
  // Step 1: Start backend + DB and wait until /health responds HTTP 200
  console.log(`[1/3] Starting backend & database on :${API_PORT}...`);
  const py = process.platform === "win32" ? "python" : "python3";
  const apiProc = spawn(
    py,
    ["-m", "uvicorn", "app:app", "--host", "127.0.0.1", "--port", API_PORT],
    { cwd: ROOT, stdio: "inherit", shell: false }
  );
  children.push(apiProc);

  const apiMs = await waitForUrl(API_HEALTH_URL, "Backend API", 60000, apiProc);
  console.log(`[1/3] Backend & DB healthy (${API_HEALTH_URL} -> 200 in ${apiMs}ms).`);

  // Step 2: Start Vite frontend and pre-warm login entry before launching Electron
  console.log("[2/3] Starting Vite frontend on :5173...");
  const viteBin = path.join(ROOT, "node_modules", "vite", "bin", "vite.js");
  const viteProc = spawn(process.execPath, [viteBin], {
    cwd: ROOT,
    stdio: "inherit",
    env: { ...process.env, API_PORT },
  });
  children.push(viteProc);

  const viteMs = await waitForUrl(`${VITE_BASE_URL}/`, "Vite frontend", 90000, viteProc);
  console.log(`[2/3] Vite ready in ${viteMs}ms — pre-warming login bundle...`);

  const warmStart = Date.now();
  await Promise.all([
    httpGetStatus(`${VITE_BASE_URL}/?desktop=1`, 30000),
    httpGetStatus(`${VITE_BASE_URL}/src/main.tsx`, 30000),
    httpGetStatus(`${VITE_BASE_URL}/src/index.css`, 30000),
    httpGetStatus(`${VITE_BASE_URL}/src/App.tsx`, 30000),
    httpGetStatus(`${VITE_BASE_URL}/src/components/Auth.tsx`, 30000),
  ]);
  console.log(`[2/3] Frontend warmed in ${Date.now() - warmStart}ms.`);

  // Step 3: Launch Electron only now that backend, DB, and frontend are ready
  console.log("[3/3] Launching Electron desktop app...");
  const electronEnv = { ...process.env, ELECTRON_DEV: "1", PORT: API_PORT };
  delete electronEnv.ELECTRON_RUN_AS_NODE;

  const electronPath = require("electron");
  const electronProc = spawn(electronPath, ["."], {
    cwd: ROOT,
    stdio: "inherit",
    windowsHide: false,
    env: electronEnv,
  });
  children.push(electronProc);

  electronProc.on("exit", (code) => {
    console.log(`[3/3] Electron closed (exit ${code ?? 0}) — stopping frontend & backend.`);
    shutdown(code ?? 0);
  });
}

main().catch((err) => {
  console.error("[dev:electron] Startup failed:", err.message || err);
  shutdown(1);
});
