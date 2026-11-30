// QuillBytes ocr-service — local VLM gateway for the agentic fallback runtime.
// Independent bun service on port 3030. Wraps z-ai-web-dev-sdk createVision.
//
//   POST /vision  { system, prompt, images?: [{mime, base64}], max_tokens? }
//              -> { text, reasoning_content, model, input_tokens, output_tokens }
//   GET  /health -> { ok, model }
//
// Used by backend/app/services/gemini_provider.py::_call_vlm when the Gemini
// engine is unavailable. Every fallback use is disclosed in the UI stream.

import ZAI from "z-ai-web-dev-sdk";

const PORT = 3030;

const server = Bun.serve({
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);

    if (url.pathname === "/health") {
      return Response.json({ ok: true, model: "glm-5v-turbo", service: "sonar-ocr-service" });
    }

    if (url.pathname === "/vision" && req.method === "POST") {
      try {
        const body = await req.json();
        const system = String(body.system || "You are a precise handwriting OCR engine.");
        const prompt = String(body.prompt || "");
        const maxTokens = Math.min(Number(body.max_tokens) || 16000, 32000);
        const images = Array.isArray(body.images) ? body.images.slice(0, 4) : [];

        if (!prompt && images.length === 0) {
          return Response.json({ error: "prompt or images required" }, { status: 400 });
        }

        const zai = await ZAI.create();
        const content = [{ type: "text", text: prompt || "Analyze the attached handwriting page image." }];
        for (const img of images) {
          if (img?.base64) {
            content.push({ type: "image_url", image_url: { url: `data:${img.mime || "image/jpeg"};base64,${img.base64}` } });
          }
        }

        const completion = await zai.chat.completions.createVision({
          messages: [
            { role: "assistant", content: system },
            { role: "user", content },
          ],
          max_tokens: maxTokens,
          temperature: 0.1,
        });

        const msg = completion?.choices?.[0]?.message || {};
        return Response.json({
          text: msg.content || "",
          reasoning_content: (msg.reasoning_content || msg.reasoning || "") || null,
          model: completion?.model || "glm-5v-turbo",
          input_tokens: completion?.usage?.prompt_tokens || 0,
          output_tokens: completion?.usage?.completion_tokens || 0,
        });
      } catch (err) {
        console.error("[ocr-service] vision failed:", err?.message || err);
        return Response.json({ error: String(err?.message || err).slice(0, 400) }, { status: 502 });
      }
    }

    return Response.json({ error: "not found" }, { status: 404 });
  },
});

console.log(`[ocr-service] listening on http://127.0.0.1:${PORT}`);
