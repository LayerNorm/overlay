import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from budget import Ledger, TRIAL_LIMIT, cost


class BudgetTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.db = Ledger(Path(tmp.name) / 'ledger.db')

    def test_parallel_global_cap(self):
        def attempt(i):
            try:
                self.db.reserve(str(i), 'agent', TRIAL_LIMIT)
                return True
            except RuntimeError:
                return False
        with ThreadPoolExecutor(4) as pool:
            self.assertEqual(sum(pool.map(attempt, range(36))), 30)

    def test_joint_cap_and_replay(self):
        key = self.db.reserve('t', 'agent', TRIAL_LIMIT)
        with self.assertRaises(RuntimeError):
            self.db.reserve('t', 'judge', 1)
        self.assertEqual(self.db.settle(key, 970, 0, 62), 2560)
        with self.assertRaises(RuntimeError):
            self.db.settle(key, 1, 0, 0)
        self.db.reserve('t', 'judge', TRIAL_LIMIT - 2560)

    def test_cache_and_unknown_usage(self):
        self.assertEqual(cost(10, 8, 1), 15)
        with self.assertRaises(ValueError):
            cost(0, 0, 0)
        key = self.db.reserve('t', 'agent', 1)
        with self.assertRaises(RuntimeError):
            self.db.settle(key, 5, 0, 1)
        with self.assertRaises(RuntimeError):
            self.db.reserve('t', 'agent', TRIAL_LIMIT)
