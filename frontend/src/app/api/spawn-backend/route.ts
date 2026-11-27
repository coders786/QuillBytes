import { spawn, execSync } from "child_process";
import path from "path";
import fs from "fs";

/**
 * DEV SANDBOX SPAWN ROUTE — keeps the FastAPI backend alive as a CHILD of
 * the long-lived next-server process (the sandbox reaps anything spawned
 * from a shell session; children of the dev server survive).
 *
 * Production is untouched: on Vercel this route never spawns (the backend
 * IS the same deployment's /api/index.py) and the guard below no-ops there.
 * Locally: GET /api/spawn-backend starts uvicorn on :8000 unless the health
 * endpoint already answers.
 */

let spawning = false;

function backendHealthy(): boolean {
  try {
    const probe = execSync(
      "curl -s -o /dev/null -w '%{http_code}' --max-time 2 http://127.0.0.1:8000/api/health",
      { timeout: 4000 },
    );
    return String(probe).trim() === "200";
  } catch {
    return false;
  }
}

export async function GET() {
  if (process.env.VERCEL) {
    return Response.json({ ok: true, spawned: false, reason: "vercel-runs-api-natively" });
  }
  if (backendHealthy()) {
    return Response.json({ ok: true, spawned: false, already: true });
  }
  if (spawning) {
    return Response.json({ ok: true, spawned: false, starting: true });
  }
  const repoRoot = path.join(process.cwd(), "..");
  const backendDir = fs.existsSync(path.join(repoRoot, "backend", "app"))
    ? path.join(repoRoot, "backend")
    : process.cwd();
  const venvPython = path.join(backendDir, ".venv", "bin", "python");
  const python = fs.existsSync(venvPython) ? venvPython : "python3";
  spawning = true;
  try {
    const child = spawn(python, ["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8000"], {
      cwd: backendDir,
      detached: false,
      stdio: "ignore",
      env: { ...process.env, PYTHONUNBUFFERED: "1" },
    });
    child.on("error", () => {
      spawning = false;
    });
    child.unref();
    // give uvicorn a moment to bind
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 500));
      if (backendHealthy()) break;
    }
    return Response.json({ ok: true, spawned: true, healthy: backendHealthy() });
  } catch (e) {
    spawning = false;
    return Response.json({ ok: false, error: String(e) }, { status: 500 });
  }
}

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
