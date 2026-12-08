#!/usr/bin/env python3
"""
QuillBytes Server-Side Python Scraper, Google Drive / PDF Downloader,
and Bayesian / Monte Carlo Probability Simulator.

Usage:
  python3 scripts/web_pdf_scraper.py --action fetch_url --url "<URL>" [--follow-pdf]
  python3 scripts/web_pdf_scraper.py --action prob_math   (reads JSON payload on stdin)
"""

import argparse
import base64
import html
import http.cookiejar
import io
import ipaddress
import json
import math
import random
import re
import socket
import ssl
import sys
import urllib.error
import urllib.parse
import urllib.request
import zlib
from html.parser import HTMLParser


USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
MAX_DOWNLOAD_BYTES = 8 * 1024 * 1024  # 8 MB cap for safe inline multimodal transfer


def is_safe_public_url(url: str) -> bool:
    try:
        parsed = urllib.parse.urlparse(url)
        if parsed.scheme not in ("http", "https"):
            return False
        host = (parsed.hostname or "").strip().lower()
        if not host or host in ("localhost", "127.0.0.1", "0.0.0.0", "::1"):
            return False
        try:
            ip = ipaddress.ip_address(host)
            if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved:
                return False
        except ValueError:
            # Resolve DNS to guard against private internal SSRF targets
            try:
                resolved = socket.gethostbyname(host)
                ip = ipaddress.ip_address(resolved)
                if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved:
                    return False
            except Exception:
                pass
        return True
    except Exception:
        return False


def normalize_gdrive_or_docs_url(url: str) -> dict:
    """Detects Google Drive / Docs links and returns direct download metadata."""
    # drive.google.com/file/d/<ID>/view
    m = re.search(r"drive\.google\.com/file/d/([A-Za-z0-9_-]{15,})", url)
    if m:
        fid = m.group(1)
        return {
            "kind": "gdrive",
            "file_id": fid,
            "download_url": f"https://drive.google.com/uc?export=download&id={fid}",
            "alt_url": f"https://drive.usercontent.google.com/download?id={fid}&export=download&confirm=t",
        }
    # drive.google.com/open?id=<ID> or uc?id=<ID>
    m2 = re.search(r"drive\.(?:google|usercontent)\.com/[^?]*\?(?:[^#]*&)?id=([A-Za-z0-9_-]{15,})", url)
    if m2:
        fid = m2.group(1)
        return {
            "kind": "gdrive",
            "file_id": fid,
            "download_url": f"https://drive.google.com/uc?export=download&id={fid}",
            "alt_url": f"https://drive.usercontent.google.com/download?id={fid}&export=download&confirm=t",
        }
    # docs.google.com/document/d/<ID>
    m3 = re.search(r"docs\.google\.com/document/d/([A-Za-z0-9_-]{15,})", url)
    if m3:
        fid = m3.group(1)
        return {
            "kind": "gdocs",
            "file_id": fid,
            "download_url": f"https://docs.google.com/document/d/{fid}/export?format=pdf",
            "text_url": f"https://docs.google.com/document/d/{fid}/export?format=txt",
        }
    return {"kind": "standard", "download_url": url}


AD_OR_SOCIAL_IFRAME_RE = re.compile(
    r"(?:doubleclick\.net|googlesyndication\.com|googletagmanager\.com|facebook\.com/plugins|platform\.twitter\.com|recaptcha)",
    re.I,
)


def unwrap_embedded_viewer_url(abs_url: str) -> str:
    """Unwraps Google Docs / PDF.js / Viewer iframe URLs like ?url=... or ?file=... into the direct target URL."""
    try:
        parsed = urllib.parse.urlparse(abs_url)
        host = (parsed.hostname or "").lower()
        path = (parsed.path or "").lower()
        qs = urllib.parse.parse_qs(parsed.query)
        if ("docs.google.com" in host and ("/gview" in path or "/viewer" in path)) or "pdfjs" in path or "viewer" in path:
            for param in ("url", "file", "src", "doc", "pdf"):
                vals = qs.get(param)
                if vals and vals[0].startswith(("http://", "https://")):
                    return vals[0]
    except Exception:
        pass
    return abs_url


class CleanHtmlExtractor(HTMLParser):
    def __init__(self, base_url: str):
        super().__init__()
        self.base_url = base_url
        self.skip_depth = 0
        self.title = ""
        self.in_title = False
        self.text_chunks = []
        self.pdf_links = []
        self.gdrive_links = []
        self.iframe_links = []
        self.download_page_links = []
        self._seen_links = set()

    def _classify_and_record(self, raw_val: str, tag: str = "", attr_key: str = ""):
        val = (raw_val or "").strip()
        if not val or val.startswith(("#", "javascript:", "mailto:", "data:")):
            return
        abs_url = urllib.parse.urljoin(self.base_url, val)
        unwrapped = unwrap_embedded_viewer_url(abs_url)
        for candidate in (unwrapped, abs_url):
            if not candidate.startswith(("http://", "https://")):
                continue
            if candidate in self._seen_links:
                continue
            low = candidate.lower()
            if "drive.google.com" in low or "docs.google.com/document" in low or "drive.usercontent.google.com" in low:
                self._seen_links.add(candidate)
                self.gdrive_links.append(candidate)
            elif ".pdf" in low or "/download" in low and ("pdf" in low or "paper" in low):
                self._seen_links.add(candidate)
                self.pdf_links.append(candidate)
            elif tag in ("iframe", "frame", "embed", "object") and attr_key in ("src", "data-src", "data"):
                if not AD_OR_SOCIAL_IFRAME_RE.search(low) and "youtube.com/embed" not in low:
                    self._seen_links.add(candidate)
                    self.iframe_links.append(candidate)
            elif tag == "a" and any(kw in low for kw in ("download", "model-paper", "past-paper", "syllabus", "notes", "sindhi", "class-10", "10th")):
                self._seen_links.add(candidate)
                self.download_page_links.append(candidate)

    def handle_starttag(self, tag, attrs):
        t = tag.lower()
        attr_map = dict(attrs)
        for key in ("href", "src", "data-src", "data-href", "data-url", "data"):
            if key in attr_map:
                self._classify_and_record(attr_map.get(key) or "", t, key)

        if t in ("script", "style", "noscript", "svg", "iframe"):
            self.skip_depth += 1
        elif t == "title":
            self.in_title = True
        elif t in ("p", "br", "li", "h1", "h2", "h3", "h4", "tr", "div"):
            self.text_chunks.append("\n")

    def handle_endtag(self, tag):
        t = tag.lower()
        if t in ("script", "style", "noscript", "svg", "iframe") and self.skip_depth > 0:
            self.skip_depth -= 1
        elif t == "title":
            self.in_title = False

    def handle_data(self, data):
        if self.in_title:
            self.title += data
        elif self.skip_depth == 0:
            clean = data.strip()
            if clean:
                self.text_chunks.append(clean + " ")


def scan_raw_html_for_embedded_links(raw_html: str, base_url: str, parser: CleanHtmlExtractor):
    """Finds PDF / Google Drive / iframe links embedded inside JS configs or attributes missed by HTML tags."""
    for m in re.finditer(
        r"""https?://(?:drive\.google\.com|docs\.google\.com|drive\.usercontent\.google\.com)[^\s"'<>\\)]+""",
        raw_html,
        re.I,
    ):
        parser._classify_and_record(html.unescape(m.group(0)), "raw", "href")
    for m in re.finditer(r"""https?://[^\s"'<>\\)]+\.pdf(?:\?[^\s"'<>\\)]*)?""", raw_html, re.I):
        parser._classify_and_record(html.unescape(m.group(0)), "raw", "href")


def build_opener():
    cj = http.cookiejar.CookieJar()
    ctx = ssl.create_default_context()
    opener = urllib.request.build_opener(
        urllib.request.HTTPCookieProcessor(cj),
        urllib.request.HTTPSHandler(context=ctx),
    )
    opener.addheaders = [
        ("User-Agent", USER_AGENT),
        ("Accept", "text/html,application/xhtml+xml,application/pdf,*/*;q=0.8"),
        ("Accept-Language", "en-US,en;q=0.9,ur;q=0.8"),
    ]
    return opener


def read_limited(resp, limit=MAX_DOWNLOAD_BYTES):
    chunks = []
    total = 0
    while True:
        buf = resp.read(65536)
        if not buf:
            break
        chunks.append(buf)
        total += len(buf)
        if total >= limit:
            break
    return b"".join(chunks)


def extract_pdf_text_pure_python(pdf_bytes: bytes) -> str:
    """
    Lightweight pure-Python PDF text extractor (zero external pip deps).
    Decompresses /FlateDecode streams and pulls readable UTF-8 / Latin text ops,
    while allowing the server to also pass PDF bytes to Gemini Vision/OCR for scanned/Urdu PDFs.
    """
    texts = []
    # Find PDF streams and attempt zlib decompression
    for m in re.finditer(rb"stream\r?\n(.*?)\r?\nendstream", pdf_bytes, re.DOTALL):
        raw_stream = m.group(1)
        data = None
        try:
            data = zlib.decompress(raw_stream)
        except Exception:
            if b"BT" in raw_stream and b"Tj" in raw_stream:
                data = raw_stream
        if not data:
            continue
        # Extract literal strings inside (...) before Tj / TJ
        for s_m in re.finditer(rb"\(([^()]{1,400})\)\s*(?:Tj|'|\"|\])", data):
            frag = s_m.group(1)
            frag = frag.replace(rb"\(", b"(").replace(rb"\)", b")").replace(rb"\\", b"\\")
            decoded = frag.decode("utf-8", errors="ignore") or frag.decode("latin-1", errors="ignore")
            printable = re.sub(r"[\x00-\x08\x0b-\x1f\x7f-\x9f]", "", decoded).strip()
            if printable:
                texts.append(printable)
    joined = " ".join(texts)
    joined = re.sub(r"\s+", " ", joined).strip()
    return joined[:16000]


def fetch_url_or_gdrive(
    url: str,
    timeout: int = 15,
    follow_pdf: bool = True,
    max_links: int = 5,
    depth: int = 0,
) -> dict:
    if not is_safe_public_url(url):
        return {"ok": False, "url": url, "error": "URL blocked or invalid scheme"}

    opener = build_opener()
    gd_info = normalize_gdrive_or_docs_url(url)
    target = gd_info["download_url"]

    try:
        req = urllib.request.Request(target)
        with opener.open(req, timeout=timeout) as resp:
            ctype = (resp.headers.get("Content-Type") or "").lower()
            final_url = resp.geturl()
            raw = read_limited(resp)
    except urllib.error.HTTPError as e:
        return {"ok": False, "url": url, "error": f"HTTP {e.code}: {e.reason}"}
    except Exception as e:
        return {"ok": False, "url": url, "error": str(e)[:200]}

    # Check if Google Drive returned an HTML virus-scan / large-file confirm interstitial
    is_pdf = raw.startswith(b"%PDF-") or "application/pdf" in ctype or final_url.lower().endswith(".pdf")
    if not is_pdf and gd_info.get("kind") == "gdrive":
        html_preview = raw.decode("utf-8", errors="ignore")
        confirm_m = re.search(r'name="confirm"\s+value="([^"]+)"', html_preview) or re.search(
            r"confirm=([A-Za-z0-9_-]+)", html_preview
        )
        uuid_m = re.search(r'name="uuid"\s+value="([^"]+)"', html_preview)
        retry_url = gd_info.get("alt_url") or target
        if confirm_m:
            params = {"export": "download", "id": gd_info["file_id"], "confirm": confirm_m.group(1)}
            if uuid_m:
                params["uuid"] = uuid_m.group(1)
            retry_url = "https://drive.usercontent.google.com/download?" + urllib.parse.urlencode(params)
        try:
            with opener.open(urllib.request.Request(retry_url), timeout=timeout) as resp2:
                ctype2 = (resp2.headers.get("Content-Type") or "").lower()
                raw2 = read_limited(resp2)
                if raw2.startswith(b"%PDF-") or "application/pdf" in ctype2:
                    raw = raw2
                    ctype = ctype2
                    final_url = resp2.geturl()
                    is_pdf = True
        except Exception:
            pass

    if is_pdf:
        extracted_text = extract_pdf_text_pure_python(raw)
        b64 = base64.b64encode(raw).decode("ascii") if len(raw) <= MAX_DOWNLOAD_BYTES else ""
        return {
            "ok": True,
            "kind": "pdf",
            "source_origin": gd_info.get("kind", "standard"),
            "url": url,
            "final_url": final_url,
            "byte_length": len(raw),
            "text": extracted_text,
            "needs_vision_ocr": len(extracted_text) < 250,
            "pdf_base64": b64,
        }

    # HTML / Text page parsing
    decoded = raw.decode("utf-8", errors="replace")
    parser = CleanHtmlExtractor(final_url)
    try:
        parser.feed(decoded)
    except Exception:
        pass
    scan_raw_html_for_embedded_links(decoded, final_url, parser)

    clean_text = html.unescape("".join(parser.text_chunks))
    clean_text = re.sub(r"[ \t]+", " ", clean_text)
    clean_text = re.sub(r"\n{3,}", "\n\n", clean_text).strip()[:16000]

    iframe_texts = []
    if depth < 2 and parser.iframe_links:
        for iframe_url in parser.iframe_links[:3]:
            if iframe_url == url or iframe_url == final_url:
                continue
            sub_iframe = fetch_url_or_gdrive(
                iframe_url,
                timeout=10,
                follow_pdf=False,
                max_links=max(1, max_links - 1),
                depth=depth + 1,
            )
            if not sub_iframe.get("ok"):
                continue
            if sub_iframe.get("kind") == "pdf":
                if iframe_url not in parser.pdf_links and iframe_url not in parser.gdrive_links:
                    parser.pdf_links.append(iframe_url)
            else:
                if sub_iframe.get("text"):
                    iframe_texts.append(f"[IFRAME {iframe_url}]\n{sub_iframe['text'][:5000]}")
                for p in sub_iframe.get("discovered_pdfs") or []:
                    if p not in parser.pdf_links:
                        parser.pdf_links.append(p)
                for g in sub_iframe.get("discovered_gdrive") or []:
                    if g not in parser.gdrive_links:
                        parser.gdrive_links.append(g)

    if iframe_texts:
        clean_text = (clean_text + "\n\n" + "\n\n".join(iframe_texts)).strip()[:20000]

    result = {
        "ok": True,
        "kind": "webpage",
        "url": url,
        "final_url": final_url,
        "title": html.unescape(parser.title).strip()[:140],
        "text": clean_text,
        "discovered_pdfs": parser.pdf_links[:12],
        "discovered_gdrive": parser.gdrive_links[:12],
        "discovered_iframes": parser.iframe_links[:8],
        "discovered_download_pages": parser.download_page_links[:10],
    }

    # Automatically follow & extract MULTIPLE PDF/GDrive links on multi-link pages (not just index [0])
    attached_pdfs = []
    if follow_pdf and (parser.gdrive_links or parser.pdf_links):
        follow_candidates = []
        for link in [*parser.gdrive_links, *parser.pdf_links]:
            if link != url and link != final_url and link not in follow_candidates:
                follow_candidates.append(link)
        for follow_target in follow_candidates[:max(1, min(max_links, 5))]:
            sub = fetch_url_or_gdrive(
                follow_target,
                timeout=12,
                follow_pdf=False,
                max_links=1,
                depth=depth + 1,
            )
            if sub.get("ok") and sub.get("kind") == "pdf":
                attached_pdfs.append(sub)

    if attached_pdfs:
        result["attached_pdf"] = attached_pdfs[0]
        result["attached_pdfs"] = attached_pdfs

    return result


def run_probability_simulation(payload: dict) -> dict:
    """
    Dirichlet-Beta + Markov Anti-Repeat Cooldown + 10,000-trial Monte Carlo simulator
    for exam paper question/topic importance prediction.
    """
    seed = int(payload.get("seed") or 2026)
    rng = random.Random(seed)
    trials = min(int(payload.get("trials") or 10000), 20000)
    target_marks = payload.get("target_marks")
    candidates = payload.get("candidates") or []

    if not candidates:
        return {"ok": False, "error": "No candidate topics/questions provided"}

    scored_rows = []
    probs = []

    for idx, c in enumerate(candidates):
        q_text = str(c.get("q") or c.get("topic") or f"Item {idx + 1}")
        topic = str(c.get("topic") or "")
        kind = str(c.get("kind") or "short")
        marks = c.get("marks")
        srcs = max(1, int(c.get("srcs") or c.get("source_hits") or 1))
        total_sources = max(srcs, int(c.get("total_sources") or 10))
        appeared_last_year = bool(c.get("appeared_last_year", False))
        missed_2_years = bool(c.get("missed_2_years", False))
        is_conceptual = bool(c.get("is_conceptual", False))

        # Beta-Binomial posterior (alpha = prior + observed hits + guess-paper weight)
        alpha = 1.8 + (srcs * 1.35)
        beta_param = 1.6 + max(0, total_sources - srcs) * 0.75

        # Markov Anti-Repeat Cooldown & 2026 BSEK Conceptual Boost
        markov_mult = 0.78 if appeared_last_year else (1.22 if missed_2_years else 1.0)
        conceptual_mult = 1.12 if is_conceptual else 1.0

        # Monte Carlo sampling of latent appearance propensity q_i^(s) ~ Beta(alpha, beta)
        hits = 0
        p_samples_sum = 0.0
        for _ in range(trials):
            q_sample = rng.betavariate(alpha, beta_param)
            adj = min(0.98, max(0.08, q_sample * markov_mult * conceptual_mult))
            p_samples_sum += adj
            if rng.random() < adj:
                hits += 1

        mean_p = round(p_samples_sum / trials, 4)
        mc_hit_rate = round(hits / trials, 4)
        se = math.sqrt(mc_hit_rate * (1.0 - mc_hit_rate) / trials)
        ci95 = round(1.96 * se, 4)
        probs.append(mean_p)

        scored_rows.append(
            {
                "i": idx,
                "q": q_text[:180],
                "topic": topic[:60],
                "kind": kind,
                "srcs": srcs,
                "p": mean_p,
                "mc_hit_rate": mc_hit_rate,
                "ci95": ci95,
                "markov_factor": markov_mult,
                "selected": True,
                "marks": marks,
            }
        )

    # Shannon Entropy across candidate probability distribution
    p_sum = sum(probs) or 1.0
    norm_p = [p / p_sum for p in probs]
    entropy_bits = round(
        -sum(pi * math.log2(pi) for pi in norm_p if pi > 0),
        3,
    )
    max_entropy = round(math.log2(max(2, len(probs))), 3)

    scored_rows.sort(key=lambda r: r["p"], reverse=True)
    for new_i, row in enumerate(scored_rows):
        row["i"] = new_i

    mean_p_all = round(sum(r["p"] for r in scored_rows) / len(scored_rows), 4)

    return {
        "ok": True,
        "law": f"Dirichlet-Beta + Markov Cooldown ({trials:,}-trial Monte Carlo)",
        "seed": str(seed),
        "trials": trials,
        "entropy_bits": entropy_bits,
        "max_entropy_bits": max_entropy,
        "mean_p": mean_p_all,
        "total_gathered": len(scored_rows),
        "kept": len(scored_rows),
        "trimmed": 0,
        "target_marks": target_marks,
        "rows": scored_rows,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--action", required=True, choices=["fetch_url", "prob_math"])
    parser.add_argument("--url", default="")
    parser.add_argument("--follow-pdf", action="store_true", default=True)
    parser.add_argument("--max-links", type=int, default=5)
    args = parser.parse_args()

    if args.action == "fetch_url":
        if not args.url:
            print(json.dumps({"ok": False, "error": "Missing --url"}))
            sys.exit(1)
        out = fetch_url_or_gdrive(args.url, follow_pdf=args.follow_pdf, max_links=args.max_links)
        print(json.dumps(out, ensure_ascii=False))
    elif args.action == "prob_math":
        raw_stdin = sys.stdin.read() or "{}"
        payload = json.loads(raw_stdin)
        out = run_probability_simulation(payload)
        print(json.dumps(out, ensure_ascii=False))


if __name__ == "__main__":
    main()
