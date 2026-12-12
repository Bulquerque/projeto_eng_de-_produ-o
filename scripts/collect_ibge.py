"""Snapshot auditável das consultas públicas de jan/2017 a out/2026 do handoff."""

import argparse
import hashlib
import json
import math
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
SNAPSHOT = ROOT / 'data/uncertainty/ibge'
BASE = 'https://servicodados.ibge.gov.br/api/v3/agregados'
UF = 'N3[11,12,13,14,15,16,17,21,22,23,24,25,26,27,28,29,31,32,33,35,41,42,43,50,51,52,53]'
MONTHS = [f'{2017 + i // 12}{1 + i % 12:02}' for i in range(118)]
QUERIES = [
    ('varejo_uf', 8880, '7169|7170', 'N1[1]|' + UF, '11046[56734]'),
    (
        'varejo_setores_br',
        8882,
        '7169|7170',
        'N1[1]',
        '11046[56734]|85[90671,90672,103154,90673,2759,31555,31556,103155,103156,103157,103158]',
    ),
    ('varejo_setores_uf', 8882, '7169|7170', UF, '11046[56734]|85[90672,103154,103155]'),
    ('industria_br', 8888, '12606|12607', 'N1[1]', '544[129314,129316,129317,129318,56689,129330]'),
    ('industria_consumo', 8889, '12606', 'N1[1]', '25[40553,40554,56691,40561]'),
    ('industria_cosmeticos_especifica', 8885, '12606', 'N1[1]', '542[129218,129219,129220,129221]'),
]


def urls():
    for tag, table, variables, locations, classification in QUERIES:
        query = urlencode({'localidades': locations, 'classificacao': classification})
        yield tag, f'{BASE}/{table}/periodos/201701-202610/variaveis/{variables}?{query}'
    for table in sorted({item[1] for item in QUERIES}):
        yield f'metadados_{table}', f'{BASE}/{table}/metadados'


def download(url):
    for retry in range(4):
        try:
            with urlopen(
                Request(url, headers={'Accept': 'application/json', 'User-Agent': 'Visagio-TCC/1.0'}), timeout=90
            ) as response:
                raw = response.read()
                json.loads(raw)
                return raw
        except (OSError, ValueError):
            if retry == 3:
                raise
            time.sleep(2**retry)


def number(value):
    try:
        parsed = float(value)
    except (ValueError, TypeError):
        return None
    return parsed if math.isfinite(parsed) else None


def series(data):
    for variable in data:
        for result in variable['resultados']:
            categories = tuple(next(iter(c['categoria'])) for c in result['classificacoes'])
            for row in result['series']:
                key = (variable['id'], categories, row['localidade']['id'])
                values = row['serie']
                if set(values) != set(MONTHS):
                    raise ValueError(f'Grade mensal incompleta ou diferente da solicitada em {key}')
                yield key, [number(values[month]) for month in MONTHS]


def summary(data):
    valid = missing = complete = 0
    seen = set()
    for key, values in series(data):
        if key in seen:
            raise ValueError(f'Série duplicada {key}')
        seen.add(key)
        count = values.count(None)
        valid += len(values) - count
        missing += count
        complete += count == 0
    if not seen:
        raise ValueError('Consulta sem séries.')
    return dict(valid=valid, missing=missing, complete=complete, series=len(seen))


def collect(directory):
    directory.mkdir(parents=True, exist_ok=False)
    manifest = {}
    for tag, url in urls():
        raw = download(url)
        entry = dict(
            url=url,
            retrieved_utc=datetime.now(timezone.utc).isoformat(timespec='seconds'),
            sha256=hashlib.sha256(raw).hexdigest(),
        )
        data = json.loads(raw)
        if tag.startswith('metadados_'):
            if str(data['id']) != tag.split('_')[1]:
                raise ValueError(f'Tabela divergente em {tag}')
        else:
            entry.update(summary(data))
        (directory / f'{tag}.json').write_bytes(raw)
        manifest[tag] = entry
        print(tag, entry.get('valid', 'metadados'), flush=True)
    (directory / 'manifest.json').write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + '\n', encoding='utf8')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, default=SNAPSHOT, help='Novo diretório para preservar a coleta anterior')
    collect(parser.parse_args().output)
