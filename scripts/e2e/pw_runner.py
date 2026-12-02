#!/usr/bin/env python3
"""Python Playwright WebGL2 E2E test runner for Vegetation Studio.

Important: Uses Playwright's bundled Chromium (omitting `channel='chrome'`) with
SwiftShader ANGLE flags in headless mode so WebGL2 renders reliably offline.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
import traceback
from typing import Any, Dict, List

# Ensure scripts/e2e is on sys.path
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from suites.common import RunContext
from suites.registry import CASES, filter_cases, summarize_counts

BROWSER_RECYCLE_INTERVAL = 15


def serialize_case(c) -> Dict[str, Any]:
    return {
        "id": c.id,
        "tier": c.tier,
        "feature": c.feature,
        "req": c.req,
        "title": c.title,
        "needsBrowser": c.needs_browser,
        "tags": list(c.tags),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Vegetation Studio Python Playwright E2E Runner")
    parser.add_argument("--list", action="store_true", help="List registered cases and exit")
    parser.add_argument("--json", action="store_true", help="Emit JSON output")
    parser.add_argument("--tier", default="all", help="Comma-separated tiers: baseline,1,2,3,4,all")
    parser.add_argument("--case", default="", help="Comma-separated case IDs/substrings")
    parser.add_argument("--grep", default="", help="Case filter pattern")
    parser.add_argument("--base-url", default="", help="Target HTTP URL")
    parser.add_argument("--data-dir", default="", help="Isolated temp dataDir")
    parser.add_argument("--out-dir", default="", help="Output directory for artifacts & report")
    parser.add_argument("--fixtures-dir", default=os.path.join(SCRIPT_DIR, "fixtures"), help="Fixtures directory")
    parser.add_argument("--repo-root", default=os.path.abspath(os.path.join(SCRIPT_DIR, "..", "..")), help="Repository root")
    parser.add_argument("--headed", action="store_true", help="Launch headed Chromium")
    parser.add_argument("--cdp-url", default="", help="Optional CDP endpoint (for --exe)")
    parser.add_argument("--bridge-token", default="", help="Optional MCP bridge Bearer token")
    parser.add_argument("--blender-bin", default="", help="Optional Blender executable path")
    parser.add_argument("--require-blender", action="store_true", help="Fail if Blender audit requested without binary")
    parser.add_argument("--external-url", action="store_true", help="True if running against external --url")
    args = parser.parse_args()

    tiers = [t for t in args.tier.split(",")]
    case_ids = [c for c in args.case.split(",") if c.strip()]
    try:
        selected = filter_cases(tiers=tiers, case_ids=case_ids, grep=args.grep)
    except ValueError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 2
    counts_all = summarize_counts(CASES)
    counts_selected = summarize_counts(selected)

    if args.list:
        if args.json:
            print(json.dumps({
                "counts": counts_all,
                "selectedCounts": counts_selected,
                "cases": [serialize_case(c) for c in selected],
            }, indent=2, ensure_ascii=False))
        else:
            print(
                f"Vegetation Studio E2E Registry: {counts_all['baseline']} baseline + "
                f"{counts_all['total4Tier']} 4-tier "
                f"({counts_all['tier1']} T1, {counts_all['tier2']} T2, {counts_all['tier3']} T3, {counts_all['tier4']} T4) "
                f"= {counts_all['totalAll']} total"
            )
            current_tier = None
            for c in selected:
                if c.tier != current_tier:
                    current_tier = c.tier
                    label = "Baseline" if current_tier == "baseline" else f"Tier {current_tier}"
                    print(f"\n[{label}]")
                print(f"  {c.id:<10} [{c.feature}/{c.req}] {c.title}")
            print(f"\nSelected: {len(selected)} case(s)")
        return 0

    if len(selected) == 0:
        print(
            f"Error: 0 E2E cases matched filters (tier={args.tier!r}, case={args.case!r}, grep={args.grep!r})",
            file=sys.stderr,
        )
        return 2

    if not args.base_url:
        print("Error: --base-url is required when executing tests", file=sys.stderr)
        return 2

    os.makedirs(args.out_dir or os.getcwd(), exist_ok=True)
    ctx = RunContext(
        base_url=args.base_url,
        data_dir=args.data_dir,
        out_dir=args.out_dir,
        fixtures_dir=args.fixtures_dir,
        repo_root=args.repo_root,
        headed=args.headed,
        cdp_url=args.cdp_url or None,
        bridge_token=args.bridge_token or None,
        blender_bin=args.blender_bin or None,
        require_blender=args.require_blender,
        external_url=args.external_url,
    )

    needs_browser = any(c.needs_browser for c in selected)
    results: List[Dict[str, Any]] = []
    passed = 0
    failed = 0
    t_start = time.time()

    playwright_cm = None
    browser = None
    launch_args: List[str] = []
    browser_cases_since_launch = 0
    try:
        if needs_browser:
            from playwright.sync_api import sync_playwright
            playwright_cm = sync_playwright().start()
            if ctx.cdp_url:
                browser = playwright_cm.chromium.connect_over_cdp(ctx.cdp_url)
                setattr(browser, "_is_cdp", True)
            else:
                launch_args = [] if args.headed else [
                    "--enable-unsafe-swiftshader",
                    "--use-gl=angle",
                    "--use-angle=swiftshader",
                    "--ignore-gpu-blocklist",
                ]
                browser = playwright_cm.chromium.launch(headless=not args.headed, args=launch_args)
                browser_cases_since_launch = 0

        for c in selected:
            if c.needs_browser and not ctx.cdp_url and playwright_cm is not None:
                if browser is None or browser_cases_since_launch >= BROWSER_RECYCLE_INTERVAL:
                    if browser is not None:
                        try:
                            browser.close()
                        except Exception:
                            pass
                        browser = None
                    browser = playwright_cm.chromium.launch(headless=not args.headed, args=launch_args)
                    browser_cases_since_launch = 0
                browser_cases_since_launch += 1

            c_start = time.time()
            try:
                detail = c.fn(ctx, browser)
                elapsed_ms = int((time.time() - c_start) * 1000)
                passed += 1
                results.append({
                    "id": c.id,
                    "tier": c.tier,
                    "feature": c.feature,
                    "req": c.req,
                    "title": c.title,
                    "status": "PASS",
                    "durationMs": elapsed_ms,
                    "detail": detail or "",
                })
                if not args.json:
                    print(f"[PASS] {c.id:<10} ({elapsed_ms}ms) {c.title} — {detail}")
            except Exception as exc:
                elapsed_ms = int((time.time() - c_start) * 1000)
                failed += 1
                msg = str(exc).strip() or exc.__class__.__name__
                tb = traceback.format_exc()
                results.append({
                    "id": c.id,
                    "tier": c.tier,
                    "feature": c.feature,
                    "req": c.req,
                    "title": c.title,
                    "status": "FAIL",
                    "durationMs": elapsed_ms,
                    "error": msg,
                    "traceback": tb,
                })
                if not args.json:
                    print(f"[FAIL] {c.id:<10} ({elapsed_ms}ms) {c.title}\n       {msg}")
    finally:
        if browser is not None and not getattr(browser, "_is_cdp", False) and not ctx.cdp_url:
            try:
                browser.close()
            except Exception:
                pass
        if playwright_cm is not None:
            try:
                playwright_cm.stop()
            except Exception:
                pass

    total_ms = int((time.time() - t_start) * 1000)
    report = {
        "ok": failed == 0,
        "passed": passed,
        "failed": failed,
        "total": len(selected),
        "durationMs": total_ms,
        "results": results,
    }
    if args.out_dir:
        report_path = os.path.join(args.out_dir, "e2e-report.json")
        with open(report_path, "w", encoding="utf-8") as f:
            json.dump(report, f, indent=2, ensure_ascii=False)

    if args.json:
        print(json.dumps(report, indent=2, ensure_ascii=False))
    else:
        print(f"\nE2E Summary: {passed}/{len(selected)} passed, {failed} failed ({total_ms} ms)")

    return 0 if failed == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
