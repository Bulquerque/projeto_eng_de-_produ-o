"""Calibração offline de cenários triangulares, sem ler nenhuma base empresarial."""

import argparse
import csv
import hashlib
import io
import itertools
import json
import math
import random
import statistics as stats
import subprocess

from collect_ibge import MONTHS, ROOT, SNAPSHOT, UF, series, summary, urls

OUT = SNAPSHOT.parent
MODULE = ROOT / 'assets/js/phase3/demand-profiles.js'
HANDOFF_SHA256 = '811950832a3bb9fd15997c2d0ab6e87316bb30bebad79066fe0e9519e152b1b1'
UF_CODES = dict(
    zip(
        UF[3:-1].split(','),
        'RO AC AM RR PA AP TO MA PI CE RN PB PE AL SE BA MG ES RJ SP PR SC RS MS MT GO DF'.split(),
        strict=True,
    )
)
# Treino em 2022-24. Validação intermediária e teste final não entram em nenhum ajuste.
TRAIN = slice(60, 96)
VALIDATION = slice(96, 108)
TEST = slice(108, 118)
HISTORY = slice(0, 36)
STRESS = slice(36, 60)
SEED = 20261211
REPS = 2000
PROXIES = {
    'varejo_geral': ('varejo_uf', '8880', '7169', '56734', 'PMC · Varejo geral'),
    'supermercados_alimentos_bebidas': (
        'varejo_setores_br',
        '8882',
        '7169',
        '90672',
        'PMC · Supermercados, alimentos, bebidas e fumo',
    ),
    'industria_cosmeticos_higiene': (
        'industria_cosmeticos_especifica',
        '8885',
        '12606',
        '129221',
        'PIM-PF · Cosméticos, perfumaria e higiene pessoal',
    ),
    'varejo_farmacia_cosmeticos': (
        'varejo_setores_br',
        '8882',
        '7169',
        '103155',
        'PMC · Farmácia, perfumaria e cosméticos',
    ),
}


def load_snapshot():
    manifest = json.loads((SNAPSHOT / 'manifest.json').read_bytes())
    inputs = {}
    for name, url in urls():
        entry = manifest[name]
        raw = (SNAPSHOT / f'{name}.json').read_bytes()
        if entry['url'] != url or entry['sha256'] != hashlib.sha256(raw).hexdigest():
            raise ValueError(f'Assinatura ou fonte divergente em {name}')
        data = json.loads(raw)
        if name.startswith('metadados'):
            continue
        for key, value in summary(data).items():
            if entry[key] != value:
                raise ValueError(f'Contagem incorreta em {name}/{key}')
        inputs[name] = {(v, c[-1], loc): values for (v, c, loc), values in series(data)}
    handoff = (OUT / 'series_centrais.csv').read_bytes()
    if hashlib.sha256(handoff).hexdigest() != HANDOFF_SHA256:
        raise ValueError('CSV não corresponde ao manifesto do handoff')
    rows = list(csv.DictReader(io.StringIO(handoff.decode('utf-8-sig'))))
    if [r['mes'] for r in rows] != MONTHS:
        raise ValueError('Calendário divergente')
    for name, (tag, _, var, category, _) in PROXIES.items():
        if inputs[tag][var, category, '1'] != [float(r[name]) for r in rows]:
            raise ValueError(f'Divergência entre API e handoff em {name}. Conferir revisões do IBGE.')
    return inputs


def quantile(values, p):
    ordered = sorted(values)
    i = p * (len(ordered) - 1)
    lo = math.floor(i)
    return ordered[lo] + (i - lo) * (ordered[math.ceil(i)] - ordered[lo])


def decompose(values, training):
    """MQO em log com 12 interceptos mensais e tendência comum, sem espiar o futuro."""
    if any(v is None or not math.isfinite(v) or v <= 0 for v in values):
        raise ValueError('Índice mensal ausente, não positivo ou inválido')
    indices = range(training.start, training.stop)
    if len(indices) < 24 or training.start % 12 or training.stop % 12 or training.stop > len(values):
        raise ValueError('O ajuste requer pelo menos dois anos completos')
    log_values = list(map(math.log, values))
    centers = [stats.mean(indices[m::12]) for m in range(12)]
    deviations = [i - centers[i % 12] for i in indices]
    slope = math.fsum(t * log_values[i] for i, t in zip(indices, deviations, strict=True)) / sum(
        t * t for t in deviations
    )
    base = [math.exp(stats.mean(log_values[i] - slope * i for i in indices[m::12])) for m in range(12)]
    seasonal = [x / stats.mean(base) for x in base]
    raw = [v / (base[i % 12] * math.exp(slope * i)) for i, v in enumerate(values)]
    level = stats.mean(raw[training])
    return seasonal, [v / level for v in raw], slope


def triangular(a, m, b):
    if not 0 <= a < m < b or not all(math.isfinite(x) for x in (a, m, b)):
        raise ValueError(f'Triangular inviável {(a, m, b)}')
    return dict(a=a, m=m, b=b)


def symmetric(width):
    return triangular(1 - width, 1, 1 + width)


def inverse(p, a, m, b):
    if p < (m - a) / (b - a):
        return a + math.sqrt(p * (b - a) * (m - a))
    return b - math.sqrt((1 - p) * (b - a) * (b - m))


def fit_quantiles(train):
    """M2 ajusta forma e escala com média fixa em um, deixando a moda livre."""
    points = [0.05, 0.25, 0.5, 0.75, 0.95]
    targets = [quantile(train, p) - 1 for p in points]
    best_loss = math.inf
    best = None
    for j in range(1, 1000):
        shape = j / 1000
        center = (1 + shape) / 3
        offsets = [inverse(p, 0, shape, 1) - center for p in points]
        scale = sum(x * y for x, y in zip(targets, offsets, strict=True)) / sum(y * y for y in offsets)
        if not 0 < scale <= 1 / center:
            continue
        loss = sum((x - scale * y) ** 2 for x, y in zip(targets, offsets, strict=True))
        if loss < best_loss:
            best_loss = loss
            best = triangular(1 - scale * center, 1 + scale * (shape - center), 1 + scale * (1 - center))
    if not best:
        raise ValueError('Sem solução viável de ajuste por quantis')
    return best


def cv(values):
    return stats.stdev(values) / stats.mean(values)


def m1(values):
    return symmetric(math.sqrt(6) * cv(values))


def bootstrap(train, block, reps=REPS):
    rng = random.Random(SEED + block)
    n = len(train)
    draws = []
    for _ in range(reps):
        sample = []
        while len(sample) < n:
            start = rng.randrange(n)
            sample.extend(train[(start + j) % n] for j in range(block))
        x = sample[:n]
        avg = math.fsum(x) / n
        draws.append(math.sqrt(math.fsum((v - avg) ** 2 for v in x) / (n - 1)) / avg)
    return {f'p{p}': quantile(draws, p / 100) for p in (10, 50, 90)}


def evaluate(values, a, m, b):
    """CRPS por integração de 2×perda de quantil em 1.000 pontos médios."""
    left = inverse(0.05, a, m, b)
    right = inverse(0.95, a, m, b)
    crps = 0
    for i in range(1000):
        p = (i + 0.5) / 1000
        q = inverse(p, a, m, b)
        crps += sum((p - (x < q)) * (x - q) for x in values)
    variance = ((a - m) ** 2 + (a - b) ** 2 + (m - b) ** 2) / 36
    return dict(
        n=len(values),
        crps=2 * crps / (1000 * len(values)),
        coverage90=sum(left <= x <= right for x in values) / len(values),
        outside=sum(x < a or x > b for x in values),
        variance_error=variance - stats.variance(values),
        mean_error=(a + m + b) / 3 - stats.mean(values),
    )


def normal_scores(values):
    # Postos médios para empates. A transformação (r−0,5)/n evita infinitos.
    normal = stats.NormalDist()
    return [normal.inv_cdf((sum(y < x for y in values) + values.count(x) / 2) / len(values)) for x in values]


def regional(inputs, tag, var, category):
    if tag not in ('varejo_uf', 'varejo_setores_br'):
        return None, {}, None
    rows = inputs['varejo_uf' if tag == 'varejo_uf' else 'varejo_setores_uf']
    by_uf = {}
    scores = []
    regional_validation = {}
    for code, uf in UF_CODES.items():
        data = rows[var, category, code]
        if None in data:
            continue
        seasonal, residuals, _ = decompose(data, TRAIN)
        train = residuals[TRAIN]
        scores.append(normal_scores(train))
        if tag == 'varejo_uf':
            profile, report = fit_profile(data)
            by_uf[uf] = {**profile}
            regional_validation[uf] = report
        else:
            by_uf[uf] = {**m1(train), 'seasonal': seasonal}
    pairs = [stats.correlation(x, y) for x, y in itertools.combinations(scores, 2)]
    if not pairs:
        return None, by_uf, None
    # Projeção em matriz de equicorrelação PSD, adequada ao gerador de um fator comum.
    rho = max(0, min(1, stats.mean(pairs)))
    return (
        rho,
        by_uf,
        dict(
            ufs=list(by_uf),
            pairs=len(pairs),
            min=min(pairs),
            mean=stats.mean(pairs),
            max=max(pairs),
            by_uf=regional_validation,
        ),
    )


def fit_profile(values):
    seasonal, residuals, slope = decompose(values, TRAIN)
    _, historic, _ = decompose(values, HISTORY)
    train = residuals[TRAIN]
    z = normal_scores(train)
    bs = {str(block): bootstrap(train, block) for block in (3, 6, 12)}
    model = m1(train)
    width = max(model['b'] - 1, max(abs(x - 1) for x in train))
    alt = {'M2': fit_quantiles(train), 'M3': symmetric(width)}
    profiles = {
        name: symmetric(math.sqrt(6) * bs['6'][key])
        for name, key in zip(('low', 'moderate', 'high'), ('p10', 'p50', 'p90'), strict=True)
    }
    result = {
        **model,
        'seasonal': seasonal,
        'profiles': {**profiles, **alt},
        'temporalRho': stats.correlation(z[:-1], z[1:]),
    }
    details = dict(
        cv=cv(train),
        annual_trend=math.expm1(12 * slope),
        lag1=stats.correlation(train[:-1], train[1:]),
        bootstrap_cv=bs,
        historic_m1=m1(historic[HISTORY]),
        stress_against_historic_m1=evaluate(historic[STRESS], **m1(historic[HISTORY])),
    )
    for period, window in [('training', TRAIN), ('validation', VALIDATION), ('test', TEST)]:
        details[period] = {k: evaluate(residuals[window], **v) for k, v in {'M1': model, **alt, **profiles}.items()}
    return result, details


def rounded(obj):
    if isinstance(obj, dict):
        return {k: rounded(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [rounded(v) for v in obj]
    return round(obj, 10) if isinstance(obj, float) else obj


def validation_chart(data, profiles):
    """Gráfico vetorial dos dois diagnósticos nacionais. Sem dependência de plotagem."""
    parts = [
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1120 730" role="img" aria-labelledby="title desc">',
        '<title id="title">Validação das proxies nacionais do IBGE</title>',
        '<desc id="desc">Desvio mensal observado contra a tendência e a sazonalidade ajustadas em 2022–24, com faixa de 90% da triangular M1.</desc>',
        '<rect width="1120" height="730" fill="#fff"/>',
        '<g font-family="Arial, sans-serif" font-size="15" fill="#1c3147">',
        '<text x="42" y="46" font-weight="bold" font-size="26">As proxies nacionais ficaram abaixo da tendência em 2026</text>',
        '<text x="42" y="75">Desvio mensal em relação ao índice esperado com tendência e sazonalidade de 2022–2024.</text>',
        '<rect x="42" y="98" width="23" height="15" fill="#bee8dc"/>',
        '<text x="74" y="111">P5 a P95 de M1</text>',
        '<path d="M235 106h32" stroke="#527579" stroke-width="2" stroke-dasharray="5 4"/>',
        '<text x="276" y="111">Mínimo e máximo</text>',
        '<circle cx="475" cy="106" r="5" fill="#1c405f"/><text x="488" y="111">Índice observado</text>',
        '<circle cx="680" cy="106" r="5" fill="#c13924"/><text x="693" y="111">Fora do suporte</text>',
    ]
    for row, (name, bound) in enumerate([('varejo_geral', 0.05), ('industria_cosmeticos_higiene', 0.30)]):
        tag, _, var, category, label = PROXIES[name]
        _, residuals, _ = decompose(data[tag][var, category, '1'], TRAIN)
        model = profiles[name]
        tail = residuals[VALIDATION.start :]
        low = inverse(0.05, model['a'], 1, model['b'])
        high = inverse(0.95, model['a'], 1, model['b'])
        covered = sum(low <= x <= high for x in residuals[TEST])
        mid = 276 + row * 265
        support = 85 * (model['b'] - 1) / bound
        band = 85 * (high - 1) / bound
        parts.extend(
            [
                f'<text x="42" y="{mid - 110}" font-size="19" font-weight="bold">{label}</text>',
                f'<text x="1075" text-anchor="end" y="{mid - 110}" font-size="16">Cobertura em 2026 · {covered} de 10 meses</text>',
                f'<rect x="91" y="{mid - band:.2f}" width="990" height="{2 * band:.2f}" fill="#d1f0e8"/>',
                f'<path d="M91 {mid - support:.2f}h990M91 {mid + support:.2f}h990" stroke="#527579" stroke-width="1.6" stroke-dasharray="5 4"/>',
                f'<path d="M631 {mid - 85}v170" stroke="#7c939e" stroke-width="1.4"/>',
            ]
        )
        for y in (-85, 0, 85):
            parts.extend(
                [
                    f'<path d="M91 {mid + y}h990" stroke="#a0b3bf"/>',
                    f'<text x="76" y="{mid + y + 5}" text-anchor="end">{-y * bound / 85:.0%}</text>',
                ]
            )
        points = [(113 + 45 * i, mid - 85 * (v - 1) / bound) for i, v in enumerate(tail)]
        coords = ' '.join(f'{x},{y:.2f}' for x, y in points)
        parts.append(f'<polyline points="{coords}" fill="none" stroke="#1c405f" stroke-width="2.4"/>')
        for i, ((x, y), value) in enumerate(zip(points, tail, strict=True)):
            color = '#1c405f' if model['a'] <= value <= model['b'] else '#c13924'
            parts.append(f'<circle cx="{x}" cy="{y:.2f}" r="5" fill="{color}" stroke="#fff" stroke-width="1.2"/>')
            if i % 3 == 0:
                month = ['jan', 'abr', 'jul', 'out'][(i % 12) // 3]
                parts.append(f'<text x="{x}" y="{mid + 111}" text-anchor="middle">{month}/{25 + i // 12}</text>')
    parts.extend(
        [
            '<text x="42" y="692" fill="#4b6377">Fonte IBGE · PMC 8880 e PIM-PF 8885. Validação em 2025 e teste de janeiro a outubro de 2026.</text>',
            '<text x="42" y="714" fill="#4b6377">O gráfico avalia índices setoriais. As escalas verticais diferem e os pontos não representam vendas das empresas.</text>',
            '</g></svg>',
        ]
    )
    return '\n'.join(parts) + '\n'


def render():
    data = load_snapshot()
    profiles = {}
    details = {}
    table = io.StringIO()
    writer = csv.writer(table, lineterminator='\n')
    writer.writerow(['proxy', 'local', 'model', 'a', 'm', 'b'])
    for name, (tag, table_id, var, category, label) in PROXIES.items():
        result, report = fit_profile(data[tag][var, category, '1'])
        rho, regional_models, regional_report = regional(data, tag, var, category)
        details[name] = {**report, 'regional': regional_report}
        profiles[name] = {'source': f'IBGE {table_id}/{var}/{category}', 'label': label, 'rho': rho, **result}
        if name == 'varejo_geral':
            if len(regional_models) != 27:
                raise ValueError('Cobertura UF incompleta em 8880')
            profiles[name]['byUF'] = regional_models
        for method, model in {'M1': result, **result['profiles']}.items():
            writer.writerow([name, 'BR', method, *(round(model[k], 10) for k in 'amb')])
        for uf, values in regional_models.items():
            for method, model in {'M1': values, **values.get('profiles', {})}.items():
                writer.writerow([name, uf, method, *(round(model[k], 10) for k in 'amb')])
    catalog = rounded(
        {
            'empresa1': {**profiles['varejo_geral'], 'alternatives': [profiles['supermercados_alimentos_bebidas']]},
            'empresa2': {
                **profiles['industria_cosmeticos_higiene'],
                'alternatives': [profiles['varejo_farmacia_cosmeticos']],
            },
        }
    )
    report = rounded(
        dict(
            version=1,
            series_centrais_sha256=HANDOFF_SHA256,
            api_manifest_sha256=hashlib.sha256((SNAPSHOT / 'manifest.json').read_bytes()).hexdigest(),
            training=['202201', '202412'],
            validation=['202501', '202512'],
            test=['202601', '202610'],
            seed_base=SEED,
            replications=REPS,
            proxies=details,
        )
    )
    params = json.dumps(catalog, ensure_ascii=False, allow_nan=False, indent=2)
    js = (
        '// Gerado por scripts/calibrate_demand.py com as séries públicas do IBGE.\nexport const DEMAND_PROFILES = '
        + params
        + ';\n'
    )
    js = subprocess.run(
        ['node', str(ROOT / 'node_modules/prettier/bin/prettier.cjs'), '--stdin-filepath', str(MODULE)],
        cwd=ROOT,
        input=js,
        text=True,
        capture_output=True,
        check=True,
    ).stdout
    return {
        MODULE: js,
        OUT / 'profiles.json': params + '\n',
        OUT / 'calibration.json': json.dumps(report, ensure_ascii=False, allow_nan=False, indent=2) + '\n',
        OUT / 'parameters.csv': table.getvalue(),
        OUT / 'validation.svg': validation_chart(data, profiles),
    }


if __name__ == '__main__':
    cli = argparse.ArgumentParser()
    cli.add_argument('--check', action='store_true')
    args = cli.parse_args()
    for path, content in render().items():
        if args.check:
            if not path.exists() or path.read_text(encoding='utf8') != content:
                raise SystemExit(f'Arquivo desatualizado: {path}')
        else:
            path.write_text(content, encoding='utf8')
        print(path.relative_to(ROOT))
