"""Publica somente resíduos das proxies públicas, fora da janela de ajuste."""

import argparse
import json

from calibrate_demand import MODULE, PROXIES, TEST, TRAIN, UF_CODES, decompose, load_snapshot


def render():
    inputs = load_snapshot()
    data = {}
    for tag, table, var, category, _ in PROXIES.values():
        areas = {'1': 'BR', **(UF_CODES if tag == 'varejo_uf' else {})}
        samples = {}
        for code, area in areas.items():
            _, residuals, _ = decompose(inputs[tag][var, category, code], TRAIN)
            samples[area] = [round(x, 10) for x in residuals[TEST]]
        data[f'IBGE {table}/{var}/{category}'] = samples
    return '// prettier-ignore\nexport const HOLDOUT = ' + json.dumps(data, indent=2) + ';\n'


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--check', action='store_true')
    target = MODULE.with_name('demand-holdout.js')
    if parser.parse_args().check:
        if target.read_text() != render():
            raise ValueError('Amostra de teste divergente.')
    else:
        target.write_text(render())
