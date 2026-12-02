/**
 * The same rules as the Agent Host's `browser-debug-sanitize.ts`, for the cloud driver. Both are tested with
 * `packages/overlay-agent-host/src/fixtures/browser-debug-cases.json`, so change them together.
 */
export const COMPUTER_BROWSER_DEBUG_SANITIZE_SOURCE = String.raw`
DEBUG_HIDDEN = "[hidden]"
DEBUG_MAX_INPUT = 4000
DEBUG_MAX_URL = 500
DEBUG_MAX_TEXT = 1000
DEBUG_KEY = (
    r"(?:sk|pk|rk)[-_][A-Za-z0-9_-]{12,}|whsec_[A-Za-z0-9+/=]{12,}|xox[a-z]-[A-Za-z0-9-]{10,}|gh[opsur]_[A-Za-z0-9]{16,}"
    r"|github_pat_[A-Za-z0-9_]{16,}|glpat-[A-Za-z0-9_-]{16,}|(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[A-Za-z0-9_-]{20,}|ya29[.][A-Za-z0-9._-]{10,}"
    r"|npm_[A-Za-z0-9]{20,}|hf_[A-Za-z0-9]{20,}|ovmcu_[a-z]_[A-Za-z0-9._-]{8,}|ovlp_[A-Za-z0-9]{8,}"
    r"|eyJ[A-Za-z0-9_-]{8,}(?:[.][A-Za-z0-9_-]*){1,4}"
)
DEBUG_KEY_PATTERN = re.compile(r"(?<![A-Za-z0-9])(?:" + DEBUG_KEY + ")")
DEBUG_SECRET_WORD = r"(?:password|passwd|passphrase|passcode|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credential|authorization|cookie|session[_-]?id|signature|otp|auth[_-]?code|jwt)"
DEBUG_SECRET_NAME = r"[A-Za-z0-9_.-]{0,40}" + DEBUG_SECRET_WORD + r"[A-Za-z0-9_.-]{0,40}"
DEBUG_SEPARATOR = r"""(?:\\?["'])?[ \t]*[:=][ \t]*"""
DEBUG_FLAGS = re.IGNORECASE | re.ASCII
DEBUG_HEADER_PATTERN = re.compile(r"((?:cookie|authorization)" + DEBUG_SEPARATOR + r")[^\r\n]+", DEBUG_FLAGS)
DEBUG_PAIR_PATTERN = re.compile(
    "(" + DEBUG_SECRET_NAME + DEBUG_SEPARATOR + ")"
    + r"""(?:(?:bearer|basic|token|apikey)[ \t]+)?"""
    + r"""(?:\\"(?:[^"\\]|\\\\\\"|\\\\|\\[^"\\])*(?:\\")?|"(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?|[^ \t\r\n&;]+)""",
    DEBUG_FLAGS,
)
DEBUG_ENDS_WITH_SECRET_NAME = re.compile(DEBUG_SECRET_WORD + r"""[A-Za-z0-9_.-]{0,40}["']?[ \t]*[:=]?[ \t]*\Z""", DEBUG_FLAGS)
DEBUG_BEARER_PATTERN = re.compile(r"""(bearer[ \t]+)[^ \t\r\n"',;]{6,}""", DEBUG_FLAGS)
DEBUG_URL_PATTERN = re.compile(
    r"""(?:[A-Za-z][A-Za-z0-9+.-]{0,20}:)?[/][/][^ \t\r\n"<>\x60]+"""
    r"""|[/][^ \t\r\n"<>\x60?]{0,500}[?][^ \t\r\n"<>\x60]+|(?:data|blob):[^ \t\r\n"<>\x60]+"""
)
DEBUG_STATIC_FILE = re.compile(
    r"""[.](?:js|mjs|cjs|ts|tsx|jsx|css|map|png|jpe?g|gif|svg|webp|avif|ico|woff2?|ttf|wasm|html)(?::[0-9]+){0,2}[)'.,;:]*\Z""",
    DEBUG_FLAGS,
)
DEBUG_TOKEN_PARENT = re.compile(
    r"(?:tokens?|reset|reset-password|password-reset|verify|verification|invites?|invitations?|magic|magic-link"
    r"|confirm|activate|unsubscribe|otp|code|key|secret|share|s)",
    DEBUG_FLAGS,
)


def debug_looks_like_token(value, parent=""):
    if DEBUG_KEY_PATTERN.search(value):
        return True
    if re.search(r"%(?:25)*(?:3[dDfF]|26|40)", value):
        return True
    if DEBUG_TOKEN_PARENT.fullmatch(parent) and len(value) >= 6 and re.search(r"[0-9A-Z]", value):
        return True
    if DEBUG_STATIC_FILE.search(value) or len(value) < 20:
        return False
    if re.search(r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}", value):
        return True
    if re.search(r"[a-z]", value) and re.search(r"[A-Z]", value) and re.search(r"[0-9]", value):
        return True
    return bool(re.search(r"[A-Za-z0-9]{32,}", value)) or any(
        re.search(r"[0-9]", run) for run in re.findall(r"[A-Za-z0-9]{16,}", value)
    )


def debug_hide_value(part):
    name, equals, _ = part.partition("=")
    shown = DEBUG_HIDDEN if debug_looks_like_token(name) or len(name) > 60 else name
    return shown + "=" + DEBUG_HIDDEN if equals else shown


def sanitize_debug_url(value):
    value = value[:DEBUG_MAX_INPUT]
    inline = re.match(r"(data|blob|javascript):", value, DEBUG_FLAGS)
    if inline:
        return inline.group(1).lower() + ":" + DEBUG_HIDDEN
    path, question, query = value.split("#")[0].partition("?")
    origin = ""
    authority = re.match(r"((?:[A-Za-z][A-Za-z0-9+.-]*:)?[/][/])([^/\\]*)", path)
    if authority:
        origin = authority.group(1) + authority.group(2).rpartition("@")[2]
        path = path[authority.end():]
    parent = ""
    segments = []
    for segment in path.split("/"):
        name, *parameters = segment.split(";")
        shown = DEBUG_HIDDEN if debug_looks_like_token(name, parent) else name
        parent = name
        segments.append(";".join([shown] + [debug_hide_value(part) for part in parameters]))
    names = "?" + "&".join(debug_hide_value(part) for part in query.split("&")[:50]) if question else ""
    return (origin + "/".join(segments) + names)[:DEBUG_MAX_URL]


def sanitize_debug_text(value):
    if len(value) > DEBUG_MAX_INPUT:
        # Drop a value that was cut in the middle: half a key no longer looks like one.
        value = re.sub(r"[^ \t\r\n]+\Z", "", value[:DEBUG_MAX_INPUT])
    value = DEBUG_URL_PATTERN.sub(lambda match: sanitize_debug_url(match.group(0)), value)
    for pattern in (DEBUG_HEADER_PATTERN, DEBUG_PAIR_PATTERN, DEBUG_BEARER_PATTERN):
        value = pattern.sub(lambda match: match.group(1) + DEBUG_HIDDEN, value)
    return DEBUG_KEY_PATTERN.sub(DEBUG_HIDDEN, value)[:DEBUG_MAX_TEXT]


def join_debug_arguments(values):
    return " ".join(
        DEBUG_HIDDEN if index > 0 and DEBUG_ENDS_WITH_SECRET_NAME.search(values[index - 1][-200:]) else value
        for index, value in enumerate(values)
    )
`
