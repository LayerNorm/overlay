"""macOS native CLI integration. Uses a synthetic identity on a unique loopback origin."""
import base64
import hashlib
import json
import os
import pty
import select
import signal
import subprocess
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

binary = Path(__file__).resolve().parents[1] / "dist/overlay"
received = []
completed = threading.Event()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, obj):
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        if "session" in obj:
            assert self.headers["x-overlay-cli-session"] == "1"
            self.send_header("Set-Cookie", "overlay_session=rotated-test; HttpOnly; Path=/")
        self.end_headers()
        self.wfile.write(json.dumps(obj).encode())

    def do_GET(self):
        assert self.headers["Cookie"] == "overlay_session=rotated-test" and not self.headers.get("Authorization")
        assert urlparse(self.path).path == "/api/v1/conversations/run"
        run = dict(id="run", conversationId="thread")
        if not received:
            run.update(status="waiting_for_approval", approval=dict(
                token="decision-id", requests=[dict(toolName="write_file", input=dict(path="demo"))]))
        else:
            run.update(status="waiting_for_input", inputRequest=dict(token="question-id", question="Which file?"))
        self.reply(dict(run=run))

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if self.path == "/api/auth/native/authorize":
            self.server.challenge = body["codeChallenge"]
            return self.reply(dict(authorizationUrl="https://api.workos.com/user_management/authorize?state=" + body["state"]))
        if self.path.startswith("/api/auth/native/"):
            if self.path.endswith("/exchange"):
                assert body["code"] == "test-code"
                digest = hashlib.sha256(body["codeVerifier"].encode()).digest()
                assert base64.urlsafe_b64encode(digest).decode().rstrip("=") == self.server.challenge
            else:
                assert self.path.endswith("/refresh")
                assert body == {"refreshToken": "synthetic-refresh", "userId": "test-user"}
            return self.reply(dict(session=dict(accessToken="synthetic", refreshToken="synthetic-refresh", user=dict(id="test-user"))))
        assert self.headers["Cookie"] == "overlay_session=rotated-test" and not self.headers.get("Authorization")
        assert body["conversationId"] == "thread"
        if self.path == "/api/v1/conversations/act":
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("x-overlay-agent-run-id", "run")
            self.end_headers()
            self.wfile.write(b": ready\n\n")
            self.wfile.flush()
            assert completed.wait(22)
            self.wfile.write(b'data: {"type":"text-delta","delta":"fixture-complete"}\n\n')
            self.wfile.write(b'data: {"type":"finish","finishReason":"stop","messageMetadata":{"harnessAccepted":{"runId":"h","status":"completed","usage":{"inputTokens":53}}}}\n\n')
            return
        assert body["agentRunId"] == "run"
        if self.path == "/api/v1/conversations/run/approval":
            assert body["approved"] is False and body["token"] == "decision-id"
        else:
            assert self.path == "/api/v1/conversations/run/input"
            assert body["text"] == "demo" and body["token"] == "question-id"
        received.append(self.path)
        self.reply(dict(success=True))
        if len(received) == 2:
            completed.set()


def interactive(env):
    pid, fd = pty.fork()
    if not pid:
        os.execve(binary, ["overlay", "chat", "--thread", "thread", "fixture"], env)
    transcript = b""
    deadline = time.monotonic() + 28
    try:
        for marker, answer in [(b"Type yes", b"no\n"), (b"Which file?", b"demo\n"), (b"fixture-complete", None), (b"inputTokens", None)]:
            while marker not in transcript:
                assert select.select([fd], [], [], max(0, deadline-time.monotonic()))[0], marker
                data = os.read(fd, 65536)
                assert data, marker
                transcript += data
            if answer:
                os.write(fd, answer)
        assert all(value not in transcript for value in [b"synthetic", b"decision-id", b"question-id"])
        _, status = os.waitpid(pid, 0)
        pid = None
        assert status == 0 and len(received) == 2
    finally:
        if pid:
            os.kill(pid, signal.SIGKILL)
            os.waitpid(pid, 0)
        os.close(fd)


with tempfile.TemporaryDirectory() as tmp, ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
    threading.Thread(target=server.serve_forever, daemon=True).start()
    # Replace the OS launcher with a callback fixture. No external browser or provider request.
    launcher = Path(tmp) / "open"
    launcher.write_text("""#!/usr/bin/env python3
import sys,urllib.parse,urllib.request
state=urllib.parse.parse_qs(urllib.parse.urlparse(sys.argv[1]).query)['state'][0]
urllib.request.urlopen('http://127.0.0.1:'+state.split('_')[1]+'/callback?state='+state+'&code=test-code').read()
""")
    launcher.chmod(0o700)
    env = dict(HOME=os.environ["HOME"], PATH=tmp + os.pathsep + os.environ["PATH"],
               OVERLAY_URL="http://127.0.0.1:" + str(server.server_port))
    def command(*args):
        return subprocess.run([binary, *args], env=env, capture_output=True, timeout=20)
    try:
        assert command("login").returncode == 0
        interactive(env)
    finally:
        assert command("logout").returncode == 0
        server.shutdown()
    assert b"overlay login" in command("chats").stderr
    print("Login, saved refresh, interactive denial and input, usage, logout passed.")
