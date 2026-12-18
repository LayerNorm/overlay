"""Export numeric Harbor evidence, then join with the independent provider ledger."""
import argparse
import json
from pathlib import Path

from budget_proxy import read_ledger
from suite import job_name, jobs


def evidence(outputs):
    rows = {}
    for directory in outputs:
        schedule = json.loads((directory / "schedule.json").read_text())
        exits = json.loads((directory / "jobs.json").read_text())
        for job in schedule["jobs"]:
            if job in rows:
                raise ValueError(f"Duplicate trial for {job}")
            trial, = (directory / job).glob("*/result.json")
            data = json.loads(trial.read_text())
            rewards = (data.get("verifier_result") or {}).get("rewards") or {}
            trace = trial.parent / "agent/overlay-trace.jsonl"
            events = [json.loads(line) for line in trace.read_text().splitlines()] if trace.exists() else []
            dispatch = [event for event in events if event["type"] == "dispatch"]
            rows[job] = {
                "bundle": schedule["bundleSha256"], "model": schedule["model"], "effort": schedule["effort"],
                "started": data.get("started_at"), "finished": data.get("finished_at"),
                "exit": exits[job], "error": (data.get("exception_info") or {}).get("exception_type"),
                "reward": rewards.get("reward"), "valid": data.get("reward_valid"),
                "dispatches": len(dispatch), "explicit": sum(bool(e.get("explicit")) for e in dispatch),
                "steps": sum(e["type"] == "model" for e in events),
            }
    return rows


def usage(records):
    total = dict(requests=0, costMicros=0, input=0, output=0, cached=0, written=0, uncertain=0)
    for r in records:
        u = r.get("usage") or {}
        details = u.get("input_tokens_details") or u.get("prompt_tokens_details") or {}
        total["requests"] += 1
        total["costMicros"] += r["costMicros"]
        total["uncertain"] += int(bool(r.get("uncertain")))
        total["input"] += u.get("input_tokens", u.get("prompt_tokens", 0))
        total["output"] += u.get("output_tokens", u.get("completion_tokens", 0))
        total["cached"] += details.get("cached_tokens", 0)
        total["written"] += details.get("cache_write_tokens", 0)
    return total


def report(rows, ledger):
    expected = {job_name(job) for _, job in jobs(Path("."), "localhost")}
    if set(rows) != expected:
        raise ValueError(f"Task mismatch {set(rows) ^ expected}")
    if len({(r["bundle"], r["model"], r["effort"]) for r in rows.values()}) != 1:
        raise ValueError("Mixed arms")
    if any(r.get("job") and r["job"] not in rows for r in ledger):
        raise ValueError("Unknown job in ledger")
    for job, row in rows.items():
        for lane in ("overlay", "judge"):
            row[lane] = usage(r for r in ledger if r.get("job") == job and r["lane"] == lane)
        row["graded"] = (not row["error"] and row["valid"] is True and row["exit"] == 0
                         and row["reward"] in (0, 1) and row["overlay"]["requests"] > 0)
    totals = {lane: usage(r for r in ledger if r.get("job") and r["lane"] == lane)
              for lane in ("overlay", "judge")}
    successes = sum(bool(r["graded"] and r["reward"] == 1) for r in rows.values())
    return dict(trials=rows, totals=totals, graded=sum(r["graded"] for r in rows.values()),
                successes=successes, costPerSuccessMicros=totals["overlay"]["costMicros"]/successes if successes else None,
                other=usage(r for r in ledger if not r.get("job")))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="action", required=True)
    export = sub.add_parser("export")
    export.add_argument("outputs", nargs="+", type=Path)
    summarize = sub.add_parser("summarize")
    summarize.add_argument("evidence", type=Path)
    summarize.add_argument("ledger", type=Path)
    args = parser.parse_args()
    if args.action == "export":
        print(json.dumps(evidence(args.outputs)))
    else:
        result = report(json.loads(args.evidence.read_text()), read_ledger(args.ledger))
        print(json.dumps(result, indent=2))
        if result["graded"] != len(result["trials"]) or any(t["uncertain"] for t in result["totals"].values()):
            raise SystemExit("Incomplete grades or unsettled spend")
