"""Keep the provider key on the host and account for solver and judge requests."""

import json
import os
import re
import secrets
import sys
import threading
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

OUTPUT_LIMIT = 16_384
MIN_FITTED_OUTPUT = 1_024
INPUT_LIMIT = 922_000
# Reserve as if every allowed input token were a long-context cache write.
MAX_REQUEST_MICROS = INPUT_LIMIT * 5 + OUTPUT_LIMIT * 15
CLIENT_DISCONNECTED = (BrokenPipeError, ConnectionResetError)
RESPONSES_FIELDS = frozenset({
    "access_programs", "input", "instructions", "model", "parallel_tool_calls",
    "reasoning", "text", "tool_choice", "tools", "truncation",
})
NON_INPUT_FIELDS = frozenset({
    "background", "conversation", "include", "max_output_tokens", "metadata",
    "previous_response_id", "prompt_cache_key", "prompt_cache_options", "service_tier",
    "store", "stream", "stream_options", "user",
})


def uses_long_cache_ttl(value):
    if isinstance(value, list):
        return any(map(uses_long_cache_ttl, value))
    if isinstance(value, dict):
        return any(
            (field in {"prompt_cache_options", "prompt_cache_breakpoint"} and isinstance(item, dict)
             and item.get("ttl") not in (None, "30m")) or uses_long_cache_ttl(item)
            for field, item in value.items()
        )
    return False


def upstream_request(path, payload, key, client_request_id=None):
    headers = {"Authorization": f"Bearer {key}", "Content-Type": "application/json"}
    if client_request_id:
        headers["X-Client-Request-Id"] = client_request_id
    return urllib.request.Request("https://api.openai.com" + path, json.dumps(payload).encode(), headers)


def request_quote(path, payload, key):
    if path != "/v1/responses" or payload.keys() - RESPONSES_FIELDS - NON_INPUT_FIELDS:
        return MAX_REQUEST_MICROS, 0

    # The provider counts the same inputs free of charge. Keep generation-only fields out
    # of the count request and retain the full context reservation on any counting failure.
    count_payload = {field: value for field, value in payload.items() if field in RESPONSES_FIELDS}
    count_request = upstream_request("/v1/responses/input_tokens", count_payload, key)
    try:
        with urllib.request.urlopen(count_request, timeout=12) as response:
            count = json.load(response).get("input_tokens")
    except urllib.error.HTTPError as error:
        error.close()
        return MAX_REQUEST_MICROS, 0
    except (OSError, ValueError, AttributeError):
        return MAX_REQUEST_MICROS, 0
    if type(count) is not int or not 0 <= count <= INPUT_LIMIT:
        return MAX_REQUEST_MICROS, 0
    input_micros = cost_micros({"input_tokens": count, "input_tokens_details": {"cache_write_tokens": count}})
    return input_micros, output_micros_per_token(count)


def stream_usage(response, forward, on_completed=None):
    usage = None
    for raw in response:
        if raw.startswith(b"data: ") and b"[DONE]" not in raw:
            item = json.loads(raw[6:])
            usage = item.get("usage") or (item.get("response") or {}).get("usage") or usage
            if on_completed and item.get("type") == "response.completed":
                on_completed(item.get("response") or {})
        if forward:
            try:
                forward(raw)
            except CLIENT_DISCONNECTED:
                # Keep consuming the upstream response to recover its usage receipt.
                forward = None
    return usage


def cost_micros(usage):
    total = usage.get("input_tokens", usage.get("prompt_tokens", 0))
    output = usage.get("output_tokens", usage.get("completion_tokens", 0))
    details = usage.get("input_tokens_details", usage.get("prompt_tokens_details")) or {}
    cached = details.get("cached_tokens", 0)
    written = details.get("cache_write_tokens")
    # Use the write rate when the API does not distinguish fresh inputs from cache writes.
    fresh = 0 if written is None else max(0, total - cached - written)
    written = max(0, total - cached) if written is None else written
    long_context = total > 272_000
    input_cost = (fresh * 2_000 + written * 2_500 + cached * 100) * (2 if long_context else 1)
    return (input_cost + 999) // 1_000 + output * output_micros_per_token(total)


def output_micros_per_token(input_tokens):
    return 15 if input_tokens > 272_000 else 10


def pending_directory(ledger):
    return ledger.with_name(ledger.name + ".pending")


def read_ledger(ledger):
    pending = []
    for path in sorted(pending_directory(ledger).glob("*.json")):
        try:
            pending.append(json.loads(path.read_text()))
        except FileNotFoundError:
            # A concurrent settlement wrote the receipt before removing this file.
            continue
    settled = [json.loads(line) for line in ledger.read_text().splitlines()] if ledger.exists() else []
    settled_ids = {row.get("clientRequestId") for row in settled}
    return settled + [row for row in pending if row["clientRequestId"] not in settled_ids]


class Budget:
    def __init__(self, dollars, output):
        self.limit = int(dollars * 1_000_000)
        self.spent = sum(row["costMicros"] for row in read_ledger(output))
        self.reserved = 0
        self.lock = threading.Lock()
        self.output = output

    def pending_file(self, attribution):
        request_id = (attribution or {}).get("clientRequestId")
        if request_id is None:
            return None
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,192}", request_id):
            raise ValueError("Invalid benchmark request identifier.")
        return pending_directory(self.output) / (request_id + ".json")

    def reserve(self, input_micros, output_rate, output_limit, fit_output=False, *, lane=None, attribution=None):
        with self.lock:
            remaining = self.limit - self.spent - self.reserved
            allowed_output = output_limit
            if fit_output and output_rate:
                allowed_output = min(output_limit, (remaining - input_micros) // output_rate)
                if allowed_output < min(output_limit, MIN_FITTED_OUTPUT):
                    return None
            amount = input_micros + output_rate * allowed_output
            if amount > remaining:
                return None
            path = self.pending_file(attribution)
            if path is not None:
                path.parent.mkdir(mode=0o700, exist_ok=True)
                # The provider gets no request until its reservation is durable.
                row = {
                    "lane": lane, "usage": None, "costMicros": amount, "uncertain": True,
                    "reservedMicros": amount, **attribution,
                    **({"fittedOutputLimit": allowed_output} if allowed_output < output_limit else {}),
                }
                stage = path.with_suffix(".tmp")
                with stage.open("x", encoding="utf-8") as handle:
                    json.dump(row, handle)
                    handle.flush()
                    os.fsync(handle.fileno())
                stage.replace(path)
                directory = os.open(path.parent, os.O_RDONLY)
                try:
                    os.fsync(directory)
                finally:
                    os.close(directory)
            self.reserved += amount
            return amount, allowed_output

    def settle(self, lane, usage, admitted, amount, fitted_output_limit=None, *, attribution=None):
        with self.lock:
            cost = cost_micros(usage) if usage else amount if admitted else 0
            if cost > amount:
                # A provider count/model pricing mismatch invalidates later reservations.
                self.limit = 0
                print("Benchmark usage exceeded its request reservation. Further generation is disabled.", file=sys.stderr)
            with self.output.open("a", encoding="utf-8") as handle:
                handle.write(json.dumps({
                    "lane": lane, "usage": usage, "costMicros": cost,
                    "uncertain": admitted and not usage,
                    "reservedMicros": amount,
                    **(attribution or {}),
                    **({"fittedOutputLimit": fitted_output_limit} if fitted_output_limit is not None else {}),
                }) + "\n")
                handle.flush()
                os.fsync(handle.fileno())
            self.reserved -= amount
            self.spent += cost
            path = self.pending_file(attribution)
            if path is not None:
                path.unlink(missing_ok=True)


def start_proxy(
    key, dollars, log, *, port=0, lanes=None, fit_output=False, run_id=None, job_tokens=None, cache_diagnostics=False,
):
    if lanes is None:
        lanes = {} if job_tokens else {name: secrets.token_urlsafe(32) for name in ("overlay", "judge")}
    if job_tokens and not run_id:
        raise ValueError("Job tokens need a benchmark run ID.")
    routes = [(token, lane, None) for lane, token in lanes.items()]
    for job, tokens in (job_tokens or {}).items():
        for lane, token in tokens.items():
            if lane not in {job.rsplit("--", 1)[-1], "judge"} or lane not in {"overlay", "judge"}:
                raise ValueError("Job token does not match its benchmark lane.")
            routes.append((token, lane, {"runId": run_id, "job": job}))
    if len({token for token, _, _ in routes}) != len(routes):
        raise ValueError("Benchmark tokens must be unique.")
    budget = Budget(dollars, log)
    previous_response = {}
    diagnostics_lock = threading.Lock()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_args):
            pass

        def error(self, status, message):
            payload = json.dumps({"error": {"message": message}}).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(payload)

        def do_POST(self):
            token = self.headers.get("Authorization", "").removeprefix("Bearer ")
            route = next(((lane, attribution) for allowed, lane, attribution in routes
                          if secrets.compare_digest(token, allowed)), None)
            if not route:
                return self.error(401, "Unknown benchmark lane.")
            lane, attribution = route
            if self.path not in {"/v1/responses", "/v1/chat/completions"}:
                return self.error(404, "Unsupported benchmark API.")
            try:
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= 8_000_000:
                    return self.error(413, "Invalid request size.")
                payload = json.loads(self.rfile.read(size))
            except (ValueError, TypeError):
                return self.error(400, "Invalid JSON request.")
            if not isinstance(payload, dict) or payload.get("model") != "gpt-6.2-sol":
                return self.error(400, "The benchmark only admits GPT-6.2 Sol.")
            fields = ("max_output_tokens", "reasoning") if self.path.endswith("/responses") else (
                "max_completion_tokens", "reasoning_effort"
            )
            if any(payload.get(key) for key in ("background", "previous_response_id", "conversation")):
                return self.error(400, "The benchmark admits stateless foreground requests only.")
            if any(tool.get("type") not in {"function", "custom"} for tool in payload.get("tools") or []):
                return self.error(400, "Only harness-provided tools are allowed.")
            requested = payload.pop("max_tokens", None) or OUTPUT_LIMIT
            requested = payload.get(fields[0]) or requested
            if type(requested) is not int or requested < 1:
                return self.error(400, "A positive integer output limit is required.")
            payload[fields[0]] = min(requested, OUTPUT_LIMIT)
            payload[fields[1]] = {"effort": "medium"} if fields[1] == "reasoning" else "medium"
            if fields[1] == "reasoning_effort":
                # GPT-6.2 Sol returns one completion and rejects the optional n field.
                payload.pop("n", None)
                if payload.get("stream"):
                    payload["stream_options"] = {"include_usage": True}
            payload["store"] = False
            payload["service_tier"] = "default"
            payload.pop("prompt_cache_retention", None)
            if uses_long_cache_ttl(payload):
                return self.error(400, "The benchmark accounts for 30-minute cache prices.")
            input_micros, output_rate = request_quote(self.path, payload, key)
            client_request_id = "overlay-benchmark-" + secrets.token_hex(16)
            charge_context = {**(attribution or {}), "clientRequestId": client_request_id}
            admission = budget.reserve(input_micros, output_rate, payload[fields[0]], fit_output,
                                       lane=lane, attribution=charge_context)
            if admission is None:
                return self.error(402, "Benchmark budget has no remaining allocation for another request.")
            reserved, allowed_output = admission
            fitted_output_limit = allowed_output if allowed_output < payload[fields[0]] else None
            payload[fields[0]] = allowed_output

            usage = None
            response = None
            admitted = True
            compare = (cache_diagnostics and attribution and lane == "overlay"
                       and self.path == "/v1/responses" and payload.get("stream") is True)
            if compare:
                with diagnostics_lock:
                    baseline = previous_response.get(attribution["job"])
                cache_options = payload.get("prompt_cache_options") or {}
                if baseline and isinstance(cache_options, dict):
                    payload["prompt_cache_options"] = {**cache_options, "comparison_response_id": baseline}

            def record_diagnostics(result):
                diagnostic = result.get("prompt_cache_diagnostics")
                if isinstance(diagnostic, dict):
                    safe = {field: value for field in ("type", "reason")
                            if isinstance(value := diagnostic.get(field), str) and re.fullmatch(r"[a-z_]{1,80}", value)}
                    safe.update({field: value for field in ("cache_missed_tokens", "comparison_reusable_tokens")
                                 if type(value := diagnostic.get(field)) is int and value >= 0})
                    if safe:
                        charge_context["cacheDiagnostics"] = safe
                response_id = result.get("id")
                if isinstance(response_id, str) and re.fullmatch(r"resp_[A-Za-z0-9_-]{1,160}", response_id):
                    with diagnostics_lock:
                        previous_response[attribution["job"]] = response_id

            try:
                request = upstream_request(self.path, payload, key, client_request_id)
                try:
                    response = urllib.request.urlopen(request, timeout=180)
                except urllib.error.HTTPError as error:
                    response = error
                admitted = 200 <= response.status < 300
                provider_request_id = response.headers.get("x-request-id")
                if isinstance(provider_request_id, str) and re.fullmatch(r"[A-Za-z0-9_-]{1,192}", provider_request_id):
                    charge_context["providerRequestId"] = provider_request_id
                content_type = response.headers.get("Content-Type", "application/json")
                client_connected = True
                try:
                    self.send_response(response.status)
                    self.send_header("Content-Type", content_type)
                    self.end_headers()
                except CLIENT_DISCONNECTED:
                    client_connected = False
                    self.close_connection = True
                if "text/event-stream" in content_type:
                    def forward(raw):
                        self.wfile.write(raw)
                        self.wfile.flush()
                    usage = stream_usage(response, forward if client_connected else None, record_diagnostics if compare else None)
                else:
                    raw = response.read()
                    if admitted:
                        usage = json.loads(raw).get("usage")
                    else:
                        try:
                            detail = json.loads(raw).get("error") or {}
                            print(f"Provider HTTP {response.status}: {detail.get('code')} parameter={detail.get('param')}", file=sys.stderr)
                        except ValueError:
                            pass
                    if client_connected:
                        self.wfile.write(raw)
            except (OSError, ValueError) as error:
                print(f"Benchmark provider transport failed: {type(error).__name__}", file=sys.stderr)
                self.close_connection = True
            finally:
                if response is not None:
                    response.close()
                budget.settle(lane, usage, admitted, reserved, fitted_output_limit, attribution=charge_context)

    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, lanes
