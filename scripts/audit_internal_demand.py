"""Diagnóstico agregado para uso local. Não registra linhas, identidades nem valores absolutos."""

import csv
import hashlib
import io
import json
import sys
from collections import Counter, defaultdict
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from tests.crypto_helpers import decrypt_text  # noqa: E402

manifest = {}


def load(path):
    rel = 'data/' + path
    encrypted = ROOT / (rel + '.enc.json')
    body = decrypt_text(rel)
    rows = json.loads(body) if rel.endswith('.json') else list(csv.reader(io.StringIO(body)))
    manifest[path] = {
        'encrypted_sha256': hashlib.sha256(encrypted.read_bytes()).hexdigest(),
        'records': len(rows),
    }
    return rows


def month(serial):
    try:
        return (date(1899, 12, 30) + timedelta(days=int(serial))).strftime('%Y-%m')
    except (TypeError, ValueError, OverflowError):
        return 'unknown'


def audit_retail():
    raw = load('empresa1/core/demand_records.json')
    demand = [r for r in raw if r['CENTROIDE'] and r['UF']]
    matrix = load('empresa1/core/distance_matrix.json')
    flows = load('empresa1/phase2/phase2_bundle.json')['flows']
    fields = ['PESO_DEMANDA_KG', 'FATURAMENTO_MENSAL', 'QTD_ITENS_UNID']
    categories = defaultdict(list)
    invalid = Counter()
    for row in demand:
        categories[row['CATEGORIA']].append(row)
        for field in fields:
            if not isinstance(row[field], (int, float)) or row[field] <= 0:
                invalid[field] += 1
    if invalid:
        raise ValueError(f'Demanda com valores ausentes ou não positivos por campo: {invalid}')
    totals = {key: sum(r[key] for r in demand) for key in fields}
    return {
        'raw_count': len(raw),
        'without_destination': len(raw) - len(demand),
        'records': len(demand),
        'ufs': len({r['UF'] for r in demand}),
        'destinations': len({r['CENTROIDE'] for r in demand}),
        'eligible_routes': sum(
            isinstance(r['Distancia(KM)'], (int, float))
            and r['Distancia(KM)'] >= 0
            and isinstance(r['Frete (R$/Kg)'], (int, float))
            and r['Frete (R$/Kg)'] > 0
            for r in matrix
        ),
        'category_shares': {
            f'group_{i}': {'count': len(rows), **{k: sum(r[k] for r in rows) / totals[k] for k in fields}}
            for i, (_, rows) in enumerate(sorted(categories.items()), 1)
        },
        'monthly_flow_to_core_ratio': {
            key: sum(r[flow_key] for r in flows) / totals[key]
            for key, flow_key in [('PESO_DEMANDA_KG', 'monthly_weight_kg'), ('FATURAMENTO_MENSAL', 'monthly_revenue')]
        },
        'annual_to_monthly_ratio': {
            k: sum(r['annual_' + k] for r in flows) / sum(r['monthly_' + k] for r in flows)
            for k in ['revenue', 'weight_kg']
        },
    }


def audit_industry():
    catalog = load('empresa2/core/tabela_logistica.json')
    invoices = load('empresa2/core/aux_custo_distribuicao.json')
    regional = load('empresa2/core/faturamento_uf.json')
    sales = load('empresa2/core/faturamento_filial_uf.json')
    flows = load('empresa2/phase2/phase2_bundle.json')['flows']
    deliveries = [f for f in flows if f['flow_type'] == 'cd_to_destination']
    sd2 = load('empresa2/raw_exports/SD2_Atualizar.csv')
    header = next(i for i, row in enumerate(sd2) if 'Emissao' in row and 'Tipo' in row)
    issued = sd2[header].index('Emissao')
    kind = sd2[header].index('Tipo')
    dated = [row for row in sd2[header + 1 :] if row[issued]]
    labeled = [r for r in invoices if r['SLA'] in ('No Prazo', 'Atrasado')]
    revenue = sum(r['Faturamento 2025'] for r in sales if isinstance(r['Faturamento 2025'], (int, float)))
    if not revenue:
        raise ValueError('Dados de faturamento indisponíveis.')
    return {
        'catalog_ncm_prefix_counts': Counter(str(r['NCM'])[:4] for r in catalog),
        'revenue_destination_flows': len(deliveries),
        'direct_flow_count': sum(f['origin_code'] in (1001, 3001) for f in deliveries),
        'destinations': len({r['destination_uf'] for r in deliveries}),
        'includes_export': any(r['destination_uf'] == 'EX' for r in deliveries),
        'flow_to_branch_revenue_ratio': sum(f['revenue'] for f in deliveries) / revenue,
        'branch_revenue_to_uf_average_ratio': revenue / sum(r['Méd. Vendas 2025'] for r in regional),
        'sd2_months': Counter(month(r[issued]) for r in dated),
        'sd2_sale_rows': sum(r[kind] == 'Venda' for r in dated),
        'sla_labels': Counter(r['SLA'] for r in labeled),
        'sla_label_coverage': len(labeled) / len(invoices),
        'sla_on_time_conditional': sum(r['SLA'] == 'No Prazo' for r in labeled) / len(labeled) if labeled else None,
        'sla_wms_months': Counter(month(r['DATA WMS']) for r in labeled),
    }


if __name__ == '__main__':
    print(json.dumps({'empresa1': audit_retail(), 'empresa2': audit_industry(), 'manifest': manifest}, indent=2))
