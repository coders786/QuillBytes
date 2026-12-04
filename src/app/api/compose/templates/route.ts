import { NextResponse } from "next/server";
import {
  CATALOG_VERSION,
  getCategories,
  getQuestionSets,
  getTemplatesCatalog,
} from "@/lib/server/templates";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({
    version: CATALOG_VERSION,
    categories: getCategories(),
    templates: getTemplatesCatalog(),
    question_sets: getQuestionSets(),
  });
}
