"use client";

/**
 * THE RENDER-CRASH CATCH (2026-12 mandate: "add every developer related
 * debugging and raw error and warning catching system for dev only.") —
 * a class error boundary around the app. DEV MODE: the raw error, stack,
 * and component stack render on the page itself. TEACHER MODE: a calm
 * reload card — but the crash is still recorded to the dev buffer for the
 * dev panel to show when the flag is on.
 */

import { Component, type ErrorInfo, type ReactNode } from "react";
import { recordBoundaryError } from "@/lib/devdebug";

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
  info: string;
}

export class AppErrorBoundary extends Component<Props, State> {
  state: State = { error: null, info: "" };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // Feed the dev debug buffer (records only when the dev flag is on).
    recordBoundaryError(error, info.componentStack);
    this.setState({ error, info: info.componentStack || "" });
    // The real stack also lands in the browser console for the record.
    console.error("[AppErrorBoundary]", error, info.componentStack);
  }

  render(): ReactNode {
    const { error, info } = this.state;
    if (!error) return this.props.children;

    const devOn =
      typeof window !== "undefined" && window.localStorage.getItem("qb_dev_debug") === "1";

    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <div className="w-full max-w-2xl rounded-xl border bg-card p-6 shadow-lg">
          <h1 className="mb-1 text-lg font-semibold">
            {devOn ? "Render crash — raw error below" : "Page mein ek error aa gaya"}
          </h1>
          <p className="mb-4 text-sm text-muted-foreground">
            {devOn
              ? "This is the dev view: the full stack and component tree are shown."
              : "Screen par unexpected masla aa gaya hai. Neeche Reload button dabayein — aap ka data safe hai."}
          </p>

          {devOn && (
            <div className="mb-4 space-y-2">
              <div>
                <div className="mb-1 font-mono text-[11px] font-bold uppercase tracking-wide text-red-600">
                  error
                </div>
                <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-md border bg-muted/40 p-2 font-mono text-[11px]">
                  {error.stack || `${error.name}: ${error.message}`}
                </pre>
              </div>
              {info && (
                <div>
                  <div className="mb-1 font-mono text-[11px] font-bold uppercase tracking-wide text-red-600">
                    component stack
                  </div>
                  <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-md border bg-muted/40 p-2 font-mono text-[10px]">
                    {info}
                  </pre>
                </div>
              )}
            </div>
          )}

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-[44px] rounded-xl bg-zinc-900 px-5 py-2 text-sm font-bold text-white hover:bg-zinc-700"
            >
              Page Reload karein
            </button>
            {!devOn && (
              <span className="self-center font-mono text-[10px] text-muted-foreground">
                dev: append ?dev=1 to the URL to see raw errors here
              </span>
            )}
          </div>
        </div>
      </div>
    );
  }
}

export default AppErrorBoundary;
