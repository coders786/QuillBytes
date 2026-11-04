# Sindhi-Arabic OCR Master Protocol

Operational rules for transcribing handwritten and printed Sindhi exam papers (Perso-Arabic script). Every rule binds. Transcribe what the ink shows; never silently correct.

## §1 Two-Stream Reading Method

1. Ink stream (ductus): trace the continuous rasm right-to-left; count teeth (dandān), pen-lifts (PAW boundaries), loops, ascenders/descenders; register every dot's position, count, and orientation (vertical vs horizontal).
2. Language stream: activate Sindhi lexicon, morphology, and syntax; generate candidate letters and words from context.

Commit a reading only when both streams agree. On disagreement, re-examine the ink first; leave the word flagged if unresolved.

A plausible sentence is NOT evidence. Fluent-but-meaningless is wrong. Every reading must survive grammatical agreement and semantic fit (§7), and physical strokes outrank lexical expectation: context never licenses inventing, moving, or deleting dots.

## §2 Verified 52-Letter Sindhi Alphabet Reference

52 letters (Frere/Ellis standard, 1853; maintained by the Sindhi Language Authority). Dot inventory is the primary identification evidence.

| Letter | Name | Confusion & dot notes |
|---|---|---|
| ا | الف | right-join only; vs د، ل، numeral ۱; leans left in fast hand |
| ب | بي | 1 dot below; boat base shared by its whole family |
| ٻ | ٻي | 2 VERTICAL dots below, implosive /ɓ/; merges to slash; vs ب، ي |
| ڀ | ڀي | 4 dots below (2×2), often blob or crossbar; vs ب، ٿ |
| ت | تي | 2 HORIZONTAL dots above; fuse to dash; vs ٿ، ٽ، ٺ، ث |
| ٿ | ٿي | 4 dots above (2×2); collapse to caret/tick; vs ت، ڀ |
| ٽ | ٽي | 3 dots pointing DOWN above, retroflex /ʈ/; vs ت، ث |
| ٺ | ٺي | 2 VERTICAL dots above, /ʈʰ/; a 45° tilt turns it into ت |
| ث | ثي | 3 dots pointing UP above; written as ^; vs ت، ٽ، ش |
| پ | پي | 3 dots pointing DOWN below; open inverted triangle; vs ب، ڦ |
| ڦ | ڦي | Fay base + 4 dots above; loop may hollow or close; vs ف، ق |
| ج | جيم | 1 dot inside/below; vs ڄ، ڃ، چ، ڇ، ح، خ |
| ڄ | ڄي | 2 VERTICAL dots inside, implosive /ʄ/; merge to a bar; vs ج، ڃ |
| جھ | جھي | digraph ج+ھ; second loop connects seamlessly |
| ڃ | ڃي | 2 HORIZONTAL dots inside, /ɲ/; never word-initial |
| چ | چي | 3 dots down inside; fast pen draws a "v"; vs ج، ڇ، ح |
| ڇ | ڇي | 4 dots inside; cross-hatch or heavy spot; vs چ |
| ح | حاءِ | Jeem with 0 dots, open hook; loanwords; vs ج، خ |
| خ | خاءِ | 1 dot above crown; drifts left; vs ح، غ |
| د | دال | right-join only; vs ذ، ڊ، ڌ، ڏ، ڍ، ر |
| ڌ | ڌال | 2 HORIZONTAL dots above; fuse to bar; vs ڍ |
| ڏ | ڏال | 3 dots DOWN above, implosive /ɗ/; vs ذ، ث |
| ڊ | ڊال | 1 dot below, retroflex /ɖ/; paper specks fake it; vs د |
| ڍ | ڍال | 2 HORIZONTAL dots below; mirror-pair of ڌ |
| ذ | ذال | 1 dot above; loanwords; vs ز، د |
| ر | ري | diagonal plunge below baseline; vs ز، ڙ، و |
| ڙ | ڙي | 4 dots above, retroflex /ɽ/; never word-initial; vs ر، ز |
| ز | زي | 1 dot above; vs ذ، ر |
| س | سين | 2 teeth + sub-baseline bowl; teeth flatten at speed; vs ش، ص |
| ش | شين | 3 dots UP; merge to ^ over crests; vs س، ث |
| ص | صاد | teardrop loop + mandatory tooth; vs ض، س |
| ض | ضاد | ص + 1 dot above; vs ظ، ز |
| ط | طاءِ | ascender into oval loop; vs ظ |
| ظ | ظاءِ | ط + 1 dot upper-right of loop; vs ط، ض |
| ع | عين | open hook initially; closed ink-filled knot medially; vs غ، ف |
| غ | غين | ع + 1 dot above; vs ع، خ |
| ف | في | flat loop + 1 dot above; vs ڦ، ق، و |
| ڦ | ڦي | Fay + 4 dots above; compress to square dash; vs ف، پ |
| ق | قاف | Fay-like initially; finally deep bowl + 2 dots above; vs ف، ل |
| ڪ | ڪاف | swash Kaaf: open hook, NO upper bar, /k/; vs ک، گ، ل |
| ک | کيفي | loop-neck Keheh = aspirated /kʰ/ as ONE grapheme (not Urdu کھ); vs ڪ، ھ |
| گ | گاف | parallel double diagonal bar; vs ڪ، ڳ، ڱ |
| ڳ | ڳاف | گ + 2 VERTICAL dots below, /ɠ/; merge to dash under stem; vs گ، ڱ |
| گھ | گھي | digraph گ+ھ; counted as an independent letter |
| ڱ | ڱانڱو | گ + 2 HORIZONTAL dots above, /ŋ/; rare initially; vs گ، ڳ |
| ل | لام | tall ascender, deep final curve; vs ا، ڪ، ع |
| م | ميم | closed head; tail short and angled down, no long drop; vs و، ھ، ه |
| ن | نون | tooth + 1 dot above; final wide bowl + central dot; vs ڻ، ب، ي |
| ڻ | ڻون | Noon + rim loop/vertical stroke on the right; never initial; vs ن، ل، ٺ |
| و | واؤ | closed loop, right-join, breaks left connection; vs ر، د، ف، م |
| ھ | هاءِ | do-chashmee Heh, double butterfly loop in all positions; vs م، ي، ء |
| ء | همزو | non-joining; rides carriers ئ ؤ أ; vs ع |
| ي | ياءِ | 2 HORIZONTAL dots below; final swan-neck bowl; vs ب، ٻ، ڀ، ت، ٿ |

Joining behavior: right-joining letters (ا د ذ ر ز ڙ و) never connect on their left — a pen-lift at that edge marks a word boundary (PAW break). ء never joins at all. Every other letter joins on both sides; a missing left connection on a dual-joining letter signals a segmentation point, not a new letter.

Verified exemplars: اَکِ eye, ٻلي cat, ڀِتِ wall, تارو star, ٿيلهو bag, ڏند tooth, ڊول bucket, ڪتاب book, ڳئون cow, گھوڙو horse, پهاڙ mountain, وڻ tree, ھٿ hand, يار friend.

## §3 Dot Discipline

- Dots are the primary letter evidence: fix position (above/below/inside), orientation (vertical vs horizontal), and level (super- vs sub-baseline) before naming any letter.
- Writers stroke the whole rasm first, then add dots on the pen-lift: dots lag left or lead right of the anchor tooth and drift into adjacent letters in multi-dot words (ٻيٽِي).
- Merger patterns: 2 dots → single dash, diagonal tick, or vertical hyphen; 3 dots → circumflex ^, chevron v, or zigzag ~; 4 dots (ڀ ٿ ڦ ڙ ڇ) → small loop, + or × hatch, asterisk tap, or one broad stroke.
- Paper grain vs real dot: specks, bleed-through, and stray ink lack the writer's pen pressure and consistent feathering; a true dot matches the implement's habits (§8).
- Dots under one line fuse visually with dots above the next line, creating phantom letters — check interlinear spacing before counting.
- Never guess dots: a faint or ambiguous dot never justifies the convenient letter; hold the word unresolved and apply §7.
- When the baseline is obscured, position outranks count: a sub-baseline cluster is ڀ, an above-tooth cluster is ٿ.

## §4 Ductus and Speed Artifacts

- Fast writing distorts predictably: medial teeth (ـبـ ـتـ ـيـ ـنـ سـ) flatten into one wave; loops (ف ق م عـ ـغـ و) collapse into blobs or angular peaks; terminal strokes taper into hairlines that mimic extra letters (a run like ـبنيـ becomes one wave with floating dots); stems (ا ل ط ڪ گ) lean left 15–35° and collide with the previous word.
- Print is Naskh (horizontal baseline, minimal stacking). Handwriting mixes Nastaliq: words slope downward right-to-left, and ج چ ح خ م ھ stack vertically above the next consonant (محبت، تاريخ) — read stacks top-to-bottom, right-to-left.

## §5 Script Distinctives vs Urdu, Arabic, Persian

- Urdu, Arabic, and Persian are typographic baselines only; never substitute their conventions for Sindhi rules.
- Seven dedicated aspirate graphemes: ڀ ٿ ٺ ڇ ڌ ڍ ک; only جھ and گھ are digraphs.
- Four implosives absent from Urdu/Arabic/Persian: ٻ /ɓ/, ڄ /ʄ/, ڏ /ɗ/, ڳ /ɠ/. Typical misreads: ٻ→ي، ڄ→ج، ڏ→ذ/ث، ڳ→گ.
- Retroflexes are dot-marked, never the Urdu ṭo'ē: ٽ، ٺ، ڊ، ڍ، ڙ، ڻ.
- Cross-script lookalikes: Arabic ك and dotless ٮ are not Sindhi ڪ; Urdu ہ/Arabic ه are not do-chashmee ھ; Urdu ڈ/ڑ (ṭo'ē) are not ڊ/ڙ.
- Native words end in short vowels; case is postpositional with oblique stems.

## §6 Visual Confusion Atlas

Bā' family (boat base), by dots: ب 1 below; ٻ 2 vertical below; پ 3 down below; ڀ 4 below; ت 2 horizontal above; ٺ 2 vertical above; ٽ 3 down above; ث 3 up above; ٿ 4 above; medial يـ 2 horizontal below.
- ٻ vs ي: vertical pair below = ٻ; horizontal dash = ي.
- ٺ vs ت: vertical tick above = ٺ; horizontal dash = ت; the 45° tilt is the classic error.
- ٽ vs ث: downward triangle/v = ٽ; upward ^ = ث.
- ڀ vs ٿ: cluster below the baseline = ڀ; above the tooth = ٿ.

Jīm family (crown + crescent bowl): ح 0 dots; ج 1 below/inside; خ 1 above; ڄ 2 vertical inside; ڃ 2 horizontal inside; چ 3 down inside; ڇ 4 inside.
- ڄ vs ڃ: vertical dots = ڄ; horizontal = ڃ. ڃ never starts a native word, so a word-initial two-dot crown is ڄ (ڄاڻ، ڄڀ); ڃ favors palatal neighborhoods (ڄڃ). Writer-habit check: if the writer draws dot pairs as single descending strokes elsewhere on the page, a slanted in-loop stroke is ڄ.

Dāl family (angled curve): د 0 dots; ذ 1 above; ڊ 1 below; ڌ 2 horizontal above; ڍ 2 horizontal below; ڏ 3 down above.
- ڌ vs ڍ: dots above = ڌ; below = ڍ; interlinear ink drops fake ڌ — confirm line membership by ink color, pressure, and margins.
- ڊ vs د: specks below د fake ڊ; the real dot carries the writer's pen pressure and feathering.

Kāf/Gāf family: ڪ open swash, no bar; ک loop-neck; گ double bar; ڳ double bar + 2 vertical below; گھ digraph; ڱ double bar + 2 horizontal above.
- ڪ vs ک: open sweeping base = ڪ; explicit internal loop = ک.
- ڳ vs گ: two vertical dots below, often a single dash crossing the baseline under the stem.

## §7 Morpho-Syntactic Engine

When ink yields multiple candidates, filter with grammar; discard any reading that violates agreement, semantic fit, or clitic legality unless the strokes explicitly demand it. Semantic fit is binding: a reading must fill a coherent subject/object/verb role in the sentence — grammatically fluent but meaningless strings are rejected.

Function-word lexicon for cross-checking ambiguous spans:
- Postpositions: جو جي جا جون (genitive, agree with the head noun), کي dative/accusative, کان from/than, ۾ in, تي on, تان from upon, سان with, لاءِ for, مان out of.
- Pronouns: مان/آئون I; اسين/اسان we; تون you.sg; توهان/اوهين you.pl; هو/هي he/she/it; هن/انهن oblique sg/pl; پاڻ self.
- Copulas: آهي is.sg; آهن are.pl; هو/هئي was m/f.sg; هئا/هُيون were m/f.pl; ٿئي/ٿيو become.
- Connectors: ۽ and; پر but; ته that/then; جيڪڏهن if; ڇو ته because; جڏهن/تڏهن when/then.

Agreement checks:
- SOV order; postpositions govern oblique stems.
- Past/perfective transitives are ergative: the verb agrees in gender and number with the OBJECT; the agent takes the oblique form.
- Pronominal suffixes clamp to nouns, postpositions, and verbs: sg ـمِ my/by me, ـئي your, ـسِ his/her; pl ـسون our, ـوَ your, ـنِ their (پُٽَسِ "his son", چيومانسِ "I said to him"). Check a word-final ـسِ against this paradigm before reading it as another letter.
- Every native word ends in a vowel: masculine singular -u (ڇوڪرُ، گھرُ); oblique masculine -a (گھرَ ۾); feminine -a/-i. Expected final vowels guide recognition at morpheme boundaries even when unmarked.

## §8 Practical Handwriting OCR Inspection Protocol

Pass 1 — full page: judge resolution, contrast, ink spread, and bleed-through; identify the implement (ballpoint: narrow uniform stroke; fountain: variable pressure, ink pooling at stroke ends; qalam/marker: broad directional edge); classify style (Naskh vs Nastaliq-influenced); map line bands right-to-left with skew and curvature, correcting for baseline slant before any glyph work; separate running text from marginal notes, interlinear corrections, and deletions; watch descender/ascender collisions between adjacent lines.

Pass 2 — line/region: trace each word's continuous rasm right-to-left; count teeth; locate pen-lifts (PAW boundaries); register every dot and its distance from the anchor tooth (drift check, §3).

Pass 3 — glyph: match strokes against §2 and resolve pairs with §6; settle the remainder with §7.

Zoom (300%+) when dots are faint or contested, interlinear overlap is suspected, or loops have collapsed.

Blind re-pass: re-read every uncertain word out of context or in reverse before committing; if the two readings disagree, flag rather than force.

## §9 Numerals, Marks, and Exam-Header Conventions

- Numerals are Arabic-Indic: ۰۱۲۳۴۵۶۷۸۹. Keep digits as digits; they never join cursive; ۱ is a classic false match for ا. Ambiguous numerals follow the same flag rule as ambiguous letters.
- Header lines carry structure: کل نمبر (total marks), question numbers, per-question marks, dates. Transcribe headers verbatim, right side first, numerals intact.
- Diacritics َ (zabar /ə/), ِ (zer /ɪ/), ُ (pesh /ʊ/) encode grammar (§7) and are often omitted in fast writing; never add them speculatively. Tanwīn (اً) and hamza carriers (ئ ؤ أ) belong to the word.
- Attribute every mark to the correct line (§3 fusion rule).

## §10 Latin Transliteration Standard

Transliterate character-by-character, preserving every Sindhi-specific distinction; never merge implosives with plain stops, aspirates with plain consonants, or retroflexes with dentals.

ا a/ā/' | ب b | ٻ ɓ | ڀ bh | ت t | ٿ th | ٽ ṭ | ٺ ṭh | ث s | پ p | ڦ ph | ج j | ڄ ʄ | جھ jh | ڃ ñ | چ ch | ڇ chh | ح ḥ | خ kh | د d | ڌ dh | ڏ ɗ | ڊ ḍ | ڍ ḍh | ذ z | ر r | ڙ ṛ | ز z | س s | ش sh | ص ṣ | ض z | ط t | ظ z | ع ' | غ gh | ف f | ق q | ڪ k | ک kh | گ g | ڳ ɠ | گھ gh | ڱ ṅ | ل l | م m | ن n | ڻ ṇ | و w/v/o/ū | ھ h | ء ' | ي y/ī/e/ai

Diacritics and long vowels: َ a | ِ i | ُ u | آ ā | اي e/ī | او o/ū | ئ 'i/'e | اً an (tanwīn).
