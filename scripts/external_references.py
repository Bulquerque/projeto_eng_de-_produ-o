"""Ancora cenários anuais em séries abertas. Não estima coeficientes das empresas."""

import argparse
import calendar
import csv
import hashlib
import io
import json
import statistics
import urllib.request
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'data/uncertainty/externas'
URLS = {
    'anp': 'https://www.gov.br/anp/pt-br/assuntos/precos-e-defesa-da-concorrencia/precos/precos-revenda-e-de-distribuicao-combustiveis/shlp/mensal/mensal-brasil-desde-jan2013.xlsx',
    'bcb': 'https://www.bcb.gov.br/api/servico/sitebcb/historicotaxasjuros',
}
YEARS = range(2021, 2026)


def collect():
    import openpyxl

    raw = {k: urllib.request.urlopen(v, timeout=60).read() for k, v in URLS.items()}
    sheet = openpyxl.load_workbook(io.BytesIO(raw['anp']), read_only=True, data_only=True).active
    diesel = {}
    for row in sheet.values:
        if row[1] == 'OLEO DIESEL S10' and row[0].year in YEARS:
            key = row[0].strftime('%Y%m')
            if key in diesel or row[3] != 'R$/l' or row[4] <= 0:
                raise ValueError('Série de diesel inválida')
            diesel[key] = row[4]
    rates = json.loads(raw['bcb'])['conteudo']
    rows = []
    for year in YEARS:
        for m in range(1, 13):
            end = date(year, m, calendar.monthrange(year, m)[1])
            active = [
                r
                for r in rates
                if (r['DataInicioVigencia'] or '9999')[:10] <= end.isoformat() <= (r['DataFimVigencia'] or '9999')[:10]
            ]
            if len(active) != 1:
                raise ValueError(f'Vigência do Copom ambígua em {end}')
            key = end.strftime('%Y%m')
            rows.append([key, diesel[key], active[0]['MetaSelic'], int(active[0]['NumeroReuniaoCopom'])])
    OUT.mkdir(exist_ok=True, parents=True)
    with (OUT / 'mensal.csv').open('w', newline='') as f:
        w = csv.writer(f, lineterminator='\n')
        w.writerow(['mes', 'diesel_s10_brl_l', 'meta_selic_pct_aa_fim_mes', 'copom'])
        w.writerows(rows)
    manifest = {k: {'url': v, 'sha256': hashlib.sha256(raw[k]).hexdigest()} for k, v in URLS.items()}
    manifest['mensal_sha256'] = hashlib.sha256((OUT / 'mensal.csv').read_bytes()).hexdigest()
    (OUT / 'fontes.json').write_text(json.dumps(manifest, indent=2) + '\n')


def scenarios():
    source = OUT / 'mensal.csv'
    if (
        hashlib.sha256(source.read_bytes()).hexdigest()
        != json.loads((OUT / 'fontes.json').read_text())['mensal_sha256']
    ):
        raise ValueError('Série alterada')
    with source.open() as f:
        monthly = list(csv.DictReader(f))
    with (OUT.parent / 'series_centrais.csv').open(encoding='utf-8-sig') as f:
        ibge = {r['mes']: r for r in csv.DictReader(f)}
    if [r['mes'] for r in monthly] != [f'{year}{m:02d}' for year in YEARS for m in range(1, 13)]:
        raise ValueError('Calendário incompleto')
    data = []
    for year in YEARS:
        block = [r for r in monthly if r['mes'].startswith(str(year))]
        row = {'year': year}
        for field in ['diesel_s10_brl_l', 'meta_selic_pct_aa_fim_mes', 'varejo_geral', 'industria_cosmeticos_higiene']:
            row[field] = statistics.mean(float(r[field] if field in r else ibge[r['mes']][field]) for r in block)
        if data:
            row['changes'] = {
                k: (v - data[-1][k]) / 100 if k.startswith('meta_selic') else v / data[-1][k] - 1
                for k, v in row.items()
                if k != 'year'
            }
        data.append(row)
    return json.dumps(data, indent=2) + '\n'


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--refresh', action='store_true')
    args = parser.parse_args()
    output = OUT / 'choques.json'
    if args.refresh:
        collect()
        output.write_text(scenarios())
    elif scenarios() != output.read_text():
        raise ValueError('Choques divergentes')
    print('60 meses e quatro variações anuais verificadas.')
    module = ROOT / 'assets/js/app/services/paired-series.js'
    expected = (
        '// prettier-ignore\nexport const SERIES = ' + json.dumps(json.loads(output.read_text()), indent=2) + ';\n'
    )
    if args.refresh:
        module.write_text(expected)
    elif module.read_text() != expected:
        raise ValueError('Séries do painel divergentes')
