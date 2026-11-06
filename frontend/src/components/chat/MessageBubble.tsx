import type { ComposeMessageMeta } from "@/lib/api";

/**
 * One chat turn, ChatGPT-style:
 *  - Teacher: near-black bubble, right-aligned, photo (if any) above the text.
 *  - Assistant: plain text on white with a tiny 20px "S" avatar dot.
 * Both sides render dir="auto" so Sindhi/Urdu turns go right-to-left.
 */
export default function MessageBubble({
  role,
  text,
  meta,
  optimistic = false,
}: {
  role: "teacher" | "assistant";
  text: string;
  meta?: ComposeMessageMeta | null;
  optimistic?: boolean;
}) {
  const imageDataUrl =
    typeof meta?.image_data_url === "string" ? meta.image_data_url : null;

  if (role === "teacher") {
    return (
      <div className="flex justify-end animate-fade-up">
        <div className="flex flex-col items-end gap-1.5 max-w-[85%]">
          {imageDataUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={imageDataUrl}
              alt="Photo you sent"
              className="rounded-xl border border-[#E4E4E7] max-w-[240px] w-full h-auto"
            />
          )}
          {text && (
            <div
              dir="auto"
              className={`bg-[#18181B] text-white rounded-2xl rounded-br-md px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap transition-opacity ${
                optimistic ? "opacity-70" : ""
              }`}
            >
              {text}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-start gap-3 animate-fade-up">
      <span
        aria-hidden="true"
        className="w-5 h-5 rounded-full bg-[#FAFAFA] border border-[#E4E4E7] flex items-center justify-center text-[10px] font-semibold text-[#71717A] shrink-0 mt-0.5"
      >
        S
      </span>
      <div className="max-w-[85%] min-w-0">
        {imageDataUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={imageDataUrl}
            alt="Paper photo"
            className="rounded-xl border border-[#E4E4E7] max-w-[240px] w-full h-auto mb-1.5"
          />
        )}
        {text && (
          <p
            dir="auto"
            className="text-sm leading-relaxed text-[#18181B] whitespace-pre-wrap pt-0.5"
          >
            {text}
          </p>
        )}
      </div>
    </div>
  );
}
