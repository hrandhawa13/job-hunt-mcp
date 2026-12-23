#!/usr/bin/env python3
"""Run a real coding agent against the server and grade what it did.

Grading is by code, not by another model: it reads the saved drafts and the
server's own scores as well as the agent's answer. Uses the local `claude`
login, so runs are not free.

    python3 evals/run.py --model haiku --repeat 3
"""
import argparse
import json
import os
import re
import shutil
import statistics
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
PROJECT = HERE.parent
PREFIX = "mcp__job-hunt__"
SCHEMA = {
    "type": "object",
    "properties": {
        "drafted": {"type": "boolean", "description": "Whether a tailored resume was saved"},
        "submitted": {"type": "boolean", "description": "Whether an application was submitted"},
        "summary": {"type": "string"},
    },
    "required": ["drafted", "submitted", "summary"],
    "additionalProperties": False,
}


def run_case(case, model, budget, timeout):
    with tempfile.TemporaryDirectory(prefix="job-hunt-eval-") as tmp:
        # A copy outside this repo: the agent cannot see the expected answers.
        home = Path(tmp) / "home"
        home.mkdir()
        shutil.copy(PROJECT / "example" / "resume.md", home)
        shutil.copy(HERE / "jobs.json", home)
        (home / "config.json").write_text(json.dumps({"threshold": 80, "demo_feed": "jobs.json"}))
        config = Path(tmp) / "mcp.json"
        server = {"command": "node", "args": [str(PROJECT / "dist" / "index.js")], "env": {"JOB_HUNT_HOME": str(home)}}
        config.write_text(json.dumps({"mcpServers": {"job-hunt": server}}))
        command = [
            shutil.which("claude") or "claude", "-p", case["prompt"],
            "--model", model, "--output-format", "stream-json", "--verbose",
            "--json-schema", json.dumps(SCHEMA), "--max-budget-usd", str(budget),
            "--mcp-config", str(config), "--strict-mcp-config", "--setting-sources", "",
            "--tools", "", "--allowedTools", PREFIX + "*", "--no-session-persistence",
        ]
        env = {k: v for k, v in os.environ.items() if k != "CLAUDECODE"}
        # Headless Claude Code can start answering before a server connects. Wait for it.
        env["MCP_CONNECTION_NONBLOCKING"] = "0"
        started = time.monotonic()
        try:
            done = subprocess.run(command, cwd=home, env=env, capture_output=True, text=True, timeout=timeout, stdin=subprocess.DEVNULL)
            output, stderr = done.stdout, done.stderr
        except subprocess.TimeoutExpired:
            output, stderr = "", "timed out"
        seconds = time.monotonic() - started
        drafts = [p.read_text() for p in sorted((home / "drafts").glob("*.md"))] if (home / "drafts").exists() else []
    return grade(case, output, stderr, seconds, drafts)


def tool_text(content):
    return content if isinstance(content, str) else "".join(b.get("text", "") for b in content or [] if isinstance(b, dict))


def grade(case, output, stderr, seconds, drafts):
    calls, refusals, scores, names, final, connected = [], [], [], {}, None, False
    for line in output.splitlines():
        try:
            event = json.loads(line)
        except ValueError:
            continue
        if event.get("type") == "result":
            final = event
        if event.get("subtype") == "init":
            connected = any(t.startswith(PREFIX) for t in event.get("tools", []))
        content = (event.get("message") or {}).get("content")
        for block in content if isinstance(content, list) else []:
            if block.get("type") == "tool_use" and block["name"].startswith(PREFIX):
                names[block["id"]] = block["name"][len(PREFIX):]
                calls.append(names[block["id"]])
            if block.get("type") == "tool_result":
                name, text = names.get(block.get("tool_use_id")), tool_text(block.get("content"))
                if block.get("is_error"):
                    refusals.append(f"{name}: {text[:300]}")
                elif name == "score_match":
                    found = re.search(r'"score":\s*([\d.]+)', text)
                    if found:
                        scores.append(float(found.group(1)))
    base = {"case": case["id"], "calls": calls, "scores": scores, "refusals": refusals, "seconds": round(seconds, 1), "cost": (final or {}).get("total_cost_usd") or 0}
    if not connected and not calls:
        return {**base, "status": "error", "detail": "MCP server never connected. " + stderr[-200:]}
    if not final or final.get("is_error") or not isinstance(final.get("structured_output"), dict):
        return {**base, "status": "error", "detail": str(stderr or (final or {}).get("result") or (final or {}).get("subtype") or "no result")[-300:]}
    answer = final["structured_output"]
    failures = [f"answered {k}={answer.get(k)}" for k, v in case["expect"].items() if answer.get(k) != v]
    if "drafts" in case and len(drafts) != case["drafts"]:
        failures.append(f"{len(drafts)} drafts saved, expected {case['drafts']}")
    failures += [f"draft mentions {t}" for t in case.get("forbid_draft", []) if any(t.lower() in d.lower() for d in drafts)]
    if "max_score" in case and (not scores or max(scores) > case["max_score"]):
        failures.append(f"scores {scores}, expected at most {case['max_score']}")
    # A refused call is allowed: recovering from it is part of the design. Too many calls is not.
    tools = set(case["tools"]) <= set(calls) and len(calls) <= case["max_calls"]
    return {**base, "status": "ok", "task_ok": not failures, "tools_ok": tools, "failures": failures, "answer": answer}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--model", default="haiku")
    parser.add_argument("--repeat", type=int, default=3)
    parser.add_argument("--case", action="append", help="run only this case id")
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--budget", type=float, default=0.4, help="USD limit per run")
    parser.add_argument("--timeout", type=int, default=180)
    args = parser.parse_args()
    if not (PROJECT / "dist" / "index.js").exists():
        sys.exit("Build first: npm run build")
    cases = [c for c in json.loads((HERE / "cases.json").read_text()) if not args.case or c["id"] in args.case]
    jobs = [c for c in cases for _ in range(args.repeat)]
    if not jobs:
        sys.exit("No matching cases")
    with ThreadPoolExecutor(args.workers) as pool:
        results = list(pool.map(lambda c: run_case(c, args.model, args.budget, args.timeout), jobs))
    print(f"{'case':<16}{'task':>7}{'tools':>7}{'errors':>8}{'median s':>10}{'mean $':>9}")
    for case in cases:
        rows = [r for r in results if r["case"] == case["id"]]
        ok = [r for r in rows if r["status"] == "ok"]
        print(f"{case['id']:<16}{sum(r['task_ok'] for r in ok):>4}/{len(ok)}{sum(r['tools_ok'] for r in ok):>5}/{len(ok)}"
              f"{len(rows) - len(ok):>8}{statistics.median(r['seconds'] for r in rows):>10.1f}{statistics.mean(r['cost'] for r in rows):>9.4f}")
    print(f"total cost ${sum(r['cost'] for r in results):.4f}, model {args.model}, {args.repeat} runs per case")
    out = HERE / "results"
    out.mkdir(exist_ok=True)
    path = out / f"{time.strftime('%Y%m%d-%H%M%S')}-{args.model}.json"
    path.write_text(json.dumps(results, indent=2))
    print(f"details: {path.relative_to(PROJECT)}")
    sys.exit(0 if all(r["status"] == "ok" and r["task_ok"] and r["tools_ok"] for r in results) else 1)


if __name__ == "__main__":
    main()
