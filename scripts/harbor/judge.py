"""Host-side Chat Completions transport. Never forward grader credentials."""
import json


class SolJudge:
    def __init__(self, client, ledger, trial):
        self.client = client  # OpenAI configured with max_retries=0
        self.ledger = ledger
        self.trial = trial

    def create(self, *, model, messages, max_tokens):
        if model != 'gpt-6.2-sol' or max_tokens != 2048 or self.client.max_retries != 0:
            raise ValueError('Unexpected judge profile')
        if (len(messages) != 2 or [m['role'] for m in messages] != ['system', 'user']
                or any(set(m) != {'role', 'content'} or not isinstance(m['content'], str) for m in messages)):
            raise ValueError('Expected two text messages')
        size = len(json.dumps(messages, ensure_ascii=False).encode())
        if size > 128000:
            raise ValueError('Oversized judge request')
        key = self.ledger.reserve(self.trial, 'judge', 2 * size + 30000)
        response = self.client.chat.completions.create(
            model=model, messages=messages, max_completion_tokens=max_tokens)
        if response.model != model:
            raise ValueError('Unexpected judge model')
        usage = response.usage
        self.ledger.settle(key, usage.prompt_tokens,
                           getattr(usage.prompt_tokens_details, 'cached_tokens', 0) or 0,
                           usage.completion_tokens)
        return response
