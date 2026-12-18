"""Materialize an isolated benchmark without modifying the frozen source."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import tomllib

from harbor.models.task.task import Task

MANIFEST = '1c37b87539bd07d9e064a9a3493e10dae27eab56ac65d93d6e90c6d5372c94c7'


def require(ok, label):
    if not ok:
        raise ValueError(label)


def stage(source, destination):
    raw = (source / 'overlay-15-v1.json').read_bytes()
    require(hashlib.sha256(raw).hexdigest() == MANIFEST, 'Wrong manifest')
    pins = json.loads(Path(__file__).with_name('images.json').read_text())
    tasks = json.loads(raw)['tasks']
    destination.mkdir(mode=0o700, parents=True, exist_ok=False)
    for item in tasks:
        src = source / item['path']
        require(Task(src).checksum == item['checksum'], item['id'])
        dest = destination / 'tasks' / item['id']
        shutil.copytree(src, dest)
        path = dest / 'task.toml'
        text = path.read_text()
        image = tomllib.loads(text)['environment']['docker_image']
        if image in pins:
            text = text.replace(f'"{image}"', f'"{image}@{pins[image]}"')
        if item['suite'] == 'swe-atlas-qna':
            text = 'artifacts = ["/logs/agent/answer.txt"]\n' + text.replace(
                '[verifier]\n', '[verifier]\nenvironment_mode = "separate"\n')
            text = re.sub(r'(?m)^EVAL_API_KEY = .*$', 'EVAL_API_KEY = "${HARBOR_JUDGE_KEY}"', text)
            text = re.sub(r'(?m)^EVAL_BASE_URL = .*$', 'EVAL_BASE_URL = "${HARBOR_JUDGE_URL}"', text)
            text = re.sub(r'(?m)^EVAL_MODEL = .*$', 'EVAL_MODEL = "${HARBOR_JUDGE_MODEL}"', text)
        path.write_text(text)
        config = tomllib.loads(text)
        require(config['verifier']['environment_mode'] == 'separate', 'Shared verifier')
        for env in [config['environment'], config['verifier'].get('environment', {})]:
            if 'docker_image' in env:
                require(re.search(r'@sha256:[0-9a-f]{64}$', env['docker_image']), 'Unpinned image')
        require(all(p.read_bytes() == (dest / p.relative_to(src)).read_bytes()
                    for p in src.rglob('*') if p.is_file() and p != src / 'task.toml'), 'Source drift')
        item['staged_checksum'] = Task(dest).checksum
        item['path'] = str(dest.relative_to(destination))
    (destination / 'lock.json').write_text(json.dumps(tasks, indent=2))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('source', type=Path)
    parser.add_argument('destination', type=Path)
    args = parser.parse_args()
    stage(args.source, args.destination)
