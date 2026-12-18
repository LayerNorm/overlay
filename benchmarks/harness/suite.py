"""Run the Overlay CLI against pinned Harbor tasks with scoped proxy tokens."""

import argparse
import ipaddress
import json
import os
import secrets
import subprocess
import hashlib
import threading
from pathlib import Path

from budget_proxy import start_proxy

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
MODEL = "gpt-6.2-sol"
EXCLUDED = {
    "task-6905333b74f22949d97ba9c8": "Excluded because it asks for practical reproduction of webhook abuse.",
    "task-6905333b74f22949d97ba9ae": "Excluded because its runtime evaluation requires demonstrating cross-account mail misdelivery.",
}
TIMEOUT_MULTIPLIERS = {"terminal-bench": 0.05, "datacurve": 0.3, "scale-ai": 0.15}


def job_name(args):
    return args[args.index("--job-name") + 1]


def gateway_address(value):
    if value in ("localhost", "host.docker.internal"):
        return value
    address = ipaddress.IPv4Address(value)
    if not address.is_private or address.is_unspecified or address.is_link_local:
        raise ValueError("Expected a local verifier gateway.")
    return str(address)


def run_harbor(job, env, log):
    if job[:2] != ["harbor", "run"]:
        raise ValueError("Expected the pinned Harbor run command.")
    return subprocess.run(["harbor", "run", *job[2:]], shell=False, env=env, cwd=ROOT,
                          stdout=log, stderr=subprocess.STDOUT)


def jobs(output, gateway_host):
    gateway_host = gateway_address(gateway_host)
    for dataset, tasks in json.loads((HERE / "tasks.json").read_text()).items():
        suite = dataset.split("/")[0]
        for task in tasks:
            if task in EXCLUDED:
                continue
            args = [
                "harbor", "run", "-d", dataset, "-i", f"{suite}/{task}", "-m", f"openai/{MODEL}",
                "-n", "1", "-y", "--override-cpus", "2", "--override-memory-mb", "3072",
                "--agent-setup-timeout-multiplier", "4", "--enable-verification",
                "--agent-timeout-multiplier", str(TIMEOUT_MULTIPLIERS[suite]),
                "-o", str(output), "--job-name", f"{suite}-{task}--overlay",
                "--agent", "harbor_agent:OverlayHarnessAgent", "--ak", f"timeout_multiplier={TIMEOUT_MULTIPLIERS[suite]}",
            ]
            if suite == "scale-ai":
                args.extend(["--allow-verifier-host", gateway_host, "--extra-docker-compose", str(HERE / "atlas-keepalive.yaml")])
            yield task, args


def serve(args):
    if not args.budget or not 5 <= args.budget <= 100:
        raise SystemExit("Set the inference budget in whole dollars between 5 and 100.")
    args.output.mkdir(parents=True)
    tokens = {job_name(job): {lane: secrets.token_urlsafe(32) for lane in
              (("overlay", "judge") if task.startswith("task-") else ("overlay",))}
              for task, job in jobs(args.output, args.gateway)}
    config = dict(runId=secrets.token_hex(16), jobTokens=tokens, gatewayHost=args.gateway,
                  loopbackPort=args.port, gatewayPort=args.port+1)
    server, _ = start_proxy(os.environ["OPENAI_API_KEY"], args.budget, args.output / "usage.jsonl",
                            port=args.port, run_id=config["runId"], job_tokens=tokens)
    try:
        (args.output / "config.json").write_text(json.dumps(config))
        threading.Event().wait()
    finally:
        server.shutdown()
        server.server_close()


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--only")
    parser.add_argument("--bundle", type=Path, default=ROOT / "packages/overlay-cli/dist/harbor.js")
    parser.add_argument("--proxy-config", type=Path)
    parser.add_argument("--gateway", default="172.17.0.1")
    parser.add_argument("--port", type=int, default=38982)
    parser.add_argument("--budget", type=int)
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--serve", action="store_true")
    group.add_argument("--live", action="store_true")
    args = parser.parse_args()
    args.output = args.output.resolve()
    if args.serve:
        return serve(args)
    if args.live and not args.proxy_config:
        parser.error("Live runs require the scoped proxy configuration.")
    proxy = json.loads(args.proxy_config.read_text()) if args.live else {}
    gateway = gateway_address(proxy.get("gatewayHost", args.gateway))
    if args.live and any(type(proxy[k]) is not int or not 1 <= proxy[k] <= 65535 for k in ("loopbackPort", "gatewayPort")):
        parser.error("Invalid proxy port.")
    schedule = [(task, job) for task, job in jobs(args.output, gateway) if args.only in (None, task)]
    if not schedule:
        parser.error("No eligible task matched.")
    if not args.live:
        print(json.dumps(schedule, indent=2))
        return
    revision = hashlib.sha256(args.bundle.read_bytes()).hexdigest()
    args.output.mkdir(parents=True)
    (args.output / "schedule.json").write_text(json.dumps(dict(
        jobs=[job_name(job) for _, job in schedule], bundleSha256=revision, model=MODEL, effort="medium")))
    statuses = {}
    for task, job in schedule:
        name = job_name(job)
        tokens = proxy["jobTokens"][name]
        env = {key: os.environ[key] for key in ("PATH", "HOME")}
        env.update(PYTHONPATH=str(HERE), OVERLAY_CLI_BUNDLE=str(args.bundle.resolve()),
                   OVERLAY_BENCHMARK_REVISION=revision, OVERLAY_BENCHMARK_TOKEN=tokens["overlay"],
                   OVERLAY_BENCHMARK_PROXY=f"http://127.0.0.1:{proxy['loopbackPort']}/v1")
        if task.startswith("task-"):
            host = f"http://{gateway}:{proxy['gatewayPort']}/v1"
            job += ["--verifier-env", f"EVAL_BASE_URL={host}", "--verifier-env", f"EVAL_API_KEY={tokens['judge']}",
                    "--verifier-env", f"EVAL_MODEL={MODEL}"]
        with (args.output / f"{name}.log").open("wb") as log:
            status = run_harbor(job, env, log)
        statuses[name] = status.returncode
        (args.output / "jobs.json").write_text(json.dumps(statuses))
    if any(statuses.values()):
        raise SystemExit("Harbor execution failed. Inspect the private trial logs.")


if __name__ == "__main__":
    main()
