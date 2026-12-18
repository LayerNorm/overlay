import tempfile
import unittest
from pathlib import Path

from budget_proxy import Budget, cost_micros, read_ledger
from report import report
from suite import jobs, job_name, run_harbor, gateway_address
from unittest.mock import patch


class BenchmarkTests(unittest.TestCase):
    def test_harbor_invocation(self):
        for value in ("--flag", "https://invalid", "8.8.8.8", "169.254.169.254"):
            with self.assertRaises(ValueError):
                gateway_address(value)
        with patch("suite.subprocess.run") as run:
            with self.assertRaises(ValueError):
                run_harbor(["other", "run"], {}, None)
            run.assert_not_called()
            for _, job in jobs(Path("output with spaces"), "172.17.0.1"):
                run_harbor(job, {}, None)
                self.assertEqual(run.call_args.args[0], job)
                self.assertFalse(run.call_args.kwargs["shell"])

    def test_reserve_before_generation_and_account_for_unsettled_spend(self):
        with tempfile.TemporaryDirectory() as tmp:
            ledger = Path(tmp) / "usage.jsonl"
            b = Budget(1, ledger)
            key = {"clientRequestId": "test", "job": "test"}
            reserved, _ = b.reserve(800000, 10, 1000, lane="overlay", attribution=key)
            self.assertIsNone(b.reserve(300000, 10, 1000))
            self.assertEqual(read_ledger(ledger)[0]["costMicros"], reserved)
            self.assertIsNone(Budget(1, ledger).reserve(300000, 10, 1000))
            b.settle("overlay", None, True, reserved, attribution=key)
            self.assertEqual(len(read_ledger(ledger)), 1)
            self.assertTrue(read_ledger(ledger)[0]["uncertain"])

    def test_prices_and_grading(self):
        usage = dict(input_tokens=100, output_tokens=4, input_tokens_details=dict(cached_tokens=70, cache_write_tokens=10))
        self.assertEqual(cost_micros(usage), 112)
        names = [job_name(job) for _, job in jobs(Path("."), "localhost")]
        self.assertEqual(len(set(names)), 10)
        rows = {job: dict(bundle="a", model="sol", effort="medium", valid=True, error=None, exit=0, reward=int(i % 2 == 0))
                for i, job in enumerate(names)}
        ledger = [dict(job=job, lane="overlay", usage=usage, costMicros=112) for job in names]
        ledger.append(dict(job=names[-1], lane="judge", usage=usage, costMicros=112))
        result = report(rows, ledger)
        self.assertEqual(result["graded"], 10)
        self.assertEqual(result["successes"], 5)
        self.assertEqual(result["costPerSuccessMicros"], 224)
        self.assertEqual(result["totals"]["overlay"]["cached"], 700)
        rows[names[0]]["error"] = "timeout"
        self.assertEqual(report(rows, ledger)["graded"], 9)
        rows[names[0]]["bundle"] = "other"
        with self.assertRaises(ValueError):
            report(rows, ledger)
