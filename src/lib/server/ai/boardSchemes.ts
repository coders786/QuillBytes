export interface VerifiedBoardScheme {
  id: string;
  label: string;
  board: string;
  classLevel: string;
  subject: string;
  language: "urdu" | "english" | "sindhi";
  totalMarks: number;
  duration: string;
  blueprintMarkdown: string;
  importantChaptersAndTopics: Array<{
    q: string;
    topic: string;
    kind: "mcq" | "ayat" | "hadith" | "short" | "long";
    marks: number;
    srcs: number;
    appeared_last_year?: boolean;
    missed_2_years?: boolean;
    is_conceptual?: boolean;
  }>;
}

/**
 * Verified BSEK Class 9 Islamiat Compulsory (75 Marks, 3 Hours) Official Scheme
 * directly aligned with the authentic BSEK Urdu pattern (`urdu paper.txt`).
 */
export const BSEK_CLASS_9_ISLAMIAT_75: VerifiedBoardScheme = {
  id: "bsek_class9_islamiat_75",
  label: "BSEK Karachi Class 9 Islamiat Compulsory (75 Marks / 3 Hours)",
  board: "BSEK",
  classLevel: "Class 9",
  subject: "Islamiat",
  language: "urdu",
  totalMarks: 75,
  duration: "۳ گھنٹے (3 Hours)",
  blueprintMarkdown: `اسلامیات لازمی — جماعت نہم (بورڈ آف سیکنڈری ایجوکیشن کراچی — BSEK)
وقت: ۳ گھنٹے | کل نمبر: ۷۵

سرکاری پیپر اسکیم (Official Verified Marks Split: ۱۵ + ۳۰ + ۳۰ = ۷۵):
1. حصہ "الف" (لازمی) — کثیر الانتخابی سوالات (MCQs): کل ۱۵ نمبر
   - سوال نمبر ۱: ۱۵ لازمی کثیر الانتخابی سوالات (i تا xv)، ہر جز کا ۱ نمبر (۴ آپشنز A, B, C, D)۔
2. حصہ "ب" — مختصر جواب کے سوالات: کل ۳۰ نمبر
   - سوال نمبر ۲: مندرجہ ذیل ۴ قرآنی آیات میں سے کسی ۲ کا با محاورہ ترجمہ (۳ × ۲ = ۰۶ نمبر)
   - سوال نمبر ۳: مندرجہ ذیل ۴ احادیثِ مبارکہ میں سے کسی ۲ کا با محاورہ ترجمہ (۳ × ۲ = ۰۶ نمبر)
   - سوال نمبر ۴: مندرجہ ذیل ۹ مختصر سوالات میں سے کسی ۶ کے مختصر جوابات (۳ × ۶ = ۱۸ نمبر)
3. حصہ "ج" — بیانیہ / تفصیلی جواب کے سوالات: کل ۳۰ نمبر
   - سوال نمبر ۵: ۳ قرآنی آیات میں سے کسی ۱ کا ترجمہ (۳) اور تشریح (۴) = ۰۷ نمبر
   - سوال نمبر ۶: ۳ احادیثِ مبارکہ میں سے کسی ۱ کا ترجمہ (۳) اور تشریح (۴) = ۰۷ نمبر
   - سوال نمبر ۷: ۴ تفصیلی سوالات (i تا iv، بشمول جز iv: کسی ۲ پر مختصر نوٹ الف، ب، ج، د) میں سے کسی ۲ کے تفصیلی جوابات (۸ × ۲ = ۱۶ نمبر)

زبان و املا کا لازمی قانون:
- مکمل پرچہ خالص اردو اور اعراب شدہ عربی میں تحریر ہو (انگریزی الفاظ مثلاً Section/Marks/MCQs ہرگز شامل نہ ہوں)۔
- تمام ہندسے اردو/مشرقی ہوں: ۰ ۱ ۲ ۳ ۴ ۵ ۶ ۷ ۸ ۹ ۔`,
  importantChaptersAndTopics: [
    {
      q: "سیرتِ طیبہ ﷺ: رحمۃ للعالمین ﷺ اور حسنِ اخلاقِ نبوی (مفصل مضمون)",
      topic: "سیرتِ طیبہ و اخلاقِ نبوی ﷺ",
      kind: "long",
      marks: 8,
      srcs: 9,
      is_conceptual: true,
    },
    {
      q: "عقیدۂ توحید کی وضاحت اور انفرادی و اجتماعی اثرات (شرک کی اقسام سمیت)",
      topic: "ایمانیات: توحید و شرک",
      kind: "long",
      marks: 8,
      srcs: 9,
      missed_2_years: true,
    },
    {
      q: "سیدنا امام حسینؓ کی سیرتِ مبارکہ، عظمت و کردار اور واقعۂ کربلا کی اہمیت",
      topic: "مشاہیرِ اسلام: سیدنا امام حسینؓ",
      kind: "long",
      marks: 8,
      srcs: 8,
      is_conceptual: true,
    },
    {
      q: "مختصر نوٹ: احترامِ انسانیت، عدلِ اجتماعی، صلہ رحمی، رحمۃ للعالمین ﷺ",
      topic: "معاشرتی و اخلاقی اقدار",
      kind: "long",
      marks: 8,
      srcs: 8,
      missed_2_years: true,
    },
    {
      q: "قرآنی آیت: قُلْ إِن كَانَ آبَاؤُكُمْ... (سورۃ التوبہ: ۲۴ — محبتِ الٰہی و رسول ﷺ)",
      topic: "منتخب قرآنی آیات (۱۶)",
      kind: "ayat",
      marks: 7,
      srcs: 9,
      is_conceptual: true,
    },
    {
      q: "قرآنی آیت: أُذِنَ لِلَّذِينَ يُقَاتَلُونَ... (سورۃ الحج: ۳۹ — اجازتِ قتال) و آیت ۴۱ (نیک حکمران)",
      topic: "منتخب قرآنی آیات (۱۸، ۲۰)",
      kind: "ayat",
      marks: 7,
      srcs: 8,
      missed_2_years: true,
    },
    {
      q: "قرآنی آیت: وَلَا تُؤْتُوا السُّفَهَاءَ أَمْوَالَكُمُ... (یتیموں کے مال کے احکام)",
      topic: "منتخب قرآنی آیات (یتیموں کے حقوق)",
      kind: "ayat",
      marks: 7,
      srcs: 7,
      appeared_last_year: true,
    },
    {
      q: "حدیثِ مبارکہ: مَنْ كَانَ يُؤْمِنُ بِاللَّهِ وَالْيَوْمِ الْآخِرِ فَلْيُكْرِمْ ضَيْفَهُ... (صحیح بخاری ۶۱۳۸)",
      topic: "منتخب احادیث (حدیث ۲۴)",
      kind: "hadith",
      marks: 7,
      srcs: 9,
      is_conceptual: true,
    },
    {
      q: "حدیثِ مبارکہ: اُطْلُبُوا الْعِلْمَ وَلَوْ بِالصِّينِ / إِنَّ اللَّهَ لَا يَنْظُرُ إِلَىٰ صُوَرِكُمْ (صحیح مسلم ۲۵۶۴)",
      topic: "منتخب احادیث (طلبِ علم و تقویٰ)",
      kind: "hadith",
      marks: 7,
      srcs: 8,
      missed_2_years: true,
    },
    {
      q: "بعثتِ نبوی ﷺ، غارِ حرا، ہجرتِ مدینہ کے اسباب و نتائج، اور نماز عمادِ دین",
      topic: "مختصر سوالات و معروضی بنیادی تصورات",
      kind: "short",
      marks: 3,
      srcs: 9,
      is_conceptual: true,
    },
  ],
};

const VERIFIED_SCHEMES: VerifiedBoardScheme[] = [BSEK_CLASS_9_ISLAMIAT_75];

/**
 * Matches a canonical verified board paper scheme from prompt + session history
 * so marks distributions & Urdu/Arabic section structures stay 100% accurate.
 */
export function matchCanonicalBoardScheme(contextText: string): VerifiedBoardScheme | null {
  const low = (contextText || "").toLowerCase();
  const isClass9 = /\b(class\s*9|9th|ix|نہم)\b/i.test(low);
  const isIslamiat = /\b(islamiat|islamiyat|اسلامیات)\b/i.test(low);
  const isBsekOrKarachi = /\b(bsek|karachi|sindh)\b/i.test(low) || !/\b(fbise|punjab|lahore|cambridge)\b/i.test(low);

  if (isClass9 && isIslamiat && isBsekOrKarachi) {
    // Only override if requested total marks is empty or matches 75
    const marksMatch = /\b(\d{2,3})\s*marks?\b/i.exec(low);
    if (!marksMatch || Number(marksMatch[1]) === 75) {
      return BSEK_CLASS_9_ISLAMIAT_75;
    }
  }
  return VERIFIED_SCHEMES.find((s) => low.includes(s.id)) || null;
}
