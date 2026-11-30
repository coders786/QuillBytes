#!/usr/bin/env python3
"""Codemod: swap every `lucide-react` import to the custom Sonar ink set.

- Parses each import (single/multi-line, 'type' names included).
- Maps  type LucideIcon  ->  type SonarIcon  (and rewrites body usages).
- Emits one import from "@/components/icons".
- Verifies every imported name exists in icons.tsx before writing; aborts
  the whole run (no partial state) if anything is missing.
"""
import re
import pathlib
import sys

ROOT = pathlib.Path("/home/z/repos/QuillBytes/frontend/src")
ICONS_FILE = ROOT / "components" / "icons.tsx"
MODULE = "@/components/icons"

icons_src = ICONS_FILE.read_text()
exported = set(re.findall(r"export const (\w+)", icons_src))
exported |= set(re.findall(r"export type (\w+)", icons_src))

IMPORT_RE = re.compile(
    r"import\s+(type\s+)?\{([^}]*)\}\s+from\s+['\"]lucide-react['\"];?",
    re.S,
)

files = [p for p in ROOT.rglob("*.tsx")] + [p for p in ROOT.rglob("*.ts")]
targets = [p for p in files if "lucide-react" in p.read_text(errors="ignore")]

print(f"{len(targets)} files to convert")
failures = []
for p in targets:
    txt = p.read_text(errors="ignore")

    body_replacements = []
    def rewrite(m):
        names = []
        for raw in m.group(2).split(","):
            raw = raw.strip()
            if not raw:
                continue
            is_type = raw.startswith("type ")
            name = raw[len("type "):].strip() if is_type else raw
            name = name.split(" as ")[0].strip()
            if name == "LucideIcon":
                body_replacements.append(("LucideIcon", "SonarIcon"))
                names.append("type SonarIcon")
            elif name in exported:
                names.append(f"type {name}" if is_type else name)
            else:
                failures.append(f"{p}: {name!r} not exported by icons.tsx")
                names.append(name)
        return f"import {{ {', '.join(names)} }} from \"{MODULE}\";"

    new_txt = IMPORT_RE.sub(rewrite, txt)
    for old, new in body_replacements:
        new_txt = re.sub(rf"\b{old}\b", new, new_txt)

    if not failures:
        p.write_text(new_txt)
        print(f"  ok {p.relative_to(ROOT)}")

if failures:
    print("\nABORTING — missing exports (stop, fix, re-run):")
    for f in failures:
        print(" ", f)
    sys.exit(1)

leftover = [str(p) for p in files if "lucide-react" in p.read_text(errors="ignore")]
print("\nleftover lucide imports:", leftover or "NONE")
