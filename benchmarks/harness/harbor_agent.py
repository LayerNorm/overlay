"""Run Overlay's harness on the host and execute tools in Harbor's task sandbox."""

import asyncio
import base64
import json
import os
import shlex
import tempfile
import time
import tomllib
import uuid
from pathlib import Path

from harbor.agents.base import BaseAgent
from harbor.environments.base import BaseEnvironment
from harbor.models.agent.context import AgentContext


class OverlayHarnessAgent(BaseAgent):
    def __init__(self, *args, model_name=None, effort="medium", timeout_multiplier=1, **kwargs):
        super().__init__(*args, model_name=model_name, **kwargs)
        self.model_name = (model_name or "").removeprefix("openai/")
        self.effort = effort
        self.timeout_multiplier = float(timeout_multiplier)

    @staticmethod
    def name():
        return "overlay-harness"

    def version(self):
        return os.environ.get("OVERLAY_BENCHMARK_REVISION")

    async def setup(self, environment: BaseEnvironment):
        if not os.environ.get("OVERLAY_BENCHMARK_TOKEN"):
            raise RuntimeError("Overlay needs a token from the benchmark budget proxy.")

    async def run(self, instruction: str, environment: BaseEnvironment, context: AgentContext):
        started_at_ms = time.time_ns() // 1_000_000
        root = Path(__file__).resolve().parents[2]
        trace = self.logs_dir / "overlay-trace.jsonl"
        task_config = environment.environment_dir.parent / "task.toml"
        task_timeout = float(tomllib.loads(task_config.read_text()).get("agent", {}).get("timeout_sec") or 28_800)
        timeout = task_timeout * self.timeout_multiplier
        # A fresh environment avoids forwarding the app's gateway or database configuration.
        env = {name: os.environ[name] for name in ("PATH", "HOME")}
        env["OVERLAY_RUN_DIRECTORY"] = str(self.logs_dir.resolve() / "continuations")
        env["OPENAI_API_KEY"] = os.environ["OVERLAY_BENCHMARK_TOKEN"]
        env["OPENAI_BASE_URL"] = os.environ["OVERLAY_BENCHMARK_PROXY"]
        with (self.logs_dir / "overlay-stderr.log").open("wb") as stderr:
            process = await asyncio.create_subprocess_exec(
                "bun", os.environ["OVERLAY_CLI_BUNDLE"], "harbor",
                cwd=root, env=env, stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
                stderr=stderr, limit=2**23,
            )
            try:
                process.stdin.write(line({
                    "instruction": instruction, "modelId": self.model_name,
                    "timeoutSeconds": timeout, "effort": self.effort,
                    "startedAtMs": started_at_ms,
                }))
                await process.stdin.drain()
                completed = False
                async with asyncio.TaskGroup() as calls:
                    while raw := await process.stdout.readline():
                        event = json.loads(raw)
                        if event["type"] == "sandbox":
                            calls.create_task(reply(process.stdin, environment, event, trace))
                            continue
                        with trace.open("a", encoding="utf-8") as handle:
                            handle.write(raw.decode())
                        if event["type"] == "model":
                            context.n_input_tokens = (context.n_input_tokens or 0) + event["inputTokens"]
                            context.n_cache_tokens = (context.n_cache_tokens or 0) + event["cacheReadTokens"]
                            context.n_output_tokens = (context.n_output_tokens or 0) + event["outputTokens"]
                        if event["type"] == "result":
                            completed = True
                            await write_answer_if_missing(self, environment, event["answer"])
                            process.stdin.close()
                            # Let the original verifier score a solver asking for input.
                            needs_input = event["status"] == "waiting_for_input" and event.get("blockerKind") == "input"
                            if event["status"] != "completed" and not needs_input:
                                raise RuntimeError(f"Overlay ended with status {event['status']}.")
                            break
                if not completed or await process.wait() != 0:
                    raise RuntimeError("Overlay runner exited unsuccessfully.")
            finally:
                if process.returncode is None:
                    process.terminate()
                    await process.wait()


def line(value: dict) -> bytes:
    return (json.dumps(value) + "\n").encode()


async def reply(stdin, environment, event, trace):
    timeout = event["args"].get("timeoutMs", 60_000) / 1_000
    deadline = timeout + 10 if event["action"] == "exec" else 40
    with trace.open("a", encoding="utf-8") as handle:
        handle.write(line({"type": "tool_start", "id": event["id"], "action": event["action"]}).decode())
    try:
        async with asyncio.timeout(deadline):
            response = {"output": await sandbox_call(environment, event["action"], event["args"])}
    except Exception as error:
        response = {"error": f"Sandbox tool failed: {type(error).__name__}"}
    with trace.open("a", encoding="utf-8") as handle:
        handle.write(line({"type": "tool_end", "id": event["id"], "error": response.get("error")}).decode())
    stdin.write(line({"id": event["id"], **response}))
    await stdin.drain()


def bounded_command_stream(text, limit):
    # Leave enough on each end for the shared bridge truncation in the runner.
    return text if len(text) <= 2 * limit else text[:limit] + text[-limit:]


async def save_command_output(environment, stdout, stderr):
    path = f"/tmp/overlay-command-output-{uuid.uuid4().hex}.log"
    content = f"STDOUT\n{stdout}\n\nSTDERR\n{stderr}".encode()
    if len(content) > 10_000_000:
        return None
    with tempfile.TemporaryDirectory() as directory:
        local = Path(directory) / "command.log"
        local.write_bytes(content)
        try:
            await environment.upload_file(local, path)
        except Exception:
            # Saving the log is best effort; keep the command result.
            return None
    return path


async def sandbox_call(environment, action, args):
    if action == "exec":
        result = await environment.exec(args["command"], cwd=args.get("cwd"), timeout_sec=args.get("timeoutMs", 60_000) / 1_000)
        limit = args.get("maxOutputChars", 40_000)
        stdout, stderr = result.stdout or "", result.stderr or ""
        if args.get("keepOutputTail"):
            output = {"success": result.return_code == 0, "exitCode": result.return_code,
                      "stdout": bounded_command_stream(stdout, limit), "stderr": bounded_command_stream(stderr, limit)}
            if len(stdout) + len(stderr) > limit or len((stdout + stderr).encode("utf-16-le")) > 2 * limit:
                path = await save_command_output(environment, stdout, stderr)
                if path:
                    output["outputPath"] = path
            return output
        return {
            "success": result.return_code == 0, "exitCode": result.return_code,
            "stdout": stdout[:limit], "stderr": stderr[:max(0, limit - len(stdout))],
            "truncated": len(stdout) + len(stderr) > limit,
        }

    path = args["path"]
    if not path.startswith("/") or "\0" in path:
        raise ValueError("Use an absolute file path.")
    remote = shlex.quote(path)
    staging = f"/tmp/overlay-harbor-{uuid.uuid4().hex}"
    with tempfile.TemporaryDirectory() as directory:
        local = Path(directory) / "file"
        if action == "read":
            limit = int(args["maxBytes"])
            result = await environment.exec(
                f"test -f {remote} && wc -c < {remote} && head -c {limit} -- {remote} > {staging}"
            )
            if result.return_code != 0:
                return None
            try:
                await environment.download_file(staging, local)
                return {"bytes": base64.b64encode(local.read_bytes()).decode(), "totalBytes": int(result.stdout)}
            finally:
                await environment.exec(f"rm -- {staging}")
        if action != "write":
            raise ValueError("Unknown sandbox operation.")
        local.write_bytes(base64.b64decode(args["bytes"], validate=True))
        await environment.upload_file(local, staging)
        try:
            check = ""
            if revision := args.get("expectedRevision"):
                check = f'test "$(sha256sum < {remote} | cut -d " " -f 1)" = {shlex.quote(revision)} || exit 42; '
            result = await environment.exec(
                f"{check}cat -- {staging} > {remote}"
            )
            if result.return_code == 42:
                return False
            if result.return_code != 0:
                raise RuntimeError("Sandbox write failed.")
            return True
        finally:
            await environment.exec(f"rm -- {staging}")


async def write_answer_if_missing(agent, environment, answer):
    if not answer:
        return
    destination = (agent.environment_logs_dir / "answer.txt").as_posix()
    exists = await environment.exec(f"test -s {shlex.quote(destination)}")
    if exists.return_code == 0:
        return
    with tempfile.TemporaryDirectory() as directory:
        source = Path(directory) / "answer.txt"
        source.write_text(answer, encoding="utf-8")
        await environment.upload_file(source, destination)
