"""Run the actual native private host and SQLite store against a disposable local relay."""
import json
import os
import pty
import select
import subprocess
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

binary = Path(__file__).resolve().parents[1] / "dist/overlay"
model = "openai/gpt-6.2-sol"
received = []
calls = []


class Server(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def respond(self, body, status=200, stream=False):
        self.send_response(status)
        self.send_header("Content-Type", "application/x-ndjson" if stream else "application/json")
        self.end_headers()
        self.wfile.write((body if stream else json.dumps(body)).encode())

    def do_GET(self):
        if self.path == "/api/mcp":
            assert self.headers["Authorization"] == "Bearer ovmcu_t_fixture"
            return self.respond({}, 405)
        assert self.headers["Authorization"] == "Bearer test-only"
        if self.path == "/api/auth/session":
            return self.respond(dict(authenticated=True, user=dict(id="user")))
        assert self.path == "/api/v1/agents/agent"
        return self.respond(dict(agent=dict(id="agent", workspaceId="workspace", name="Test agent",
                                            allowedToolIds=self.server.grants, instructions="Fixture instructions", modelId=model)))

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        if self.path == "/api/mcp":
            assert self.headers["Authorization"] == "Bearer ovmcu_t_fixture"
            method = body["method"]
            if method == "initialize":
                value = dict(protocolVersion=body["params"]["protocolVersion"], capabilities={"tools": {}},
                             serverInfo={"name": "fixture", "version": "1"})
            elif method == "tools/list":
                value = dict(tools=[dict(name="fixture_read", description="Read fixture",
                                         inputSchema={"type": "object", "properties": {}}),
                                    dict(name="archive_item", description="Archive a test item",
                                         inputSchema={"type": "object", "properties": {}})])
            elif method == "tools/call":
                assert body["params"]["name"] == "archive_item"
                assert self.headers["x-overlay-asks-first"] == "1"
                calls.append(body["params"])
                value = dict(content=[dict(type="text", text="fixture archived")])
            else:
                return self.respond({}, 202)
            return self.respond(dict(jsonrpc="2.0", id=body["id"], result=value))
        if self.path == "/api/private-threads/model":
            assert self.headers["Authorization"] == "Bearer ovmcu_m_fixture"
            assert body["modelId"] == model
            received.append(body["options"])
            usage = dict(inputTokens=dict(total=35, noCache=35, cacheRead=0, cacheWrite=0),
                         outputTokens=dict(total=1, text=1, reasoning=0))
            parts = [dict(type="stream-start", warnings=[]), dict(type="text-start", id="t"),
                     dict(type="text-delta", id="t", delta="saved reply"), dict(type="text-end", id="t"),
                     dict(type="finish", finishReason=dict(unified="stop", raw="stop"), usage=usage)]
            if self.server.request:
                self.server.request = False
                parts = [parts[0], dict(type="tool-call", toolCallId="test-call", toolName="archive_item", input="{}"),
                         dict(type="finish", finishReason=dict(unified="tool-calls", raw="tool_calls"), usage=usage)]
            return self.respond("".join(json.dumps(part)+"\n" for part in parts), stream=True)
        assert self.headers["Authorization"] == "Bearer test-only"
        assert body["agentId"] == "agent" and body["workspaceId"] == "workspace"
        if self.server.denied:
            return self.respond(dict(error="denied"), 403)
        if self.path == "/api/v1/private-threads/model-access":
            return self.respond(dict(token="ovmcu_m_fixture", model=dict(id=model, contextWindow=200000)))
        assert self.path == "/api/v1/mcp/private-thread"
        return self.respond(dict(token="ovmcu_t_fixture"))


with tempfile.TemporaryDirectory() as temp, ThreadingHTTPServer(("127.0.0.1", 0), Server) as server:
    server.grants = ["capability:local_computer"]
    server.request = server.denied = False
    threading.Thread(target=server.serve_forever, daemon=True).start()
    env = dict(HOME=temp, PATH=os.environ["PATH"], OVERLAY_URL="http://127.0.0.1:"+str(server.server_port),
               OVERLAY_TOKEN="test-only")

    def run(prompt, *args, success=True, answer=None):
        master, slave = pty.openpty()
        try:
            with subprocess.Popen([binary, "private", "--json", "--workspace", "workspace",
                                   "--agent", "agent", *args, *([prompt] if prompt else [])], env=env,
                                  cwd=temp, stdin=slave, stderr=slave, stdout=subprocess.PIPE) as result:
                try:
                    if answer is not None:
                        request = b""
                        while b"Type yes or no" not in request:
                            assert select.select([master], [], [], 8)[0], request
                            request += os.read(master, 2048)
                        assert b"archive_item" in request
                        os.write(master, (answer+"\n").encode())
                    stdout, _ = result.communicate(timeout=15)
                finally:
                    if result.poll() is None:
                        result.kill()
        finally:
            os.close(slave)
        try:
            if result.returncode and success:
                raise AssertionError(os.read(master, 2048))
            assert (result.returncode == 0) == success
            assert b'ovmcu_' not in stdout and b'test-only' not in stdout
            if success:
                return json.loads(stdout)
        finally:
            os.close(master)

    first = run("first unique message")
    assert first["text"] == "saved reply"
    assert "fixture_read" in json.dumps(received[0]["tools"])
    second = run("second message", "--thread", first["threadId"])
    assert second["threadId"] == first["threadId"]
    assert "first unique message" in json.dumps(received[-1]["prompt"])
    assert run(None, "--thread", first["threadId"])["text"] == "saved reply"
    for answer in ["no", "yes"]:
        server.request = True
        run("request action", "--thread", first["threadId"], answer="later", success=False)
        count = len(received)
        run("duplicate", "--thread", first["threadId"], success=False)
        assert not calls and len(received) == count
        assert run(None, "--thread", first["threadId"], answer=answer)["text"] == "saved reply"
    assert len(calls) == 1
    count = len(received)
    program = Path(temp) / "test-mcp"
    program.write_text("""#!/usr/bin/env python3
import sys,json,os
assert 'OVERLAY_TOKEN' not in os.environ
open('launched','w').close()
for line in sys.stdin:
    req=json.loads(line)
    if 'id' not in req: continue
    if req['method']=='initialize':
        result=dict(protocolVersion=req['params']['protocolVersion'],capabilities={'tools':{}},serverInfo={'name':'stdio','version':'1'})
    elif req['method']=='tools/list':
        result=dict(tools=[dict(name='local_test',description='Local test',inputSchema={'type':'object','properties':{}})])
    else: result={}
    print(json.dumps(dict(jsonrpc='2.0',id=req['id'],result=result)),flush=True)
""")
    program.chmod(0o700)
    run("restricted", "--mcp-server", str(program), success=False)
    assert not (Path(temp)/"launched").exists()
    server.grants.append("capability:mcp")
    run("local mcp", "--mcp-server", str(program))
    assert "__local_test" in json.dumps(received[-1]["tools"])
    assert (Path(temp)/"launched").exists()
    count = len(received)
    server.grants = []
    run("restricted", "--thread", first["threadId"], success=False)
    assert len(received)==count
    server.grants = ["capability:local_computer"]
    server.denied = True
    run("denied", "--thread", first["threadId"], success=False)
    assert len(received) == count
    assert list(Path(temp).rglob("private-threads.sqlite"))
    server.shutdown()
    print("Private host, saved decisions, relay, HTTP and stdio MCP, grant checks and revocation passed.")
