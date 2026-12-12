"""Regressão pública, sem rede, de fontes IBGE e perfis do simulador."""

import json
import math
import statistics
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))

import calibrate_demand as cal  # noqa: E402
import collect_ibge as ibge  # noqa: E402


class CalibrationTests(unittest.TestCase):
    def test_sources_and_missing_cells(self):
        data = cal.load_snapshot()
        all_rows = [values for rows in data.values() for values in rows.values()]
        self.assertEqual(sum(len(x) for x in all_rows), 30680)
        self.assertEqual(sum(x.count(None) for x in all_rows), 15104)
        self.assertEqual(sum(None not in x for x in all_rows), 132)
        self.assertEqual(ibge.number('0'), 0)
        for missing in (None, '-', '...', 'NaN', 'inf'):
            self.assertIsNone(ibge.number(missing))
        for invalid in (None, 0, -1, float('nan')):
            with self.assertRaises(ValueError):
                cal.decompose([invalid] + [100] * 117, cal.TRAIN)

    def test_slope_seasonality_and_holdout_isolation(self):
        seasonal = [(i + 1) / 6.5 for i in range(12)]
        x = [100 * math.exp(0.002 * t) * seasonal[t % 12] for t in range(118)]
        factors, residuals, slope = cal.decompose(x, cal.TRAIN)
        self.assertAlmostEqual(slope, 0.002)
        for expected, actual in zip(seasonal, factors, strict=True):
            self.assertAlmostEqual(expected, actual)
        self.assertTrue(all(math.isclose(v, 1) for v in residuals))
        x = cal.load_snapshot()['varejo_uf']['7169', '56734', '1']
        before, report = cal.fit_profile(x)
        after, other = cal.fit_profile(x[:96] + [v * 2 for v in x[96:]])
        self.assertEqual(before, after)
        self.assertEqual(report['training'], other['training'])
        self.assertNotEqual(report['test'], other['test'])
        self.assertNotEqual(report['validation'], other['validation'])
        self.assertEqual(report['test']['M1']['n'], 10)
        self.assertEqual(report['validation']['M1']['n'], 12)
        self.assertEqual(report['training']['M1']['n'], 36)

    def test_estimators(self):
        xs = [cal.inverse((i + 0.5) / 1000, 0.8, 0.9, 1.3) for i in range(1000)]
        fit = cal.fit_quantiles(xs)
        for key, expected in zip('amb', (0.8, 0.9, 1.3), strict=True):
            self.assertAlmostEqual(fit[key], expected, delta=0.002)
        self.assertAlmostEqual(sum(fit.values()), 3)
        m1 = cal.m1(xs)
        self.assertAlmostEqual(m1['b'] - 1, math.sqrt(6) * statistics.stdev(xs) / statistics.mean(xs))
        self.assertAlmostEqual(1 - m1['a'], m1['b'] - 1)
        with self.assertRaises(ValueError):
            cal.m1([0.001, 0.001, 3])
        metric = cal.evaluate([1, 1], 0.5, 1, 1.5)
        self.assertEqual(metric['outside'], 0)
        self.assertAlmostEqual(metric['variance_error'], 0.25 / 6)
        # Para uma observação na moda simétrica, CRPS = 2×int_0^w [(t/w)^2/2]^2 dt = w/10.
        self.assertAlmostEqual(metric['crps'], 0.05, delta=0.000001)
        self.assertEqual(cal.evaluate([0.4, 1.6], 0.5, 1, 1.5)['outside'], 2)

    def test_generated_files(self):
        outputs = cal.render()
        for path, content in outputs.items():
            self.assertEqual(
                path.read_text(encoding='utf8'), content, f'Regerar {path} com scripts/calibrate_demand.py'
            )
        catalog = json.loads(outputs[cal.OUT / 'profiles.json'])
        self.assertEqual(set(catalog['empresa1']['byUF']), set(cal.UF_CODES.values()))
        self.assertAlmostEqual(catalog['empresa1']['rho'], 0.287552382)
        self.assertIsNone(catalog['empresa2']['rho'])
        for company in catalog.values():
            for profile in [company, *company['alternatives'], *company.get('byUF', {}).values()]:
                self.assertAlmostEqual(statistics.mean(profile['seasonal']), 1)
                self.assertEqual(len(profile['seasonal']), 12)
                self.assertGreater(min(profile['seasonal']), 0)
                self.assertLess(abs(profile['temporalRho']), 1)
                t = profile['profiles']
                self.assertLessEqual(t['low']['b'], t['moderate']['b'])
                self.assertLessEqual(t['moderate']['b'], t['high']['b'])
                self.assertGreaterEqual(t['M3']['b'], profile['b'])
                for model in [profile, *t.values()]:
                    self.assertTrue(0 <= model['a'] < model['m'] < model['b'])
                    self.assertAlmostEqual(sum(model[k] for k in 'amb'), 3)


if __name__ == '__main__':
    unittest.main()
