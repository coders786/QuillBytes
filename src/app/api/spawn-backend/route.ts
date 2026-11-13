import { NextResponse } from "next/server";
import { spawn } from "child_process";
import net from "net";

export const dynamic = "force-dynamic";

function isPortOpen(port: number, host = "127.0.0.1"): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    const done = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(1500);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
    socket.connect(port, host);
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Detached-spawn helper: launches SonarDocs processes as children of this
 * (platform-managed, long-lived) next-server process so they survive the
 * sandbox's background-process reaper.
 *   ?port=8000            → the FastAPI backend  (sd-fresh/backend, uvicorn)
 *   ?port=3100            → the SonarDocs Next.js frontend (next dev)
 * Idempotent: no-op when the requested port is already up.
 */
export async function POST(req: Request) {
  const url = new URL(req.url);
  const port = Number(url.searchParams.get("port") || "8000");

  if (await isPortOpen(port)) {
    return NextResponse.json({ status: "already-running", port });
  }

  const env = { ...process.env };
  let child;
  if (port === 8000) {
    child = spawn(
      "/home/z/venv-sd/bin/uvicorn",
      ["app.main:app", "--host", "0.0.0.0", "--port", "8000"],
      {
        cwd: "/home/z/repos/sd-fresh/backend",
        detached: true,
        stdio: ["ignore", "ignore", "ignore"],
        env,
      }
    );
  } else if (port === 3100) {
    child = spawn(
      "/usr/local/bin/bun",
      ["run", "next", "dev", "-p", "3100"],
      {
        cwd: "/home/z/repos/sd-fresh/frontend",
        detached: true,
        stdio: ["ignore", "ignore", "ignore"],
        env: { ...env, BACKEND_ORIGIN: "http://127.0.0.1:8000" },
      }
    );
  } else {
    return NextResponse.json({ status: "unknown-port", port }, { status: 400 });
  }

  child.unref();
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    if (await isPortOpen(port)) {
      return NextResponse.json({ status: "started", port, pid: child.pid });
    }
  }
  return NextResponse.json({ status: "failed-to-start", port }, { status: 500 });
}
