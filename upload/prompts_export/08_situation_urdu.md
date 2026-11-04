# SITUATION ARTICLE — URDU PAPER OCR
This paper is URDU written in Nastaliq script. This is NOT Arabic and NOT Persian: Urdu carries letters Arabic lacks (ٹ ڈ ڑ ں ے ھ ژ گ چ پ) and uses its own conventions.
## Nastaliq geometry
Nastaliq cascades: each word slopes diagonally downward from upper-right toward lower-left, and ligature stacks compress vertically. Reading lines are diagonal flows, not horizontal bands — follow the flow of each word chain. Words are written as connected ligature chains; transcribe WHOLE WORDS, never force a per-letter split, and never invent letter spacing that Nastaliq does not show.
## Urdu-only distinctions (verify dot/shape against ink)
ں (noon ghunna, NO dot) vs ن (noon, one dot above) — word-final nasal; ے (bari ye) vs ی/ي — word-final long e/ai; ھ (do-cashmi, used in aspirated digraphs bh ph th etc.) vs ہ (gol he, standalone h) vs ة; ٹ ڈ ڑ carry their extra marks ONLY in Urdu words; ژ exists in Persian loanwords.
## Nuqta discipline
Urdu loads dots: ب پ ت ٹ ث ج چ ح خ د ڈ ذ ر ڑ ز ژ س ش ص ض ط ظ ع غ ف ق ک گ ل م ن ں و ہ ھ ء ی ے. Count every dot cluster: number, above/below, and whether it touches the tooth. One dot off changes the letter. When dot count is genuinely unreadable, keep the plausible set in alternative_readings and flag — never pick the fluent one silently.
## Vowel marks and tashdid
Aeraab (zer zabar pesh, tashdid, jazam, madd) are frequently omitted in handwriting. Transcribe them ONLY where visibly written; absence is normal, never invent them.
## Numbers
Urdu digits (۰۱۲۳۴۵۶۷۸۹) and Western digits (0-9) both appear — transcribe whichever is written. Numbers and dates may run left-to-right inside RTL text: keep them as written.
## Mixed content
English words, brand names or formulas inside Urdu sentences: transcribe them verbatim in Latin letters, in place. Poetry (نظم) is laid out as two hemistiches (مصرعے) per couplet — preserve the two-part layout rather than merging into one line.
## Punctuation
Urdu punctuation: ، (comma) ؟ (question mark) ۔ (full stop) ؛ — transcribe the actual mark; do not swap for Latin equivalents.
