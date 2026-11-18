import { VOICE_WORKLET_SRC } from "@/lib/voice/workletSrc";

/**
 * THE SAME-ORIGIN WORKLET (#54): the voice engine used to load its
 * AudioWorklet from a blob: URL — and blob modules fail to register on a
 * band of iOS Safari/Android WebView versions (the module fetch is
 * silently refused), leaving the mic graph half-built: getUserMedia grants
 * permission, MIC LIVE lights, and the ears never receive a single frame —
 * "Golu is not listening" with everything else looking healthy. A
 * same-origin .js served with a real JS MIME type is the documented-safe
 * shape, and it must live OUTSIDE the /api proxy (the backend bundle never
 * sees it). Content in one place: the route imports the SAME template
 * string the DSP chain uses — nothing to drift.
 */
export async function GET(): Promise<Response> {
  return new Response(VOICE_WORKLET_SRC, {
    headers: {
      "Content-Type": "text/javascript; charset=utf-8",
      "Cache-Control": "public, max-age=86400",
    },
  });
}
