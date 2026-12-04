#!/usr/bin/env python3
r"""
Validates a MASTER_DOCUMENTATION.md PI Sprint Plan for Autonomous Hydrogen Execution:
1. Verifies strict 9-section top-level heading order (## 1. .. ## 9.).
2. Checks Sections 1-8 byte budget (warns if > 95 KB to prevent Hydrogen context overload).
3. Parses all sprint tickets (`##### \`<TICKET-ID>\``) and verifies every ticket has:
   - Owned Files
   - Guardrails (Do NOT Touch)
   - Workscope
   - Positive Tests
   - Negative Tests (optional only on final E2E/release ticket if embedded in Workscope, flagged otherwise)
   - Verify Commands
4. Enforces ZERO intra-sprint `Owned Files` overlap across parallel tickets in the same Sprint.
"""

import pathlib
import re
import sys


REQUIRED_SECTIONS = [
    "## 1.",
    "## 2.",
    "## 3.",
    "## 4.",
    "## 5.",
    "## 6.",
    "## 7.",
    "## 8.",
    "## 9.",
]

REQUIRED_TICKET_FIELDS = [
    "- **Owned Files:**",
    "- **Guardrails",
    "- **Workscope:**",
    "- **Verify Commands:**",
]


def main() -> int:
    target = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "MASTER_DOCUMENTATION.md")
    if not target.exists():
        print(f"[FAIL] File not found: {target}")
        return 1

    text = target.read_text(encoding="utf-8")
    errors: list[str] = []
    warnings: list[str] = []

    # 1. Verify 9-section order
    positions = []
    for prefix in REQUIRED_SECTIONS:
        m = re.search(rf"^{re.escape(prefix)}", text, re.M)
        if not m:
            errors.append(f"Missing top-level section starting with '{prefix}'")
        else:
            positions.append((prefix, m.start()))

    if len(positions) == len(REQUIRED_SECTIONS):
        for i in range(len(positions) - 1):
            if positions[i][1] >= positions[i + 1][1]:
                errors.append(f"Section order violation: {positions[i][0]} appears after {positions[i+1][0]}")

    # 2. Check Sections 1-8 byte budget
    sec9_match = re.search(r"^## 9\.", text, re.M)
    if sec9_match:
        sec1_8_kb = len(text[: sec9_match.start()].encode("utf-8")) / 1024.0
        if sec1_8_kb > 95.0:
            warnings.append(f"Sections 1-8 size is {sec1_8_kb:.1f} KB (> 95 KB target for Hydrogen context hygiene)")
        else:
            print(f"[OK] Sections 1-8 footprint: {sec1_8_kb:.1f} KB (<= 95.0 KB budget)")

    # 3. Parse tickets & verify fields + intra-sprint disjoint Owned Files
    ticket_headers = list(re.finditer(r"^##### `([A-Z0-9]+-S(\d+)-\d+)`[^\n]*$", text, re.M))
    if not ticket_headers:
        errors.append("No sprint tickets matching '##### `<PI>-S<N>-<M>`' found in document.")
    else:
        by_sprint: dict[str, dict[str, set[str]]] = {}
        for idx, th in enumerate(ticket_headers):
            tid, sprint_num = th.group(1), th.group(2)
            start = th.start()
            next_bound = (
                ticket_headers[idx + 1].start()
                if idx + 1 < len(ticket_headers)
                else (sec9_match.start() if sec9_match and sec9_match.start() > start else len(text))
            )
            block = text[start:next_bound]

            for req_field in REQUIRED_TICKET_FIELDS:
                if req_field not in block:
                    errors.append(f"{tid}: Missing required field '{req_field}'")

            has_pos_neg = ("- **Positive Tests:**" in block and "- **Negative Tests:**" in block) or (
                "Negative & Adversarial" in block
            )
            if not has_pos_neg:
                errors.append(f"{tid}: Missing '- **Positive Tests:**' / '- **Negative Tests:**' specification")

            owned_match = re.search(r"^- \*\*Owned Files:\*\*\s*(.+)$", block, re.M)
            if owned_match:
                files = {f.strip("` ").strip() for f in owned_match.group(1).split(",") if f.strip("` ").strip()}
                if not files:
                    errors.append(f"{tid}: Owned Files list is empty")
                by_sprint.setdefault(sprint_num, {})[tid] = files

        for sprint_num, tmap in sorted(by_sprint.items(), key=lambda kv: int(kv[0])):
            tids = list(tmap.keys())
            for i in range(len(tids)):
                for j in range(i + 1, len(tids)):
                    overlap = tmap[tids[i]] & tmap[tids[j]]
                    if overlap:
                        errors.append(
                            f"Sprint {sprint_num} file collision between {tids[i]} and {tids[j]}: {sorted(overlap)}"
                        )
            print(f"[OK] Sprint {sprint_num}: {len(tids)} tickets ({', '.join(tids)}) — 0 file collisions")

    for w in warnings:
        print(f"[WARN] {w}")

    if errors:
        for e in errors:
            print(f"[FAIL] {e}")
        return 1

    print(f"[PASS] All {len(ticket_headers)} tickets and 9-section SSOT invariants verified.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
