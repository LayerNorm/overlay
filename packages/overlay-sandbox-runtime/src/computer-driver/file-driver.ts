/**
 * Saves files on the cloud Computer. The server stages the new bytes in FILE_STAGE_ROOT through the provider's file API,
 * then asks for `file_replace`. An edit passes the revision it read; a whole-file write passes none.
 */
export const COMPUTER_FILE_DRIVER_SOURCE = String.raw`
FILE_STAGE_ROOT = "/tmp/overlay-computer/staged"
FILE_LOCK_ROOT = "/tmp/overlay-computer/file-locks"
FILE_STAGE_NAME = re.compile(r"^[0-9a-f-]{36}$")
FILE_REVISION = re.compile(r"^[0-9a-f]{64}$")


@contextlib.contextmanager
def file_lock(path):
    os.makedirs(FILE_LOCK_ROOT, mode=0o700, exist_ok=True)
    name = hashlib.sha256(os.fsencode(path)).hexdigest()
    descriptor = os.open(os.path.join(FILE_LOCK_ROOT, name), os.O_RDWR | os.O_CREAT, 0o600)
    try:
        # Closing the descriptor releases the lock, and so does the process ending.
        fcntl.flock(descriptor, fcntl.LOCK_EX)
        yield
    finally:
        os.close(descriptor)


def file_revision(path):
    digest = hashlib.sha256()
    descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(descriptor, "rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def file_stale():
    return DriverError("stale_revision", "The file changed since it was read.")


def file_save(staged, target, expected):
    try:
        existing = os.lstat(target)
    except FileNotFoundError:
        existing = None
    if existing is None and expected is not None:
        raise DriverError("not_found", "The file does not exist.")
    if existing is not None and not stat.S_ISREG(existing.st_mode):
        raise DriverError("invalid_input", "The path is a link or is not a regular file.")
    if existing is None:
        os.makedirs(os.path.dirname(target), exist_ok=True)
    temporary = os.path.join(os.path.dirname(target), ".overlay-" + secrets.token_hex(16) + ".tmp")
    descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        with os.fdopen(descriptor, "wb") as output, open(staged, "rb") as source:
            shutil.copyfileobj(source, output)
            if existing is not None and (existing.st_uid, existing.st_gid) != (os.geteuid(), os.getegid()):
                # Replacing the file must not hand it to another owner, so without permission to keep it nothing is saved.
                os.fchown(output.fileno(), existing.st_uid, existing.st_gid)
            os.fchmod(output.fileno(), 0o644 if existing is None else stat.S_IMODE(existing.st_mode))
        if expected is not None:
            try:
                current = file_revision(target)
            except FileNotFoundError:
                raise file_stale()
            except OSError as error:
                if error.errno == errno.ELOOP:
                    raise file_stale()
                raise
            if current != expected:
                raise file_stale()
        os.replace(temporary, target)
    finally:
        with contextlib.suppress(FileNotFoundError):
            os.unlink(temporary)


def file_replace(request):
    name = request.get("stagedName")
    path = request.get("path")
    expected = request.get("expectedRevision")
    if not isinstance(name, str) or not FILE_STAGE_NAME.fullmatch(name):
        raise DriverError("invalid_input", "The staged file name is invalid.")
    staged = os.path.join(FILE_STAGE_ROOT, name)
    try:
        if not isinstance(path, str) or not os.path.isabs(path) or len(path) > 4096 or "\x00" in path:
            raise DriverError("invalid_input", "path must be an absolute path.")
        if expected is not None and (not isinstance(expected, str) or not FILE_REVISION.fullmatch(expected)):
            raise DriverError("invalid_input", "expectedRevision is invalid.")
        if expected is not None and os.path.islink(path):
            raise DriverError("invalid_input", "The path is a link. Edit the real file instead.")
        # A whole-file write follows links, as it always has. Both use one lock per real file.
        target = os.path.realpath(path)
        with file_lock(target):
            file_save(staged, target, expected)
        return {"success": True}
    except PermissionError:
        raise DriverError("permission_denied", "The computer does not allow changing this file.")
    except OSError as error:
        raise DriverError("file_save_failed", "The file could not be saved: " + (error.strerror or "unknown error") + ".")
    finally:
        with contextlib.suppress(OSError):
            os.unlink(staged)
`
