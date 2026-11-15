import ZAI from "z-ai-web-dev-sdk";
import fs from "fs";
const zai = await ZAI.create();
const out = JSON.parse(fs.readFileSync("/home/z/research.json", "utf8"));
const retry = [
  { k: "roman-urdu", q: "Hinglish Roman Urdu app UI language Pakistan users preference" },
  { k: "wa-share", q: "WhatsApp share button teachers worksheets Pakistan mobile web" },
  { k: "attention-span", q: "user attention inactivity hint tooltip timing research seconds before showing hint" },
];
for (const { k, q } of retry) {
  try {
    const res = await zai.functions.invoke("web_search", { query: q, num: 5 });
    out[k] = { q, items: res.map(r => ({ t: r.name || r.title, u: r.url || r.link, s: (r.snippet || r.description || "").slice(0, 320) })) };
    console.log(`OK ${k}: ${res.length}`);
  } catch (e) { console.log(`ERR ${k}`); }
}
// Deep-read the two most decision-critical sources
try {
  const cm = await zai.functions.invoke("page_reader", { url: out.coachmarks.items[0].u });
  out.coachmarks_full = (JSON.stringify(cm)).slice(0, 4000);
  console.log("OK page_read coachmarks");
} catch (e) { console.log("ERR page_read coachmarks"); }
try {
  const dl = await zai.functions.invoke("page_reader", { url: out["download-ux"].items[0].u });
  out.downloadux_full = (JSON.stringify(dl)).slice(0, 4000);
  console.log("OK page_read download-ux");
} catch (e) { console.log("ERR page_read download-ux"); }
fs.writeFileSync("/home/z/research.json", JSON.stringify(out, null, 2));
console.log("DONE");
