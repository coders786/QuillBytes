import { createServer, type IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { parse as parseUrl } from "node:url";
import next from "next";
import { WebSocket, WebSocketServer } from "ws";
import {
  FunctionResponseScheduling,
  GoogleGenAI,
  type LiveServerMessage,
  type Session,
} from "@google/genai";
import {
  LIVE_MODELS,
  LIVE_WS_PATH,
  buildLiveConnectConfig,
  buildLiveSystemInstruction,
  formatLiveBridgeError,
  isGemini4LiveModel,
  isLiveModelFallbackWorthy,
  resolveLiveModelCandidates,
  resolveLiveVoice,
  supportsToolResponseScheduling,
} from "./src/lib/server/ai/liveConfig.ts";
import { resolveServerApiKey } from "./src/lib/server/ai/models.ts";

type ClientControlMessage =
  | { type: "audio"; data?: string }
  | { type: "context"; text?: string; systemContext?: string; silent?: boolean }
  | {
      type: "toolResponse";
      functionResponses?: Array<{
        id?: string;
        name?: string;
        scheduling?: string;
        response?: Record<string, unknown>;
      }>;
    };

const dev = process.env.NODE_ENV !== "production";
const hostname = "0.0.0.0";
const port = parseInt(process.env.PORT || "3000", 10);

const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();

function sendJson(ws: WebSocket, payload: Record<string, unknown>) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function resolveBridgeApiKey(req: IncomingMessage, queryKey?: string | string[]): string {
  const rawQuery = Array.isArray(queryKey) ? queryKey[0] : queryKey;
  const headerKeyRaw = req.headers["x-gemini-key"];
  const rawHeader = Array.isArray(headerKeyRaw) ? headerKeyRaw[0] : headerKeyRaw;
  return resolveServerApiKey(rawQuery || rawHeader);
}

async function openGeminiLiveSession(opts: {
  ai: GoogleGenAI;
  model: string;
  voiceName: string;
  resumeHandle: string | null;
  thinkingLevel: string | null;
  includeThoughts: boolean;
  smartArgue: boolean;
  systemContext: string | null;
  clientWs: WebSocket;
  isClientClosed: () => boolean;
}): Promise<{ session: Session; model: string }> {
  const {
    ai,
    model,
    voiceName,
    resumeHandle,
    thinkingLevel,
    includeThoughts,
    smartArgue,
    systemContext,
    clientWs,
    isClientClosed,
  } = opts;

  return new Promise((resolve, reject) => {
    let settled = false;
    let setupSeen = false;
    let liveSession: Session | null = null;

    const failBeforeSetup = (reason: string) => {
      if (settled) return;
      settled = true;
      try {
        liveSession?.close();
      } catch {
        /* ignore close errors */
      }
      reject(new Error(reason));
    };

    const config = buildLiveConnectConfig({
      model,
      voiceName,
      resumeHandle,
      thinkingLevel,
      includeThoughts,
      smartArgue,
      systemContext,
      fastVad: true,
    });

    ai.live
      .connect({
        model,
        config,
        callbacks: {
          onopen: () => {
            /* wait for setupComplete before resolving */
          },
          onmessage: (message: LiveServerMessage) => {
            if (isClientClosed()) return;

            if (message.setupComplete && !setupSeen) {
              setupSeen = true;
              if (!settled && liveSession) {
                settled = true;
                resolve({ session: liveSession, model });
              }
              sendJson(clientWs, { type: "setupComplete", model });
            }

            if (message.sessionResumptionUpdate) {
              sendJson(clientWs, {
                type: "sessionResumptionUpdate",
                sessionResumptionUpdate: message.sessionResumptionUpdate,
              });
            }

            if (message.goAway) {
              sendJson(clientWs, { type: "goAway", goAway: message.goAway });
            }

            if (message.toolCall?.functionCalls?.length) {
              sendJson(clientWs, {
                type: "toolCall",
                functionCalls: message.toolCall.functionCalls,
              });
            }

            if (message.toolCallCancellation?.ids?.length) {
              sendJson(clientWs, {
                type: "toolCallCancellation",
                ids: message.toolCallCancellation.ids,
              });
            }

            const sc = message.serverContent;
            if (sc) {
              if (sc.inputTranscription?.text) {
                sendJson(clientWs, {
                  type: "inputTranscript",
                  text: sc.inputTranscription.text,
                });
              }
              if (sc.outputTranscription?.text) {
                sendJson(clientWs, {
                  type: "outputTranscript",
                  text: sc.outputTranscription.text,
                });
              }
              for (const part of sc.modelTurn?.parts ?? []) {
                if (part.thought && part.text) {
                  sendJson(clientWs, {
                    type: "thought",
                    text: part.text,
                  });
                }
                if (part.inlineData?.data) {
                  sendJson(clientWs, {
                    type: "audio",
                    data: part.inlineData.data,
                  });
                }
              }
              if (sc.interrupted) {
                sendJson(clientWs, { type: "interrupted", interrupted: true });
              }
              if (sc.turnComplete) {
                sendJson(clientWs, { type: "turnComplete", turnComplete: true });
              }
              if (sc.interactionStatus) {
                sendJson(clientWs, {
                  type: "interactionStatus",
                  status: sc.interactionStatus,
                });
              }
            }
          },
          onerror: (ev: ErrorEvent) => {
            const msg = ev?.message || "Gemini Live socket error";
            if (!setupSeen) {
              failBeforeSetup(msg);
              return;
            }
            const formatted = formatLiveBridgeError("ws", msg);
            sendJson(clientWs, {
              type: "error",
              code: formatted.code,
              message: formatted.message,
            });
          },
          onclose: (ev: CloseEvent) => {
            const reason = ev?.reason || (ev?.code ? `Close code ${ev.code}` : "Session closed");
            if (!setupSeen) {
              failBeforeSetup(`${ev?.code || ""} ${reason}`.trim());
              return;
            }
            if (!isClientClosed() && clientWs.readyState === WebSocket.OPEN) {
              if (ev?.code && ev.code !== 1000 && ev.code !== 1001) {
                const formatted = formatLiveBridgeError(ev.code, reason);
                sendJson(clientWs, {
                  type: "error",
                  code: formatted.code,
                  message: formatted.message,
                });
              }
              clientWs.close(1000, "upstream closed");
            }
          },
        },
      })
      .then((session) => {
        liveSession = session;
        if (isClientClosed()) {
          session.close();
          if (!settled) {
            settled = true;
            reject(new Error("client disconnected"));
          }
          return;
        }
        if (setupSeen && !settled) {
          settled = true;
          resolve({ session, model });
        }
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        failBeforeSetup(msg);
      });
  });
}

async function attachLiveBridge(clientWs: WebSocket, req: IncomingMessage) {
  let clientClosed = false;
  let activeSession: Session | null = null;
  let activeModel = LIVE_MODELS[0];

  const parsedUrl = parseUrl(req.url || "/", true);
  const voiceName = resolveLiveVoice(
    typeof parsedUrl.query.voice === "string" ? parsedUrl.query.voice : undefined
  );
  const voiceModel =
    typeof parsedUrl.query.voiceModel === "string" && parsedUrl.query.voiceModel.trim()
      ? parsedUrl.query.voiceModel.trim()
      : null;
  const resumeHandle =
    typeof parsedUrl.query.resumeHandle === "string" && parsedUrl.query.resumeHandle.trim()
      ? parsedUrl.query.resumeHandle.trim()
      : null;
  const thinkingLevel =
    typeof parsedUrl.query.thinkingLevel === "string" && parsedUrl.query.thinkingLevel.trim()
      ? parsedUrl.query.thinkingLevel.trim()
      : null;
  const includeThoughts = parsedUrl.query.includeThoughts !== "0";
  const smartArgue = parsedUrl.query.smartArgue !== "0";
  const initialContext =
    typeof parsedUrl.query.ctx === "string" && parsedUrl.query.ctx.trim()
      ? parsedUrl.query.ctx.trim().slice(0, 1600)
      : null;
  const candidateModels = resolveLiveModelCandidates(voiceModel, { thinkingLevel });

  const apiKey = resolveBridgeApiKey(req, parsedUrl.query.key);
  if (!apiKey) {
    const err = formatLiveBridgeError("no-key", "Missing GEMINI_API_KEY");
    sendJson(clientWs, { type: "error", code: err.code, message: err.message });
    clientWs.close(4401, err.code);
    return;
  }

  const ai = new GoogleGenAI({
    apiKey,
    apiVersion: "v1beta",
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });

  const queuedMessages: ClientControlMessage[] = [];

  clientWs.on("close", () => {
    clientClosed = true;
    try {
      activeSession?.close();
    } catch {
      /* ignore close errors */
    }
    activeSession = null;
  });

  const forwardToSession = (msg: ClientControlMessage, session: Session, model: string) => {
    try {
      if (msg.type === "audio" && msg.data) {
        session.sendRealtimeInput({
          audio: {
            data: msg.data,
            mimeType: "audio/pcm;rate=16000",
          },
        });
      } else if (msg.type === "context") {
        if (msg.systemContext && isGemini4LiveModel(model)) {
          session.sendContextUpdate({
            systemInstruction: buildLiveSystemInstruction(msg.systemContext, { smartArgue }),
          });
        }
        const ctxText = String(msg.text || (!isGemini4LiveModel(model) ? msg.systemContext || "" : "")).trim();
        if (ctxText) {
          session.sendClientContent({
            turns: [{ role: "user", parts: [{ text: ctxText }] }],
            turnComplete: msg.silent ? false : true,
          });
        }
      } else if (msg.type === "toolResponse" && Array.isArray(msg.functionResponses)) {
        const supportsScheduling = supportsToolResponseScheduling(model);
        session.sendToolResponse({
          functionResponses: msg.functionResponses.map((fr) => {
            const sched =
              fr.scheduling === "INTERRUPT"
                ? FunctionResponseScheduling.INTERRUPT
                : fr.scheduling === "SILENT"
                ? FunctionResponseScheduling.SILENT
                : fr.scheduling === "WHEN_IDLE"
                ? FunctionResponseScheduling.WHEN_IDLE
                : undefined;
            return {
              id: fr.id,
              name: fr.name,
              ...(supportsScheduling && sched ? { scheduling: sched } : {}),
              response: fr.response || {},
            };
          }),
        });
      }
    } catch (err: unknown) {
      const formatted = formatLiveBridgeError(
        "send",
        err instanceof Error ? err.message : String(err)
      );
      sendJson(clientWs, {
        type: "error",
        code: formatted.code,
        message: formatted.message,
      });
    }
  };

  clientWs.on("message", (raw) => {
    let parsed: ClientControlMessage;
    try {
      parsed = JSON.parse(raw.toString()) as ClientControlMessage;
    } catch {
      return;
    }
    if (!activeSession) {
      if (queuedMessages.length < 25) queuedMessages.push(parsed);
      return;
    }
    forwardToSession(parsed, activeSession, activeModel);
  });

  let lastErrMsg = "";
  for (let i = 0; i < candidateModels.length; i++) {
    const candidate = candidateModels[i];
    if (clientClosed) return;
    try {
      const opened = await openGeminiLiveSession({
        ai,
        model: candidate,
        voiceName,
        resumeHandle,
        thinkingLevel,
        includeThoughts,
        smartArgue,
        systemContext: initialContext,
        clientWs,
        isClientClosed: () => clientClosed,
      });
      if (clientClosed) {
        opened.session.close();
        return;
      }
      activeSession = opened.session;
      activeModel = opened.model;
      for (const pending of queuedMessages.splice(0)) {
        forwardToSession(pending, activeSession, activeModel);
      }
      return;
    } catch (err: unknown) {
      lastErrMsg = err instanceof Error ? err.message : String(err);
      if (i < candidateModels.length - 1 && isLiveModelFallbackWorthy(lastErrMsg)) {
        if (i >= 1) {
          sendJson(clientWs, {
            type: "status",
            message: "Switching to backup voice line…",
          });
        }
        continue;
      }
      break;
    }
  }

  if (!clientClosed) {
    const formatted = formatLiveBridgeError("ws", lastErrMsg);
    sendJson(clientWs, {
      type: "error",
      code: formatted.code,
      message: formatted.message,
    });
    clientWs.close(1011, formatted.code);
  }
}

app.prepare().then(() => {
  const customApp = app as unknown as {
    upgradeHandler?: (req: IncomingMessage, socket: Duplex, head: Buffer) => Promise<void>;
    didWebSocketSetup?: boolean;
  };
  customApp.didWebSocketSetup = true;
  const upgradeHandler = customApp.upgradeHandler ?? app.getUpgradeHandler();
  const wss = new WebSocketServer({ noServer: true });
  (globalThis as unknown as { __QUILL_LIVE_RELAY_ACTIVE__?: boolean }).__QUILL_LIVE_RELAY_ACTIVE__ = true;

  wss.on("connection", (clientWs: WebSocket, req: IncomingMessage) => {
    void attachLiveBridge(clientWs, req);
  });

  const server = createServer((req, res) => {
    const parsedUrl = parseUrl(req.url || "/", true);
    void handle(req, res, parsedUrl);
  });

  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const parsedUrl = parseUrl(req.url || "/", true);
    if (parsedUrl.pathname === LIVE_WS_PATH) {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit("connection", ws, req);
      });
      return;
    }
    void upgradeHandler(req, socket, head);
  });

  server.listen(port, hostname, () => {
    console.log(`> Ready on http://${hostname}:${port}`);
  });
});
