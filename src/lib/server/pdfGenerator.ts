import fs from "node:fs";
import type { Browser } from "playwright-core";

let browserPromise: Promise<Browser> | null = null;

const CHROMIUM_CANDIDATES = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  process.env.CHROMIUM_PATH,
  "/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell",
  "/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/google-chrome",
].filter((p): p is string => Boolean(p && p.trim()));

export function resolveChromiumExecutablePath(): string | undefined {
  for (const candidate of CHROMIUM_CANDIDATES) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      // ignore fs permission errors
    }
  }
  return undefined;
}

export function isPdfGeneratorAvailable(): boolean {
  return Boolean(resolveChromiumExecutablePath());
}

export function sanitizePdfFilename(title?: string | null): string {
  const cleaned = String(title || "document")
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80);
  return cleaned || "document";
}

async function getBrowser(): Promise<Browser> {
  if (browserPromise) {
    try {
      const existing = await browserPromise;
      if (existing.isConnected()) return existing;
    } catch {
      browserPromise = null;
    }
  }
  browserPromise = (async () => {
    const { chromium } = await import("playwright-core");
    const executablePath = resolveChromiumExecutablePath();
    const browser = await chromium.launch({
      ...(executablePath ? { executablePath } : {}),
      headless: true,
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
        "--disable-gpu",
        "--font-render-hinting=none",
      ],
    });
    browser.on("disconnected", () => {
      browserPromise = null;
    });
    return browser;
  })();
  return browserPromise;
}

export async function closePdfBrowser(): Promise<void> {
  const pending = browserPromise;
  browserPromise = null;
  if (!pending) return;
  try {
    const browser = await pending;
    await browser.close();
  } catch {
    // ignore cleanup errors
  }
}

const PDF_PRINT_CSS = `
  @page { size: A4; margin: 0; }
  html, body {
    margin: 0 !important;
    padding: 0 !important;
    background: #ffffff !important;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  .page {
    width: 210mm !important;
    height: 297mm !important;
    min-height: 297mm !important;
    max-height: 297mm !important;
    margin: 0 auto !important;
    box-shadow: none !important;
    box-sizing: border-box !important;
    overflow: hidden !important;
    page-break-after: always !important;
    break-after: page !important;
  }
  .page:last-child {
    page-break-after: auto !important;
    break-after: auto !important;
  }
  [data-just-updated] {
    animation: none !important;
    background-color: transparent !important;
    box-shadow: none !important;
  }
`;

export function prepareHtmlForPdf(rawHtml: string, title?: string): string {
  // Strip preview chrome <style data-sd-frame> blocks so we get clean white A4 sheets
  let html = String(rawHtml || "").replace(
    /<style[^>]*data-sd-frame[^>]*>[\s\S]*?<\/style>/gi,
    ""
  );
  const injectStyle = `<style data-qb-pdf-print>${PDF_PRINT_CSS}</style>`;
  if (/<\/head>/i.test(html)) {
    html = html.replace(/<\/head>/i, `${injectStyle}</head>`);
  } else if (/<body[^>]*>/i.test(html)) {
    html = html.replace(/<body[^>]*>/i, (m) => `${m}${injectStyle}`);
  } else {
    const safeTitle = String(title || "QuillBytes Document")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
    html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${safeTitle}</title>${injectStyle}</head><body><div class="page">${html}</div></body></html>`;
  }
  return html;
}

function normalizeBareHtmlDocument(rawHtml: string, title?: string): string {
  let html = String(rawHtml || "")
    .replace(/<style[^>]*data-sd-frame[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<style[^>]*data-qb-pdf-print[^>]*>[\s\S]*?<\/style>/gi, "")
    .trim();

  if (!/<html[\s>]/i.test(html)) {
    const safeTitle = escapeHtmlText(title || "QuillBytes Document");
    const isRtl = /[\u0600-\u06FF]/.test(html);
    html = `<!DOCTYPE html><html dir="${isRtl ? "rtl" : "ltr"}"><head><meta charset="utf-8"><title>${safeTitle}</title><style>*{box-sizing:border-box;margin:0;padding:0;}@page{size:A4;margin:0;}body{background:#fff;color:#111;font-family:${
      isRtl
        ? "'Noto Naskh Arabic','Amiri',serif;direction:rtl;line-height:1.85"
        : "Georgia,'Times New Roman',serif;line-height:1.5"
    };}.page{width:210mm;height:297mm;padding:12mm 14mm 15mm;position:relative;overflow:hidden;background:#fff;}</style></head><body>${
      /class\s*=\s*["'][^"']*\bpage\b/i.test(html) ? html : `<div class="page">${html}</div>`
    }</body></html>`;
  }
  return html;
}

/**
 * Measures real rendered A4 layout inside headless Chromium and automatically splits
 * any overflowing .page or long flow into crisp, exact 210mm x 297mm A4 sheets with
 * zero mid-line clipping, orphan heading protection, repeated table headers, and
 * synchronized page numbers — ensuring 1:1 parity across A4Preview, high-res shots, and PDF.
 */
export async function paginateA4HtmlWithChromium(
  rawHtml: string,
  title?: string
): Promise<{ html: string; pages: number; wasRepaginated: boolean }> {
  const baseHtml = normalizeBareHtmlDocument(rawHtml, title);
  if (!isPdfGeneratorAvailable()) {
    const matches = baseHtml.match(/class\s*=\s*["'](?:[^"']*\s)?page(?:\s[^"']*)?["']/gi);
    return { html: baseHtml, pages: Math.max(1, matches ? matches.length : 1), wasRepaginated: false };
  }

  const browser = await getBrowser();
  const context = await browser.newContext({
    viewport: { width: 794, height: 1123 },
    deviceScaleFactor: 2,
  });

  try {
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    await page.setContent(baseHtml, { waitUntil: "domcontentloaded", timeout: 12_000 });
    await page.emulateMedia({ media: "print" });

    // Wait briefly for web fonts & images so measured line heights match print pass
    await page.evaluate(async () => {
      const waitFonts = Promise.race([
        document.fonts?.ready ?? Promise.resolve(),
        new Promise((r) => setTimeout(r, 2200)),
      ]);
      const imgs = Array.from(document.images || []);
      const waitImgs = Promise.race([
        Promise.all(
          imgs.map((img) =>
            img.complete
              ? Promise.resolve()
              : new Promise((res) => {
                  img.addEventListener("load", res, { once: true });
                  img.addEventListener("error", res, { once: true });
                })
          )
        ),
        new Promise((r) => setTimeout(r, 2200)),
      ]);
      await Promise.all([waitFonts, waitImgs]);
    });

    const result = (await page.evaluate(`(() => {
      const A4_PX_H = 1122;

      document
        .querySelectorAll("style[data-qb-a4-lock], style[data-qb-measure], style[data-qb-pdf-print]")
        .forEach((s) => s.remove());

      const measureStyle = document.createElement("style");
      measureStyle.setAttribute("data-qb-measure", "1");
      measureStyle.textContent = [
        "@page { size: A4; margin: 0; }",
        "html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; }",
        ".page { width: 210mm !important; height: auto !important; min-height: 0 !important; max-height: none !important; overflow: visible !important; margin: 0 !important; box-shadow: none !important; box-sizing: border-box !important; position: relative !important; }",
      ].join("\\n");
      (document.head || document.documentElement).appendChild(measureStyle);

      let sourcePages = Array.from(document.querySelectorAll(".page"));
      if (sourcePages.length === 0) {
        const wrapper = document.createElement("div");
        wrapper.className = "page";
        wrapper.style.padding = "12mm 14mm 15mm";
        while (document.body.firstChild) {
          wrapper.appendChild(document.body.firstChild);
        }
        document.body.appendChild(wrapper);
        sourcePages = [wrapper];
      }

      const bodyText = document.body.textContent || "";
      const hasArabicScript = /[\\u0600-\\u06FF]/.test(bodyText);
      const isRtl =
        document.documentElement.getAttribute("dir") === "rtl" ||
        getComputedStyle(document.body).direction === "rtl" ||
        getComputedStyle(sourcePages[0]).direction === "rtl";
      const isExam =
        /(?:section\\s*[abc]|multiple choice|short answer|descriptive|mcqs|حصہ|سوال نمبر|کثیر الانتخابی|مختصر جواب)/i.test(
          bodyText
        );

      const toLocalNum = (n) => {
        if (!hasArabicScript) return String(n);
        return String(n).replace(/\\d/g, (d) => String.fromCharCode(0x06f0 + Number(d)));
      };

      const anyOverflow = sourcePages.some((p) => Math.ceil(p.scrollHeight) > A4_PX_H + 2);
      const firstCs = getComputedStyle(sourcePages[0]);
      const templateClass = sourcePages[0].className || "page";
      const padBottomPx = Math.max(parseFloat(firstCs.paddingBottom) || 54, 54);
      const padTopPx = parseFloat(firstCs.paddingTop) || 42;
      const padLeftPx = parseFloat(firstCs.paddingLeft) || 53;
      const padRightPx = parseFloat(firstCs.paddingRight) || 53;
      const usableInnerPx = Math.max(600, A4_PX_H - padTopPx - padBottomPx);

      let wasRepaginated = false;
      let finalPages = sourcePages;

      if (anyOverflow) {
        wasRepaginated = true;
        let tableGroupSeq = 0;
        let listGroupSeq = 0;
        const rawUnits = [];

        const isStrictlyAtomic = (el) =>
          el.matches(
            "h1, h2, h3, h4, h5, h6, .board-head, .meta-bar, .sec-head, .sec-row, .sec-note, .mcq-item, .arabic-verse, .end-rule, .or-sep, .p-ans, pre, blockquote, figure, hr, tr, .frame"
          );

        const isKeepWithNext = (el) =>
          el.matches(
            "h1, h2, h3, h4, h5, h6, .board-head, .sec-head, .sec-row, .sec-note, .sec-inst, .subhead, .part-head, .q-prompt, .q-stem, .q-title"
          ) || /^H[1-6]$/.test(el.tagName);

        const pushElementUnits = (el) => {
          if (el.matches(".page-num, .cont-foot, script, style")) return;
          if (!el.textContent?.trim() && !el.querySelector("img, svg, hr, table, .ansline")) {
            return;
          }

          const rect = el.getBoundingClientRect();
          const elH = rect.height || el.scrollHeight || 0;

          if (el.tagName === "TABLE") {
            const thead = el.querySelector(":scope > thead");
            const rows = Array.from(el.querySelectorAll(":scope > tbody > tr, :scope > tr"));
            if (rows.length >= 2 && elH > usableInnerPx * 0.35) {
              const gid = "t_" + (++tableGroupSeq);
              rows.forEach((row) => {
                const cloneTable = document.createElement("table");
                cloneTable.className = el.className;
                const st = el.getAttribute("style");
                if (st) cloneTable.setAttribute("style", st);
                cloneTable.setAttribute("data-qb-tgroup", gid);
                if (thead) cloneTable.appendChild(thead.cloneNode(true));
                const tbody = document.createElement("tbody");
                const rowClone = row.cloneNode(true);
                tbody.appendChild(rowClone);
                cloneTable.appendChild(tbody);
                rawUnits.push({
                  el: cloneTable,
                  tableGroup: gid,
                  theadEl: thead ? thead.cloneNode(true) : null,
                  rowEl: rowClone,
                });
              });
              return;
            }
            rawUnits.push({ el: el.cloneNode(true) });
            return;
          }

          if ((el.tagName === "UL" || el.tagName === "OL") && elH > usableInnerPx * 0.35) {
            const items = Array.from(el.children).filter((c) => c.tagName === "LI");
            if (items.length >= 2) {
              const lid = "l_" + (++listGroupSeq);
              const tag = el.tagName;
              items.forEach((li, idx) => {
                const cloneList = document.createElement(tag);
                cloneList.className = el.className;
                const st = el.getAttribute("style");
                if (st) cloneList.setAttribute("style", st);
                cloneList.setAttribute("data-qb-lgroup", lid);
                if (tag === "OL") cloneList.setAttribute("start", String(idx + 1));
                cloneList.appendChild(li.cloneNode(true));
                rawUnits.push({
                  el: cloneList,
                  listGroup: lid,
                  listTag: tag,
                  listItemIndex: idx + 1,
                });
              });
              return;
            }
          }

          if (el.matches(".q-block, .q-row") && elH > 190) {
            const qBody = el.querySelector(":scope > .q-body");
            if (qBody) {
              const bodyPieces = [];
              let leadBuf = [];
              const flushLead = () => {
                if (!leadBuf.length) return;
                const d = document.createElement("div");
                leadBuf.forEach((n) => d.appendChild(n.cloneNode(true)));
                if (d.textContent?.trim() || d.children.length) bodyPieces.push(d);
                leadBuf = [];
              };

              Array.from(qBody.childNodes).forEach((node) => {
                if (node.nodeType === Node.TEXT_NODE) {
                  if (node.textContent?.trim()) leadBuf.push(node);
                } else if (node.nodeType === Node.ELEMENT_NODE) {
                  const childEl = node;
                  if (
                    childEl.matches(".sub-grid, .sub-list, ul, ol") &&
                    childEl.children.length >= 4
                  ) {
                    flushLead();
                    const gridKids = Array.from(childEl.children);
                    const chunkSize = childEl.matches(".sub-grid") ? 2 : 1;
                    for (let k = 0; k < gridKids.length; k += chunkSize) {
                      const subWrap = document.createElement(childEl.tagName);
                      subWrap.className = childEl.className;
                      const st = childEl.getAttribute("style");
                      if (st) subWrap.setAttribute("style", st);
                      gridKids.slice(k, k + chunkSize).forEach((gk) => subWrap.appendChild(gk.cloneNode(true)));
                      bodyPieces.push(subWrap);
                    }
                  } else if (childEl.matches(".arabic-verse, p, div, .or-sep, .mcq-opts")) {
                    flushLead();
                    bodyPieces.push(childEl);
                  } else {
                    leadBuf.push(childEl);
                  }
                }
              });
              flushLead();

              if (bodyPieces.length >= 2) {
                const qNumEl = el.querySelector(":scope > .q-num");
                const qMarksEl = el.querySelector(":scope > .q-marks");
                const firstCount = bodyPieces.length >= 3 ? 2 : 1;

                const makeSlice = (pieces, isFirst) => {
                  const slice = document.createElement("div");
                  slice.className = el.className + (isFirst ? "" : " qb-q-cont");
                  const st = el.getAttribute("style");
                  if (st) slice.setAttribute("style", st);
                  slice.style.marginTop = isFirst ? "" : "0.6mm";
                  slice.style.marginBottom = "1.2mm";
                  if (qNumEl) {
                    const numClone = qNumEl.cloneNode(true);
                    if (!isFirst) numClone.style.visibility = "hidden";
                    slice.appendChild(numClone);
                  }
                  const bodyClone = document.createElement("div");
                  bodyClone.className = qBody.className;
                  const bStyle = qBody.getAttribute("style");
                  if (bStyle) bodyClone.setAttribute("style", bStyle);
                  pieces.forEach((p) => bodyClone.appendChild(p.cloneNode(true)));
                  slice.appendChild(bodyClone);
                  if (qMarksEl) {
                    const marksClone = qMarksEl.cloneNode(true);
                    if (!isFirst) marksClone.style.visibility = "hidden";
                    slice.appendChild(marksClone);
                  }
                  return slice;
                };

                rawUnits.push({ el: makeSlice(bodyPieces.slice(0, firstCount), true) });
                for (let p = firstCount; p < bodyPieces.length; p++) {
                  rawUnits.push({ el: makeSlice([bodyPieces[p]], false) });
                }
                return;
              }
            }
          }

          const csEl = getComputedStyle(el);
          const hasHeavyBorderOrBg =
            (parseFloat(csEl.borderTopWidth) > 0 ||
              parseFloat(csEl.borderLeftWidth) > 0 ||
              (csEl.backgroundColor &&
                csEl.backgroundColor !== "rgba(0, 0, 0, 0)" &&
                csEl.backgroundColor !== "rgb(255, 255, 255)" &&
                csEl.backgroundColor !== "transparent")) &&
            elH <= usableInnerPx * 0.65;

          const shouldUnpack =
            !isStrictlyAtomic(el) &&
            !hasHeavyBorderOrBg &&
            el.children.length >= 2 &&
            (el.matches("section, .sec, .section, .mcq-list, main, article, .module, .chapter") ||
              elH > usableInnerPx * 0.42);

          if (shouldUnpack) {
            Array.from(el.childNodes).forEach((child) => {
              if (child.nodeType === Node.ELEMENT_NODE) {
                pushElementUnits(child);
              } else if (child.nodeType === Node.TEXT_NODE && child.textContent?.trim()) {
                const p = document.createElement("div");
                p.textContent = child.textContent.trim();
                rawUnits.push({ el: p });
              }
            });
            return;
          }

          rawUnits.push({ el: el.cloneNode(true) });
        };

        sourcePages.forEach((sp) => {
          Array.from(sp.childNodes).forEach((child) => {
            if (child.nodeType === Node.ELEMENT_NODE) {
              pushElementUnits(child);
            } else if (child.nodeType === Node.TEXT_NODE && child.textContent?.trim()) {
              const d = document.createElement("div");
              d.textContent = child.textContent.trim();
              rawUnits.push({ el: d });
            }
          });
        });

        const staging = document.createElement("div");
        staging.setAttribute("data-qb-staging", "1");
        document.body.appendChild(staging);

        const makeBlankPage = () => {
          const p = document.createElement("div");
          p.className = templateClass;
          p.style.paddingTop = padTopPx + "px";
          p.style.paddingRight = padRightPx + "px";
          p.style.paddingBottom = padBottomPx + "px";
          p.style.paddingLeft = padLeftPx + "px";
          if (isRtl) p.style.direction = "rtl";
          staging.appendChild(p);
          return p;
        };

        const appendUnitToPage = (pageEl, unit) => {
          const lastChild = pageEl.lastElementChild;
          if (
            unit.tableGroup &&
            unit.rowEl &&
            lastChild?.getAttribute("data-qb-tgroup") === unit.tableGroup
          ) {
            const tbody = lastChild.querySelector("tbody") || lastChild;
            const rowClone = unit.rowEl.cloneNode(true);
            tbody.appendChild(rowClone);
            return {
              undo: () => rowClone.remove(),
            };
          }
          if (
            unit.listGroup &&
            lastChild?.getAttribute("data-qb-lgroup") === unit.listGroup
          ) {
            const li = unit.el.firstElementChild?.cloneNode(true);
            if (li) {
              lastChild.appendChild(li);
              return { undo: () => li.remove() };
            }
          }

          const clone = unit.el.cloneNode(true);
          pageEl.appendChild(clone);
          return {
            undo: () => clone.remove(),
          };
        };

        const packedPages = [];
        let curPage = makeBlankPage();

        for (let i = 0; i < rawUnits.length; i++) {
          const unit = rawUnits[i];
          const hadChildren = curPage.children.length > 0;
          const op = appendUnitToPage(curPage, unit);

          let overflows = curPage.scrollHeight > A4_PX_H;
          if (!overflows && hadChildren && isKeepWithNext(unit.el) && i + 1 < rawUnits.length) {
            const peekOps = [];
            let j = i + 1;
            while (j < rawUnits.length && isKeepWithNext(rawUnits[j].el) && peekOps.length < 3) {
              peekOps.push(appendUnitToPage(curPage, rawUnits[j]));
              j++;
            }
            if (j < rawUnits.length) {
              peekOps.push(appendUnitToPage(curPage, rawUnits[j]));
            }
            const chainOverflows = curPage.scrollHeight > A4_PX_H;
            for (let k = peekOps.length - 1; k >= 0; k--) {
              peekOps[k].undo();
            }
            if (chainOverflows) {
              overflows = true;
            }
          }

          if (overflows && hadChildren) {
            op.undo();
            packedPages.push(curPage);
            curPage = makeBlankPage();
            appendUnitToPage(curPage, unit);
          }
        }
        if (curPage.children.length > 0) {
          packedPages.push(curPage);
        }

        sourcePages.forEach((sp) => sp.remove());
        packedPages.forEach((pp) => document.body.appendChild(pp));
        staging.remove();
        finalPages = packedPages.filter(
          (p) => p.textContent?.trim() || p.querySelector("img, svg, table, hr, .ansline")
        );
        if (finalPages.length === 0) {
          const emptyP = makeBlankPage();
          staging.remove();
          document.body.appendChild(emptyP);
          finalPages = [emptyP];
        }
      }

      const total = finalPages.length;
      finalPages.forEach((p, idx) => {
        p.querySelectorAll(".page-num, .cont-foot").forEach((f) => f.remove());
        p.style.position = "relative";
        if (parseFloat(getComputedStyle(p).paddingBottom) < 52) {
          p.style.paddingBottom = "15mm";
        }
        if (idx < total - 1 && isExam) {
          const cont = document.createElement("div");
          cont.className = "cont-foot";
          cont.textContent = hasArabicScript ? "جاری ہے..." : "Continued...";
          p.appendChild(cont);
        }
        const pn = document.createElement("div");
        pn.className = "page-num";
        pn.textContent = hasArabicScript
          ? "( صفحہ " + toLocalNum(idx + 1) + " از " + toLocalNum(total) + " )"
          : "( Page " + (idx + 1) + " of " + total + " )";
        p.appendChild(pn);
      });

      measureStyle.remove();

      const footSide = isRtl ? "left" : "right";
      const lockStyle = document.createElement("style");
      lockStyle.setAttribute("data-qb-a4-lock", "1");
      lockStyle.textContent = [
        "@page { size: A4; margin: 0; }",
        ".page { width: 210mm !important; height: 297mm !important; min-height: 297mm !important; max-height: 297mm !important; box-sizing: border-box !important; overflow: hidden !important; position: relative !important; page-break-after: always !important; break-after: page !important; }",
        ".page:last-child { page-break-after: auto !important; break-after: auto !important; }",
        ".cont-foot { position: absolute; bottom: 9.5mm; " + footSide + ": 14mm; font-size: 9.5pt; font-weight: 700; color: #222; }",
        ".page-num { position: absolute; bottom: 4.5mm; " + footSide + ": 14mm; font-size: 9pt; color: #333; }",
      ].join("\\n");
      (document.head || document.documentElement).appendChild(lockStyle);
      document.documentElement.setAttribute("data-qb-a4-lock", "1");

      return {
        html: "<!DOCTYPE html>\\n" + document.documentElement.outerHTML,
        pages: finalPages.length,
        wasRepaginated,
      };
    })()`)) as { html: string; pages: number; wasRepaginated: boolean };

    return result;
  } finally {
    await context.close().catch(() => {});
  }
}

export async function renderHtmlToPdfBuffer(
  rawHtml: string,
  title?: string
): Promise<Buffer> {
  let htmlForPdf = rawHtml;
  try {
    const paginated = await paginateA4HtmlWithChromium(rawHtml, title);
    htmlForPdf = paginated.html;
  } catch {
    // Fall back gracefully if pre-pagination hits a transient issue
  }

  const prepared = prepareHtmlForPdf(htmlForPdf, title);
  const browser = await getBrowser();
  const context = await browser.newContext({
    viewport: { width: 794, height: 1123 },
    deviceScaleFactor: 2,
  });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    await page.setContent(prepared, { waitUntil: "domcontentloaded", timeout: 12_000 });
    await page.emulateMedia({ media: "print" });

    // Wait briefly for web fonts & images, bounded so offline/slow CDNs never hang
    await page.evaluate(async () => {
      const waitFonts = Promise.race([
        document.fonts?.ready ?? Promise.resolve(),
        new Promise((r) => setTimeout(r, 2200)),
      ]);
      const imgs = Array.from(document.images || []);
      const waitImgs = Promise.race([
        Promise.all(
          imgs.map((img) =>
            img.complete
              ? Promise.resolve()
              : new Promise((res) => {
                  img.addEventListener("load", res, { once: true });
                  img.addEventListener("error", res, { once: true });
                })
          )
        ),
        new Promise((r) => setTimeout(r, 2200)),
      ]);
      await Promise.all([waitFonts, waitImgs]);
    });

    const pdfBytes = await page.pdf({
      format: "A4",
      printBackground: true,
      preferCSSPageSize: true,
      margin: { top: "0mm", right: "0mm", bottom: "0mm", left: "0mm" },
    });
    return Buffer.from(pdfBytes);
  } finally {
    await context.close().catch(() => {});
  }
}

export function escapeHtmlText(text: unknown): string {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Build clean printable A4 HTML for a legacy structured paper session. */
export function buildStructuredPaperHtml(paper: Record<string, unknown>, fallbackTitle?: string): string {
  const header = (paper.header as Record<string, unknown>) || {};
  const title = escapeHtmlText(header.exam_title || header.title || fallbackTitle || "Exam Paper");
  const subject = escapeHtmlText(header.subject || "");
  const cls = escapeHtmlText(header.class_name || header.grade || "");
  const totalMarks = escapeHtmlText(header.total_marks || "");
  const timeAllowed = escapeHtmlText(header.time_allowed || "");
  const sections = Array.isArray(paper.sections) ? paper.sections : [];

  const sectionsHtml = sections
    .map((sec: unknown, sIdx: number) => {
      const s = (sec as Record<string, unknown>) || {};
      const secTitle = escapeHtmlText(s.section_title || s.title || `Section ${sIdx + 1}`);
      const instructions = s.instructions ? `<p class="sec-inst">${escapeHtmlText(s.instructions)}</p>` : "";
      const items = Array.isArray(s.items) ? s.items : Array.isArray(s.questions) ? s.questions : [];
      const itemsHtml = items
        .map((it: unknown, qIdx: number) => {
          const q = (it as Record<string, unknown>) || {};
          const qText = escapeHtmlText(q.question_text_verbatim || q.text || q.prompt || "");
          const qMarks = q.marks != null ? `<span class="q-marks">[${escapeHtmlText(q.marks)}]</span>` : "";
          const opts = Array.isArray(q.options) ? q.options : [];
          const optsHtml = opts.length
            ? `<div class="opts">${opts
                .map((o: unknown, oIdx: number) => `<span>(${String.fromCharCode(97 + oIdx)}) ${escapeHtmlText(o)}</span>`)
                .join("")}</div>`
            : "";
          return `<div class="q-row"><span class="q-num">Q${qIdx + 1}.</span><div class="q-body">${qText}${optsHtml}</div>${qMarks}</div>`;
        })
        .join("");
      return `<section class="sec"><h3>${secTitle}</h3>${instructions}${itemsHtml}</section>`;
    })
    .join("");

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title}</title><style>
    @page { size: A4; margin: 0; }
    body { font-family: Georgia, "Times New Roman", serif; color: #111827; font-size: 11pt; line-height: 1.5; margin: 0; background: #fff; }
    .page { width: 210mm; padding: 14mm 16mm 15mm; box-sizing: border-box; background: #fff; }
    .head { text-align: center; border-bottom: 2px solid #111827; padding-bottom: 8px; margin-bottom: 14px; }
    .head h1 { margin: 0 0 4px; font-size: 16pt; }
    .meta { display: flex; justify-content: space-between; font-size: 10pt; color: #374151; margin-top: 6px; }
    .sec { margin-bottom: 14px; }
    .sec h3 { font-size: 12pt; border-bottom: 1px solid #d1d5db; padding-bottom: 3px; margin: 0 0 6px; }
    .sec-inst { font-style: italic; font-size: 9.5pt; color: #4b5563; margin: 0 0 8px; }
    .q-row { display: flex; gap: 8px; margin-bottom: 8px; align-items: baseline; }
    .q-num { font-weight: 700; min-width: 28px; }
    .q-body { flex: 1; }
    .q-marks { font-weight: 600; font-size: 9.5pt; white-space: nowrap; }
    .opts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px 12px; margin-top: 4px; font-size: 10pt; }
  </style></head><body><div class="page">
    <div class="head">
      <h1>${title}</h1>
      <div class="meta">
        <span>${[subject, cls].filter(Boolean).join(" · ")}</span>
        <span>${[timeAllowed && `Time: ${timeAllowed}`, totalMarks && `Marks: ${totalMarks}`].filter(Boolean).join(" · ")}</span>
      </div>
    </div>
    ${sectionsHtml}
  </div></body></html>`;
}
