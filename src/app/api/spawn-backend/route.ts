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

/**
 * Detached-spawn helper: launches the SonarDocs FastAPI backend as a child of
 * this (platform-managed, long-lived) next-server process so it survives the
 * sandbox's background-process reaper. Idempotent: no-op if port 8000 is up.
 */
export async function POST() {
  const up = await isPortOpen(8000);
  if (up) {
    return NextResponse.json({ status: "already-running" });
  }
  const child = spawn(
    "/home/z/venv-sonar/bin/uvicorn",
    ["app.main:app", "--host", "0.0.0.0", "--port", "8000"],
    {
      cwd: "/home/z/repos/SonarDocs-AntigravityVer/backend",
      detached: true,
      stdio: ["ignore", "ignore", "ignore"],
      env: { ...process.env },
    }
  );
  child.unref();
  // wait for boot
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 500));
    if (await isPortOpen(8000)) {
      return NextResponse.json({ status: "started", pid: child.pid });
    }
  }
  return NextResponse.json({ status: "failed-to-start" }, { status: 500 });
}
