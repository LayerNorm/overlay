"""Harbor owns the container. The host TypeScript process owns the agent loop."""
import asyncio
import json
import os
import tempfile
from pathlib import Path

from harbor.agents.base import BaseAgent

ROOT = Path(__file__).resolve().parents[2]


class OverlayAgent(BaseAgent):
    @staticmethod
    def name():
        return 'overlay-typescript'

    def version(self):
        return '1'

    async def setup(self, environment):
        pass

    async def run(self, instruction, environment, context):
        offline = os.getenv('OVERLAY_TRIAL_MODE', 'offline') == 'offline'
        env = {'PATH': os.environ['PATH'], 'HOME': os.environ['HOME']}
        scored = os.getenv('OVERLAY_TRIAL_MODE') == 'baseline'
        pending = []
        if scored:
            from budget import Ledger
            ledger = Ledger(os.environ['OVERLAY_LEDGER'])
            trial_id = os.environ['OVERLAY_TRIAL_ID']
        if not offline:
            if not scored and os.environ['OVERLAY_TRIAL_MODE'] != 'sol':
                raise ValueError('Unknown mode')
            env['BENCHMARK_OPENAI_API_KEY'] = os.environ['BENCHMARK_OPENAI_API_KEY']
        context.n_input_tokens = context.n_output_tokens = context.n_cache_tokens = 0
        turns = requests = 0
        context.cost_usd = 0.0
        completed = False
        errors = []
        log = self.logs_dir / 'metrics.jsonl'

        async def handle(reader, writer):
            nonlocal turns, completed, requests
            try:
                msg = json.loads(await reader.readline())
                kind = msg['type']
                reply = True
                if kind == 'start':
                    reply = dict(goal=instruction, offline=offline, scored=scored)
                elif kind == 'exec':
                    args = msg['input']
                    out = await environment.exec(command=args['command'], cwd=args.get('cwd'), timeout_sec=60)
                    reply = dict(exitCode=out.return_code, stdout=(out.stdout or '')[:16000], stderr=(out.stderr or '')[:4000])
                    msg = dict(type=kind, exitCode=out.return_code)
                elif kind == 'dispatch':
                    turns += 1
                    if turns > 120:
                        raise RuntimeError('Trial turn cap exceeded')
                elif kind == 'request':
                    requests += 1
                    if offline or requests > (120 if scored else 4):
                        raise RuntimeError('Request cap exceeded')
                    if scored:
                        # Reserve before the HTTP send. Unreceipted attempts stay charged.
                        pending.append(ledger.reserve(trial_id, 'agent', 600_000))
                elif kind == 'usage':
                    usage = msg['receipt']
                    if scored:
                        usage['costMicros'] = ledger.settle(pending.pop(), usage['inputTokens'],
                                                           usage['cacheReadTokens'], usage['outputTokens'])
                    context.cost_usd += usage['costMicros'] / 1_000_000
                    context.n_input_tokens += usage['inputTokens']
                    context.n_output_tokens += usage['outputTokens']
                    context.n_cache_tokens += usage['cacheReadTokens']
                elif kind == 'end':
                    completed = msg['status'] == 'completed'
                else:
                    raise ValueError('Unknown bridge method')
                with log.open('a') as stream:
                    print(json.dumps(msg), file=stream)
                writer.write(json.dumps(reply).encode())
                await writer.drain()
            except Exception as exc:
                errors.append(exc)
            finally:
                writer.close()

        with tempfile.TemporaryDirectory() as tmp:
            env['HARBOR_SOCKET'] = str(Path(tmp) / 'agent.sock')
            async with await asyncio.start_unix_server(handle, env['HARBOR_SOCKET'], limit=1048576):
                with (self.logs_dir / 'runner.log').open('w') as output:
                    child = await asyncio.create_subprocess_exec(
                        'node', 'node_modules/vitest/vitest.mjs', 'run', '--config', 'scripts/harbor/vitest.config.mts',
                        cwd=ROOT, env=env, stdout=output, stderr=output, start_new_session=True)
                    try:
                        code = await child.wait()
                    finally:
                        if child.returncode is None:
                            import signal
                            os.killpg(child.pid, signal.SIGKILL)
                            await child.wait()
        if errors:
            raise errors[0]
        if code or not completed or not context.n_input_tokens:
            raise RuntimeError('Trial failed; inspect runner.log and metrics.jsonl')
