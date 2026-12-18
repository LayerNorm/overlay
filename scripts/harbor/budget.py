"""One host-local SQLite file per baseline. All amounts are USD micros."""
from contextlib import closing
import sqlite3
from uuid import uuid4

# Reserve 10 USD for compute and preflight; failed/ambiguous calls retain holds.
INFERENCE_LIMIT = 90_000_000
TRIAL_LIMIT = 3_000_000


def cost(inputs, cached, outputs):
    if not all(type(n) is int for n in (inputs, cached, outputs)) or not (0 <= cached <= inputs and inputs > 0 and outputs >= 0):
        raise ValueError('Invalid usage')
    # Standard text pricing; round up, including extended context.
    if inputs > 272000:
        return 4 * (inputs - cached) + (cached + 4) // 5 + 15 * outputs
    return 2 * (inputs - cached) + (cached + 9) // 10 + 10 * outputs


class Ledger:
    def __init__(self, path):
        self.path = path
        with closing(sqlite3.connect(path)) as db:
            db.execute('CREATE TABLE IF NOT EXISTS charges (id TEXT PRIMARY KEY, trial TEXT NOT NULL, '
                       'kind TEXT NOT NULL, micros INTEGER NOT NULL, settled INTEGER NOT NULL)')

    def reserve(self, trial, kind, maximum):
        if not trial or kind not in ('agent', 'judge') or type(maximum) is not int or maximum <= 0:
            raise ValueError('Invalid reservation')
        key = uuid4().hex
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute('BEGIN IMMEDIATE')
            total, task = db.execute('SELECT SUM(micros), SUM(CASE WHEN trial=? THEN micros ELSE 0 END) FROM charges', (trial,)).fetchone()
            if (total or 0) + maximum > INFERENCE_LIMIT or (task or 0) + maximum > TRIAL_LIMIT:
                raise RuntimeError('Baseline budget exhausted')
            db.execute('INSERT INTO charges VALUES (?,?,?,?,0)', (key, trial, kind, maximum))
        return key

    def settle(self, key, inputs, cached, outputs):
        actual = cost(inputs, cached, outputs)
        with closing(sqlite3.connect(self.path)) as db, db:
            changed = db.execute('UPDATE charges SET micros=?, settled=1 WHERE id=? AND settled=0 AND micros>=?',
                                 (actual, key, actual)).rowcount
            if changed != 1:
                raise RuntimeError('Missing, duplicate or insufficient reservation')
        return actual
