"""Reconcile synthetic examples against an independent decimal ledger, without network or business data."""
from decimal import Decimal, ROUND_HALF_UP
from collections import defaultdict
from pathlib import Path
import json
import subprocess

ROOT = Path(__file__).resolve().parents[1]
FIELDS = ('netCents', 'vatCents', 'grossCents', 'informativeVatCents')


def ledger(data):
    if data['jurisdiction'] != 'SI':
        return dict(zip(FIELDS, (None, 0, None, 0))), []
    groups = defaultdict(int)
    for line in data.get('lines', [data]):
        groups[(line['regime'], line['rateBps'])] += line['netCents']
    rows = []
    for (regime, rate), net in sorted(groups.items()):
        tax = int((Decimal(net) * rate / 10000).quantize(Decimal(1), rounding=ROUND_HALF_UP))
        billed, memo = (0, tax) if regime == 'REVERSE_CHARGE_76A' else (tax, 0)
        rows.append(dict(regime=regime, rateBps=rate, netCents=net, vatCents=billed,
                         grossCents=net+billed, informativeVatCents=memo))
    return {key: sum(row[key] for row in rows) for key in FIELDS}, rows


def reconcile():
    examples = json.loads((ROOT/'server/legal/examples.json').read_text(encoding='utf-8'))
    actual = json.loads(subprocess.check_output(['node', '-e', """
    const {evaluateTaxRule}=require('./server/legal/engine');
    const examples=require('./server/legal/examples.json');
    process.stdout.write(JSON.stringify(examples.map(e=>evaluateTaxRule(e.input))));
    """], cwd=ROOT, text=True))
    if not examples or len(examples) != len(actual):
        raise SystemExit('Manjkajo rezultati.')
    for example, result in zip(examples, actual):
        totals, rows = ledger(example['input'])
        for source, values in [('examples', example['expected']), ('engine', result)]:
            if totals != {key: values[key] for key in FIELDS} or rows != values['buckets']:
                raise SystemExit(f"{example['id']} ({source}) odstopa od neodvisnega izračuna.")
    print(f'{len(examples)}/{len(examples)} primerov se ujema po skupinah in skupaj. Računovodski pregled ostaja odprt.')


if __name__ == '__main__':
    reconcile()
