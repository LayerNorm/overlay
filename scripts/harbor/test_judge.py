from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock
from judge import SolJudge


class JudgeTest(TestCase):
    def test_translation(self):
        ledger = Mock()
        client = Mock(max_retries=0)
        client.chat.completions.create.return_value = SimpleNamespace(
            model='gpt-6.2-sol', usage=SimpleNamespace(prompt_tokens=970,
                completion_tokens=62, prompt_tokens_details=None))
        messages = [dict(role='system', content='Judge'), dict(role='user', content='Example')]
        judge = SolJudge(client, ledger, 'trial')
        judge.create(model='gpt-6.2-sol', messages=messages, max_tokens=2048)
        client.chat.completions.create.assert_called_once_with(
            model='gpt-6.2-sol', messages=messages, max_completion_tokens=2048)
        ledger.settle.assert_called_once_with(ledger.reserve.return_value, 970, 0, 62)
        ledger.reserve.side_effect = RuntimeError('limit')
        with self.assertRaises(RuntimeError):
            judge.create(model='gpt-6.2-sol', messages=messages, max_tokens=2048)
        self.assertEqual(client.chat.completions.create.call_count, 1)
