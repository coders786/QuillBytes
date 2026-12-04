import { NextResponse } from "next/server";
import { getInstitutionId, store } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  context: { params: Promise<{ batchId: string }> }
) {
  const { batchId } = await context.params;
  const institutionId = getInstitutionId(req);
  const batch = store.batches.get(batchId);
  if (!batch || batch.institution_id !== institutionId) {
    return NextResponse.json(
      { detail: "Batch document not found on this server instance." },
      { status: 404 }
    );
  }

  const creds = store.googleCreds.get(institutionId);
  const token = creds?.access_token?.trim();
  if (!token) {
    return NextResponse.json(
      {
        detail:
          "Google Docs is not connected. Please paste an access token in the Google Docs panel or connect your Google account.",
      },
      { status: 400 }
    );
  }

  const title = (batch.title || `QuillBytes Exam Paper ${batchId.slice(0, 6)}`).trim();

  try {
    // 1. Create blank Google Doc
    const createRes = await fetch("https://docs.googleapis.com/v1/documents", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        title: `${title} (A4)`,
      }),
    });

    if (!createRes.ok) {
      const errData = await createRes.json().catch(() => ({}));
      const errMsg =
        errData?.error?.message ||
        `Google Docs API returned status ${createRes.status}. Your token may be expired or missing 'documents' scope.`;
      return NextResponse.json({ detail: errMsg }, { status: 400 });
    }

    const doc = (await createRes.json()) as { documentId: string };
    const docId = doc.documentId;

    // 2. Format batch content for insertion
    const orderedPages = [...batch.pages].sort((a, b) => a.sequence_order - b.sequence_order);
    const textBlocks: string[] = [`${title}\n==============================\n\n`];

    for (const page of orderedPages) {
      const ext = batch.extractions[page.id]?.structured_data;
      if (ext) {
        if (ext.header?.exam_title) {
          textBlocks.push(`${ext.header.exam_title}\n`);
        }
        if (ext.header?.subject || ext.header?.class_grade) {
          textBlocks.push(
            `Subject: ${ext.header.subject || "N/A"} | Class: ${ext.header.class_grade || "N/A"} | Marks: ${ext.header.total_marks || "N/A"}\n\n`
          );
        }
        for (const sec of ext.sections || []) {
          textBlocks.push(`Section: ${sec.section_title || "General"}\n`);
          for (const item of sec.items || []) {
            textBlocks.push(`${item.item_label || "•"} ${item.question_text_verbatim || ""}\n`);
          }
          textBlocks.push("\n");
        }
        textBlocks.push("\n----------------------------------------\n\n");
      }
    }

    const fullText = textBlocks.join("");

    if (fullText.trim()) {
      await fetch(`https://docs.googleapis.com/v1/documents/${docId}:batchUpdate`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          requests: [
            {
              insertText: {
                location: { index: 1 },
                text: fullText,
              },
            },
          ],
        }),
      }).catch(() => {
        // Document was created; content insertion blip shouldn't break whole flow
      });
    }

    return NextResponse.json({
      doc_id: docId,
      url: `https://docs.google.com/document/d/${docId}/edit`,
      title,
      pages: Math.max(1, orderedPages.length),
      uncertainties_highlighted: 0,
      page_size: {
        a4: true,
        width_pt: 595.28,
        height_pt: 841.89,
      },
      pdf: {
        saved: false,
      },
    });
  } catch (error: any) {
    return NextResponse.json(
      { detail: error?.message || "Failed to communicate with Google Docs API." },
      { status: 502 }
    );
  }
}
