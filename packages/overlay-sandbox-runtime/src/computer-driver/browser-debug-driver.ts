import { COMPUTER_BROWSER_DEBUG_SANITIZE_SOURCE } from './browser-debug-sanitize'

/**
 * Console, network and viewport for the cloud browser. Console entries are replayed by Chromium. Network recording and
 * a changed viewport last only while one connection stays open, so a detached process holds it. It keeps sanitized
 * entries in memory only, and ends after 10 idle minutes, with the tab or browser, or when a person takes control.
 */
export const COMPUTER_BROWSER_DEBUG_DRIVER_SOURCE = String.raw`
import collections
import select

BROWSER_DEBUG_ROOT = os.environ.get("OVERLAY_COMPUTER_BROWSER_DEBUG_ROOT", "/tmp/overlay-computer/browser-debug")
BROWSER_DEBUG_IDLE_SECONDS = float(os.environ.get("OVERLAY_COMPUTER_BROWSER_DEBUG_IDLE_SECONDS", "600"))
BROWSER_DEBUG_NETWORK_LIMIT = 300
BROWSER_DEBUG_RESULT_LIMIT = 100
BROWSER_DEBUG_CONSOLE_SCAN_LIMIT = 3000
BROWSER_DEBUG_MAX_MESSAGE_BYTES = 32_000_000

${COMPUTER_BROWSER_DEBUG_SANITIZE_SOURCE}

class DebugCDPConnection(CDPConnection):
    max_message_bytes = BROWSER_DEBUG_MAX_MESSAGE_BYTES

    def __init__(self, websocket_url, on_event):
        super().__init__(websocket_url)
        self.on_event = on_event

    def deliver(self, message):
        if isinstance(message, dict) and isinstance(message.get("method"), str):
            params = message.get("params")
            self.on_event(message["method"], params if isinstance(params, dict) else {})

    def call(self, method, params=None):
        self.next_id += 1
        request_id = self.next_id
        payload = {"id": request_id, "method": method, "params": params or {}}
        self.send_frame(0x1, json.dumps(payload, separators=(",", ":")).encode("utf-8"))
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            message = self.read_message()
            if isinstance(message, dict) and message.get("id") == request_id:
                if "error" in message:
                    raise DriverError("desktop_driver_failed", "The browser command failed.")
                return message.get("result") or {}
            self.deliver(message)
        raise DriverError("desktop_driver_failed", "The browser did not answer.")

    def pump(self, seconds):
        """Delivers what is already waiting, then anything that arrives within the given time."""
        started = time.monotonic()
        while time.monotonic() - started < seconds + 1:
            if not self.buffer:
                wait = max(0, started + seconds - time.monotonic())
                if not select.select([self.socket], [], [], wait)[0]:
                    return
            self.deliver(self.read_message())


def debug_text(value):
    return value if isinstance(value, str) else ""


def debug_line(value):
    return value + 1 if isinstance(value, int) and not isinstance(value, bool) else None


def debug_remote_value(remote):
    if not isinstance(remote, dict):
        return ""
    if "value" in remote:
        value = remote["value"]
        return value if isinstance(value, str) else json.dumps(value, separators=(",", ":"))
    for field in ("unserializableValue", "description", "type"):
        if isinstance(remote.get(field), str):
            return remote[field]
    return ""


def debug_first_frame(details):
    stack = details.get("stackTrace")
    frames = stack.get("callFrames") if isinstance(stack, dict) else None
    return frames[0] if isinstance(frames, list) and frames and isinstance(frames[0], dict) else {}


def debug_console_entry(method, params):
    """The raw entry. It is sanitized only if it is returned, and never stored."""
    if method == "Runtime.consoleAPICalled":
        kind = debug_text(params.get("type"))
        frame = debug_first_frame(params)
        # One character over the limit, so a value cut in the middle is still noticed and dropped.
        arguments = [debug_remote_value(value)[:DEBUG_MAX_INPUT + 1] for value in (params.get("args") or [])[:20]]
        level = "error" if kind in ("error", "assert") else kind if kind in ("warning", "debug", "info") else "log"
        return (params.get("timestamp"), level, join_debug_arguments(arguments), frame.get("url"), debug_line(frame.get("lineNumber")))
    if method == "Runtime.exceptionThrown":
        details = params.get("exceptionDetails")
        if not isinstance(details, dict):
            return None
        frame = debug_first_frame(details)
        exception = details.get("exception")
        text = debug_text(details.get("text"))
        if isinstance(exception, dict):
            text = (text + " " + debug_remote_value(exception)).strip()
        return (params.get("timestamp"), "error", text, details.get("url") or frame.get("url"), debug_line(details.get("lineNumber")))
    if method == "Log.entryAdded":
        entry = params.get("entry")
        if not isinstance(entry, dict):
            return None
        level = {"verbose": "debug", "info": "info", "warning": "warning", "error": "error"}.get(entry.get("level"), "log")
        return (entry.get("timestamp"), level, debug_text(entry.get("text")), entry.get("url"), debug_line(entry.get("lineNumber")))
    return None


def browser_console(request):
    entries = collections.deque(maxlen=BROWSER_DEBUG_CONSOLE_SCAN_LIMIT)

    def on_event(method, params):
        entry = debug_console_entry(method, params)
        if entry is not None:
            entries.append(entry)

    with DebugCDPConnection(active_page_target()["webSocketDebuggerUrl"], on_event) as connection:
        connection.call("Runtime.enable")
        connection.call("Log.enable")
        connection.pump(0.4)
    found = [entry for entry in entries if request.get("errorsOnly") is not True or entry[1] == "error"]
    found.sort(key=lambda entry: entry[0] if isinstance(entry[0], (int, float)) else 0)
    result = []
    for _, level, text, url, line in found[-BROWSER_DEBUG_RESULT_LIMIT:]:
        entry = {"level": level, "text": sanitize_debug_text(text)}
        if isinstance(url, str) and url:
            entry["url"] = sanitize_debug_url(url)
            if line is not None:
                entry["line"] = line
        result.append(entry)
    return {"entries": result, "omitted": len(found) - len(result)}


class BrowserNetworkLog:
    """Method, sanitized address, type, status, time and failure of recent requests. Nothing else is ever kept."""

    def __init__(self):
        self.entries = collections.deque()
        self.by_id = {}
        self.dropped = 0

    def finish(self, entry, timestamp):
        if isinstance(timestamp, (int, float)) and isinstance(entry["started"], (int, float)):
            entry["durationMs"] = max(0, int((timestamp - entry["started"]) * 1000))

    def on_event(self, method, params):
        request_id = params.get("requestId")
        if not isinstance(request_id, str):
            return
        entry = self.by_id.get(request_id)
        if method == "Network.requestWillBeSent":
            request = params.get("request")
            if not isinstance(request, dict):
                return
            redirect = params.get("redirectResponse")
            if entry is not None and isinstance(redirect, dict):
                if isinstance(redirect.get("status"), int):
                    entry["status"] = redirect["status"]
                self.finish(entry, params.get("timestamp"))
            entry = {
                "id": request_id,
                "started": params.get("timestamp"),
                "method": debug_text(request.get("method"))[:20],
                "url": sanitize_debug_url(debug_text(request.get("url"))),
                "type": debug_text(params.get("type"))[:30],
            }
            self.entries.append(entry)
            self.by_id[request_id] = entry
            if len(self.entries) > BROWSER_DEBUG_NETWORK_LIMIT:
                removed = self.entries.popleft()
                self.dropped += 1
                if self.by_id.get(removed["id"]) is removed:
                    del self.by_id[removed["id"]]
        elif entry is None:
            return
        elif method == "Network.responseReceived":
            response = params.get("response")
            if isinstance(response, dict) and isinstance(response.get("status"), int):
                entry["status"] = response["status"]
            entry["type"] = debug_text(params.get("type"))[:30] or entry["type"]
        elif method == "Network.loadingFinished":
            self.finish(entry, params.get("timestamp"))
        elif method == "Network.loadingFailed":
            reason = params.get("blockedReason") or params.get("errorText") or "failed"
            entry["failure"] = sanitize_debug_text(str(reason))[:200]
            self.finish(entry, params.get("timestamp"))

    def result(self, errors_only):
        found = [
            entry for entry in self.entries
            if not errors_only or "failure" in entry or entry.get("status", 0) >= 400
        ]
        shown = found[-BROWSER_DEBUG_RESULT_LIMIT:]
        return {
            "requests": [{key: value for key, value in entry.items() if key not in ("id", "started")} for entry in shown],
            "omitted": len(found) - len(shown),
            "dropped": self.dropped,
        }


class BrowserDebugSession:
    """One tab's recording and viewport. Using either in another tab ends both in the first."""

    def __init__(self):
        self.connection = None
        self.target = None
        self.log = None
        self.viewport = None
        self.finished = False

    def on_event(self, method, params):
        if self.log is not None:
            self.log.on_event(method, params)

    def detach(self):
        if self.connection is not None:
            self.connection.close()
        self.connection = self.target = self.log = self.viewport = None

    def attach(self, target):
        replaced = self.connection is not None and self.target != target["id"]
        if replaced:
            self.detach()
        if self.connection is None:
            self.connection = DebugCDPConnection(target["url"], self.on_event)
            self.target = target["id"]
        return {"replacedTab": True} if replaced else {}

    def handle(self, request):
        op = request.get("op")
        if op == "status":
            return {"network": self.log is not None, "viewport": self.viewport}
        if op == "stop":
            self.detach()
            return {"success": True}
        if op == "network":
            replaced = self.attach(request["target"])
            if self.log is None:
                self.log = BrowserNetworkLog()
                # Never keep bodies in the browser for this connection, and leave out almost all post data.
                self.connection.call("Network.enable", {
                    "maxTotalBufferSize": 0, "maxResourceBufferSize": 0, "maxPostDataSize": 1,
                })
                return {"recording": "started", **replaced}
            self.connection.pump(0)
            return {"recording": "on", **self.log.result(request.get("errorsOnly") is True)}
        if op == "viewport" and request.get("reset") is True:
            if self.viewport is not None:
                self.connection.call("Emulation.clearDeviceMetricsOverride")
                self.viewport = None
            return {"success": True, "viewport": None}
        if op == "viewport":
            replaced = self.attach(request["target"])
            viewport = request["viewport"]
            # Set first: if the answer is lost, clicks must still treat the page as resized.
            self.viewport = viewport
            self.connection.call("Emulation.setDeviceMetricsOverride", {**viewport, "deviceScaleFactor": 0})
            return {"success": True, "viewport": viewport, **replaced}
        raise DriverError("invalid_input", "Unsupported browser debugging request.")

    def respond(self, request):
        try:
            response = self.handle(request)
        except (DriverError, OSError, KeyError, TypeError) as error:
            self.detach()
            code = error.code if isinstance(error, DriverError) else "desktop_driver_failed"
            response = {"error": {"code": code, "message": "The browser debugging connection was lost. Try again."}}
        if self.log is None and self.viewport is None:
            self.finished = True
        return response


def browser_debug_path(name):
    os.makedirs(BROWSER_DEBUG_ROOT, mode=0o700, exist_ok=True)
    details = os.lstat(BROWSER_DEBUG_ROOT)
    if not stat.S_ISDIR(details.st_mode) or details.st_uid != os.geteuid():
        raise DriverError("desktop_driver_failed", "The browser debugging folder is not private.")
    if stat.S_IMODE(details.st_mode) != 0o700:
        os.chmod(BROWSER_DEBUG_ROOT, 0o700)
    return os.path.join(BROWSER_DEBUG_ROOT, name)


def browser_debug_open(name):
    flags = os.O_RDWR | os.O_CREAT | os.O_CLOEXEC | os.O_NOFOLLOW
    return os.open(browser_debug_path(name), flags, 0o600)


def browser_debug_flock(descriptor, seconds, kind=fcntl.LOCK_EX):
    deadline = time.monotonic() + seconds
    while True:
        try:
            fcntl.flock(descriptor, kind | fcntl.LOCK_NB)
            return True
        except OSError as error:
            if error.errno not in (errno.EAGAIN, errno.EACCES):
                raise
        if time.monotonic() >= deadline:
            return False
        time.sleep(0.025)


@contextlib.contextmanager
def browser_debug_lock():
    """One request at a time, so two first requests cannot start two sessions."""
    descriptor = browser_debug_open("request.lock")
    try:
        if not browser_debug_flock(descriptor, 10):
            raise DriverError("desktop_busy", "Another browser debugging action is still running.")
        yield
    finally:
        os.close(descriptor)


def browser_debug_running():
    """The session holds serve.lock until its process ends, so a crash can never leave it looking alive."""
    descriptor = browser_debug_open("serve.lock")
    try:
        return not browser_debug_flock(descriptor, 0, fcntl.LOCK_SH)
    finally:
        os.close(descriptor)


def browser_debug_call(request):
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as client:
        client.settimeout(15)
        client.connect(browser_debug_path("session.sock"))
        client.sendall(json.dumps(request, separators=(",", ":")).encode("utf-8") + b"\n")
        content = bytearray()
        while not content.endswith(b"\n"):
            chunk = client.recv(65536)
            if not chunk:
                raise OSError("The session closed.")
            content.extend(chunk)
    response = json.loads(content.decode("utf-8"))
    if isinstance(response.get("error"), dict):
        raise DriverError(response["error"]["code"], response["error"]["message"])
    return response


BROWSER_DEBUG_MAX_BLOCK_SECONDS = 600


def browser_debug_blocks():
    """Each takeover's own block and when it ends, without the ones that ended."""
    path = browser_debug_path("blocks.json")
    try:
        with open(path, "r", encoding="utf-8") as handle:
            return {name: until for name, until in json.load(handle).items() if time.time() < until}
    except FileNotFoundError:
        return {}
    except (OSError, ValueError, AttributeError, TypeError):
        # A block may be lost, so this counts as one for as long as a block can last.
        until = os.lstat(path).st_mtime + BROWSER_DEBUG_MAX_BLOCK_SECONDS
        return {"unreadable": until} if time.time() < until else {}


def browser_debug_start():
    if browser_debug_blocks():
        raise DriverError(
            "user_in_control",
            "A person is taking control of this Computer, or just had it. Wait for them to hand it back, or try again in a few minutes.",
        )
    child = subprocess.Popen(
        [sys.executable, os.path.abspath(__file__), json.dumps({"command": "browser_debug_serve"})],
        stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        start_new_session=True, close_fds=True,
    )
    deadline = time.monotonic() + 8
    while time.monotonic() < deadline:
        with contextlib.suppress(OSError, ValueError, DriverError):
            if browser_debug_running():
                with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as probe:
                    probe.connect(browser_debug_path("session.sock"))
                return
        if child.poll() is not None:
            break
        time.sleep(0.05)
    raise DriverError("desktop_driver_failed", "Browser debugging could not be started.")


def browser_debug_request(request, start):
    with browser_debug_lock():
        for attempt in range(2):
            if not browser_debug_running():
                if not start:
                    return None
                browser_debug_start()
            try:
                return browser_debug_call(request)
            except (FileNotFoundError, ConnectionError):
                # The session was ending. Nothing was done, because a session answers before it ends.
                if attempt:
                    raise DriverError("desktop_driver_failed", "Browser debugging stopped. Try again.")
                time.sleep(0.2)
            except (OSError, ValueError):
                raise DriverError("desktop_driver_failed", "The browser debugging session did not answer. Try again.")


def browser_debug_touch():
    with contextlib.suppress(OSError):
        os.utime(os.path.join(BROWSER_DEBUG_ROOT, "activity"))


def browser_viewport_changed():
    """Unknown counts as changed, so a click is never checked against the wrong place."""
    try:
        if not browser_debug_running():
            return False
        return browser_debug_call({"op": "status"}).get("viewport") is not None
    except Exception:
        try:
            return browser_debug_running()
        except Exception:
            return True


def browser_debug_stop(request):
    """
    Ends the session and forgets its entries. blockSeconds keeps actions already under way from starting another, and 0
    removes the block. Each takeover has its own (blockId), so handing one back never removes another's.
    """
    block_seconds = required_integer(request.get("blockSeconds", 0), "blockSeconds", 0, BROWSER_DEBUG_MAX_BLOCK_SECONDS)
    block_id = request.get("blockId")
    if not isinstance(block_id, str) or not block_id or len(block_id) > 500:
        raise DriverError("invalid_input", "blockId must be between 1 and 500 characters.")
    with browser_debug_lock():
        blocks = browser_debug_blocks()
        blocks.pop(block_id, None)
        if block_seconds:
            blocks[block_id] = time.time() + block_seconds
        # Replaced in one step, so stopping partway never loses another takeover's block.
        terminal_write_text(browser_debug_path("blocks.tmp"), json.dumps(blocks))
        os.replace(browser_debug_path("blocks.tmp"), browser_debug_path("blocks.json"))
        if not browser_debug_running():
            return {"success": True}
        with contextlib.suppress(OSError, ValueError, DriverError):
            browser_debug_call({"op": "stop"})
        for attempt in range(2):
            deadline = time.monotonic() + 2
            while time.monotonic() < deadline:
                if not browser_debug_running():
                    return {"success": True}
                time.sleep(0.05)
            # The lock is still held, so the saved PID is that process.
            with contextlib.suppress(OSError, ValueError):
                with open(browser_debug_path("serve.lock"), "r", encoding="utf-8") as handle:
                    os.kill(int(handle.read()), signal.SIGKILL)
        if not browser_debug_running():
            return {"success": True}
    raise DriverError("desktop_driver_failed", "Browser debugging could not be stopped.")


def browser_debug_answer(listener, session):
    client, _ = listener.accept()
    with client:
        client.settimeout(2)
        try:
            content = bytearray()
            while not content.endswith(b"\n") and len(content) < 65536:
                chunk = client.recv(4096)
                if not chunk:
                    return
                content.extend(chunk)
            request = json.loads(content.decode("utf-8"))
        except (OSError, ValueError):
            return
        response = session.respond(request if isinstance(request, dict) else {})
        with contextlib.suppress(OSError):
            client.sendall(json.dumps(response, separators=(",", ":")).encode("utf-8") + b"\n")


def browser_debug_serve():
    os.umask(0o077)
    lock = browser_debug_open("serve.lock")
    if not browser_debug_flock(lock, 2):
        return {"success": False}
    os.ftruncate(lock, 0)
    os.write(lock, str(os.getpid()).encode("ascii"))
    path = browser_debug_path("session.sock")
    activity = browser_debug_path("activity")
    terminal_write_text(activity, "")
    with contextlib.suppress(FileNotFoundError):
        os.unlink(path)
    session = BrowserDebugSession()
    try:
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as listener:
            listener.bind(path)
            os.chmod(path, 0o600)
            listener.listen(8)
            # Wall-clock time, so a suspended machine does not resume an old recording.
            while not session.finished and time.time() - os.path.getmtime(activity) < BROWSER_DEBUG_IDLE_SECONDS:
                connection = session.connection
                if connection is not None and connection.buffer:
                    connection.deliver(connection.read_message())
                    ready = select.select([listener], [], [], 0)[0]
                else:
                    readers = [listener] + ([connection.socket] if connection is not None else [])
                    ready = select.select(readers, [], [], min(1, BROWSER_DEBUG_IDLE_SECONDS))[0]
                    if connection is not None and connection.socket in ready:
                        connection.deliver(connection.read_message())
                if listener in ready:
                    browser_debug_answer(listener, session)
    except (DriverError, OSError):
        pass
    finally:
        session.detach()
        with contextlib.suppress(OSError):
            os.unlink(path)
        os.close(lock)
    return {"success": True}


def browser_debug_target():
    target = active_page_target()
    return {"id": target["id"], "url": target["webSocketDebuggerUrl"]}


def browser_network(request):
    return browser_debug_request(
        {"op": "network", "target": browser_debug_target(), "errorsOnly": request.get("errorsOnly") is True},
        True,
    )


def browser_viewport(request):
    if request.get("reset") is True:
        return browser_debug_request({"op": "viewport", "reset": True}, False) or {"success": True, "viewport": None}
    viewport = {
        "width": required_integer(request.get("width"), "width", 240, 3840),
        "height": required_integer(request.get("height"), "height", 240, 2160),
        "mobile": request.get("mobile") is True,
    }
    return browser_debug_request({"op": "viewport", "target": browser_debug_target(), "viewport": viewport}, True)
`
