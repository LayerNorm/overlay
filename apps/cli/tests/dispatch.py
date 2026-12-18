"""Compare the actual outbound Harbor request across builds without provider access."""
import json
import os
import subprocess
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path


class Recorder(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        assert self.path == "/v1/responses"
        self.server.requests.append(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
        # Stop after dispatch. A failed provider request must never yield a successful exit.
        self.send_response(400)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(b'{"error":{"message":"test stop","type":"invalid_request_error"}}')


dist = Path(__file__).resolve().parents[1] / "dist"
commands = [["bun", dist / "harbor.js"], [dist / "overlay"], ["node", dist / "overlay.js"]]
if len(sys.argv) > 1:
    commands.append(["bun", Path(sys.argv[1]).resolve()])

with tempfile.TemporaryDirectory() as tmp, HTTPServer(("127.0.0.1", 0), Recorder) as server:
    server.requests = []
    threading.Thread(target=server.serve_forever, daemon=True).start()
    env = dict(OPENAI_API_KEY="fixture", OPENAI_BASE_URL=f"http://127.0.0.1:{server.server_port}/v1",
               HOME=tmp, PATH=os.environ["PATH"])
    trial = dict(instruction="Check dispatch", timeoutSeconds=120, startedAtMs=time.time_ns() // 10**6,
                 modelId="gpt-6.2-sol", effort="medium")
    for command in commands:
        count = len(server.requests)
        result = subprocess.run([*command, "harbor"], input=json.dumps(trial) + "\n", text=True,
                                capture_output=True, env=env, cwd=tmp, timeout=30)
        assert result.returncode != 0 and len(server.requests) == count + 1
        request = server.requests[-1]
        assert request == server.requests[0], "Builds disagree on initial provider request"
        assert request["model"] == trial["modelId"] and request["reasoning"]["effort"] == "medium"
        assert request["store"] is False and request["prompt_cache_options"]
        assert "computer_exec" in {tool["name"] for tool in request["tools"]}
    server.shutdown()
    print(f"Identical dispatch and expected failure on provider rejection for {len(commands)} builds.")

# The synthetic product path must not import workspace grants or execute tools on the host.
with tempfile.TemporaryDirectory() as tmp, HTTPServer(("127.0.0.1", 0), Recorder) as server:
    server.requests = []
    threading.Thread(target=server.serve_forever, daemon=True).start()
    env = dict(OPENAI_API_KEY="fixture", OPENAI_BASE_URL=f"http://127.0.0.1:{server.server_port}/v1",
               HOME=tmp, PATH=os.environ["PATH"])
    hashes = set()
    for route in ("chat", "agent", "scheduled", "local"):
        row = dict(route=route, request="Check dispatch", tools={})
        result = subprocess.run([dist / "overlay", "fixture"], input=json.dumps(row) + "\n",
                                text=True, capture_output=True, env=env, cwd=tmp, timeout=30)
        events = [json.loads(line) for line in result.stdout.splitlines()]
        assert result.returncode != 0 and events[0]["type"] == "prompt"
        assert all(e["type"] != "invoke" for e in events)
        hashes.add(events[0]["hash"])
    assert len(server.requests) == 4 and len(hashes) == 4
    server.shutdown()
    print("Four distinct product prompt paths reached the test provider.")
