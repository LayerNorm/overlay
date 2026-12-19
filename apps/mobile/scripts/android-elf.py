"""Check 64-bit Android ELF load segments independently of APK zip alignment."""
import argparse
import struct
import zipfile


def compatible(data):
    if data[:6] != b'\x7fELF\x02\x01':
        return False
    start, = struct.unpack_from('<Q', data, 32)
    size, count = struct.unpack_from('<HH', data, 54)
    if size < 56 or start + size * count > len(data):
        return False
    found = False
    for i in range(count):
        kind, _, offset, address, _, _, _, alignment = struct.unpack_from(
            '<IIQQQQQQ', data, start + i * size)
        if kind == 1:  # PT_LOAD
            found = True
            if alignment < 16384 or (address - offset) % 16384:
                return False
    return found


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('archive')
parser.add_argument('abi', choices=['arm64-v8a', 'x86_64'])
args = parser.parse_args()
with zipfile.ZipFile(args.archive) as archive:
    libraries = [p for p in archive.namelist() if p.endswith('.so') and
                 p.startswith((f'lib/{args.abi}/', f'base/lib/{args.abi}/'))]
    if not libraries:
        raise SystemExit(f'No {args.abi} libraries found')
    failures = []
    for path in libraries:
        try:
            if not compatible(archive.read(path)):
                failures.append(path)
        except struct.error:
            failures.append(path)
    if failures:
        raise SystemExit('Invalid or misaligned libraries: ' + ', '.join(failures))
    print(f'{len(libraries)} {args.abi} libraries passed 16 KB ELF alignment checks')
