import ZAI from "z-ai-web-dev-sdk";

const QUERIES = [
  // Download UX for non-technical users
  { k: "download-ux", q: "Nielsen Norman Group download files UX best practices users cannot find downloads" },
  { k: "share-api", q: "Web Share API level 2 share files navigator.share mobile fallback download UX pattern" },
  { k: "mobile-download", q: "non-technical users mobile browser downloads confusion Android Chrome iOS Safari where did my file go UX" },
  // Icons
  { k: "icons", q: "icon usability research recognition versus recall Nielsen Norman icons need labels" },
  { k: "file-icons", q: "file format icon design PDF document icon usability affordance download button research" },
  // First-time guidance
  { k: "coachmarks", q: "Nielsen Norman coach marks onboarding research effectiveness overlay tours" },
  { k: "ftue", q: "first-time user experience onboarding research paper task completion in-app guidance study" },
  { k: "progressive-disclosure", q: "progressive disclosure usability NN g research complexity novice users" },
  // Idle nudges
  { k: "idle", q: "idle time detection user interface nudge re-engage pattern UX research inactivity timeout" },
  // Localization / audience
  { k: "roman-urdu", q: "Roman Urdu UI localization Pakistan low digital literacy users interface language guidance" },
  { k: "literacy", q: "designing interfaces for low digital literacy users Pakistan mobile first research guidelines" },
  // Motion
  { k: "motion", q: "web animations compositor only transform opacity 120hz best practices will-change jank" },
  { k: "reduced-motion", q: "prefers-reduced-motion WCAG 2.3.3 animation from interactions vestibular" },
  // Touch
  { k: "touch", q: "WCAG 2.5.8 target size minimum 24 AA 44px touch targets mobile guideline" },
];

const zai = await ZAI.create();
const out = {};
for (const { k, q } of QUERIES) {
  try {
    const res = await zai.functions.invoke("web_search", { query: q, num: 5 });
    out[k] = { q, items: res.map(r => ({ t: r.name || r.title, u: r.url || r.link, s: (r.snippet || r.description || "").slice(0, 320) })) };
    console.log(`OK ${k}: ${res.length} results`);
  } catch (e) {
    out[k] = { q, err: String(e && e.message || e) };
    console.log(`ERR ${k}: ${e && e.message}`);
  }
}
const fs = await import("fs");
fs.writeFileSync("/home/z/research.json", JSON.stringify(out, null, 2));
console.log("WROTE /home/z/research.json");
