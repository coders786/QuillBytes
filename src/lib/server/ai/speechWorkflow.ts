import type { GoogleGenAI } from "@google/genai";
import { MODELS, generateWithModelFallback, resolveModelId } from "./models";

const ALLOWED_VOICES = new Set(["Charon", "Puck", "Fenrir", "Kore", "Leda", "Aoede", "Zephyr"]);

export function pcmToWav(pcm: Buffer, sampleRate = 24000): Buffer {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = pcm.length;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36);
  header.writeUInt32LE(dataSize, 40);
  return Buffer.concat([header, pcm]);
}

export async function transcribeAudioWorkflow(
  ai: GoogleGenAI,
  opts: { buffer: Buffer; mimeType: string }
): Promise<string> {
  const resp = await generateWithModelFallback(
    ai,
    MODELS.TRANSCRIBE,
    {
      contents: {
        parts: [
          { inlineData: { mimeType: opts.mimeType, data: opts.buffer.toString("base64") } },
          {
            text: "Transcribe the spoken words accurately in their original language (English, Urdu, or Sindhi). If only silence or background noise with no speech, return an empty string.",
          },
        ],
      },
    },
    [MODELS.TRANSCRIBE, resolveModelId("auto", MODELS.ORCHESTRATOR), MODELS.ORCHESTRATOR]
  );

  return (resp.text || "").trim();
}

export async function synthesizeSpeechWorkflow(
  ai: GoogleGenAI,
  opts: { text: string; voice?: string; style?: string }
): Promise<{ wav: Buffer; voice: string; model: string }> {
  const voice = ALLOWED_VOICES.has(opts.voice || "") ? (opts.voice as string) : "Charon";
  const style = (opts.style || "Warm, clear senior teacher speaking naturally").trim();

  const resp = await ai.models.generateContent({
    model: MODELS.TTS,
    contents: [
      {
        role: "user",
        parts: [
          {
            text: opts.text.slice(0, 1200),
            speechMetadata: { style },
          },
        ],
      },
    ],
    config: {
      responseModalities: ["AUDIO"],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName: voice },
        },
      },
    },
  });

  const parts = resp.candidates?.[0]?.content?.parts || [];
  for (const p of parts) {
    if (p.inlineData?.data) {
      const rawBytes = Buffer.from(p.inlineData.data, "base64");
      const mime = (p.inlineData.mimeType || "").toLowerCase();
      const alreadyWav =
        rawBytes.length >= 12 && rawBytes.subarray(0, 4).toString("ascii") === "RIFF";
      const wav = alreadyWav || mime.includes("wav") ? rawBytes : pcmToWav(rawBytes, 24000);
      return { wav, voice, model: MODELS.TTS };
    }
  }

  throw new Error("TTS returned empty audio payload");
}
