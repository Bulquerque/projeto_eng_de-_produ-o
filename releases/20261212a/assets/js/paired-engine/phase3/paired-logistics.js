const n = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);

export function storageVariable(f, changes) {
  if (
    !changes.storage_by_cd ||
    [1001, 3001].includes(Number(f.origin_code)) ||
    ['direct', 'factory_to_destination'].includes(f.flow_type)
  )
    return 0;
  const t = changes.storage_by_cd[f.assigned_cd ?? f.cd];
  if (!t) throw Error('Tarifa ausente para o CD atendido.');
  const rawQuantity =
    t.variable_per_kg != null
      ? (f.annual_weight_kg ?? f.weight_kg)
      : (f.annual_revenue ?? f.revenue);
  if (rawQuantity == null || String(rawQuantity).trim() === '')
    throw Error('Volume ausente na unidade da tarifa de armazenagem.');
  const quantity = Number(rawQuantity);
  const variable = Number(t.variable_per_kg ?? t.variable_per_brl);
  if (!Number.isFinite(quantity) || quantity < 0 || !Number.isFinite(variable) || variable < 0)
    throw Error('Volume ausente na unidade da tarifa de armazenagem.');
  return quantity * variable;
}
export function storageByCdCost({ flows = [], changes = {}, fallback = 0, companyId }) {
  const tariffs = changes.storage_by_cd;
  if (tariffs == null)
    return { cost: fallback, method: 'legacy_storage_cost', warnings: ['storage_tariffs_missing'] };
  let cost = 0;
  for (const cd of changes.active_cds) {
    const t = tariffs[cd];
    const variable = t?.variable_per_kg ?? t?.variable_per_brl;
    if (
      !t ||
      !Number.isFinite(t.fixed_monthly) ||
      t.fixed_monthly < 0 ||
      !Number.isFinite(variable) ||
      variable < 0 ||
      (t.variable_per_kg != null && t.variable_per_brl != null) ||
      (companyId === 'empresa1' && t.variable_per_kg == null) ||
      (companyId === 'empresa2' && t.variable_per_brl == null)
    )
      throw Error('Tarifa de armazenagem ausente ou inválida para ' + cd);
    cost += 12 * t.fixed_monthly;
  }
  for (const f of flows) cost += storageVariable(f, changes) * (f.scale ?? 1);
  return { cost, method: 'explicit_fixed_plus_served_variable', warnings: [] };
}
export function inventoryMerchandiseBasis(changes, legacyCost, annualRevenue = 0) {
  const fraction = changes.inventory_cost_fraction;
  if (
    fraction != null &&
    (!Number.isFinite(Number(fraction)) || Number(fraction) < 0 || Number(fraction) > 1)
  )
    throw new Error('inventory_cost_fraction deve estar entre 0 e 1.');
  let cmv =
    changes.inventory_merchandise_cost == null
      ? fraction == null
        ? null
        : n(annualRevenue) * Number(fraction)
      : n(changes.inventory_merchandise_cost, NaN);
  if (cmv != null && (!Number.isFinite(cmv) || cmv < 0))
    throw new Error('inventory_merchandise_cost inválido.');
  if (cmv == null && changes.inventory_pooling)
    throw Error('Consolidação exige custo da mercadoria.');
  if (cmv != null && changes.inventory_pooling === true) {
    const factor = n(changes.inventory_pooling_factor, NaN);
    if (!Number.isFinite(factor) || factor < 0 || factor > 1)
      throw new Error('Pooling exige inventory_pooling_factor entre 0 e 1.');
    cmv *= factor;
  }
  return {
    cmv,
    legacyCost,
    method:
      cmv == null
        ? 'legacy_inventory_cost'
        : changes.inventory_pooling === true
          ? 'cmv_with_explicit_pooling'
          : 'cmv',
  };
}

export function resolveLogisticsRate(flow, row, changes = {}) {
  const seg = flow.freight_segment || flow.segment;
  const segment =
    changes.freight_segments?.[(flow.assigned_cd ?? flow.cd) + '→' + flow.destination_uf] ??
    (seg && changes.freight_segments?.[seg]) ??
    changes.freight_segments?.[flow.destination_uf];
  const transferKey = flow.supply_origin_uf
    ? `${flow.supply_origin_uf}→${flow.assigned_cd_uf || flow.cd_uf || flow.assigned_cd || ''}`
    : flow.assigned_cd || flow.cd || flow.assigned_cd_label || '';
  const transfer = changes.transfer_rates?.[transferKey];
  if (
    transfer &&
    (!Number.isFinite(transfer.rate_per_kg) ||
      Number(transfer.rate_per_kg) < 0 ||
      typeof transfer.source !== 'string' ||
      !transfer.source.trim() ||
      !Number.isFinite(Number(flow.annual_weight_kg ?? flow.weight_kg)) ||
      Number(flow.annual_weight_kg ?? flow.weight_kg) < 0)
  )
    throw new Error(`Tarifa de transferência inválida: ${transferKey}`);
  if (
    (changes.strict_transfer || changes.transfer_rates != null) &&
    row.transfer_method === 'excluded_no_supplier_rate' &&
    !transfer
  )
    throw new Error(`Tarifa explícita de transferência ausente para CD de chegada: ${transferKey}`);
  return {
    distribution:
      (changes.distribution_fraction != null &&
      String(row.dist_method || row.method || '').includes('revenue_pct')
        ? n(flow.annual_revenue ?? flow.revenue) * Number(changes.distribution_fraction)
        : n(row.distribution_cost)) * n(segment?.multiplier, 1),
    transfer: transfer
      ? n(flow.annual_weight_kg ?? flow.weight_kg) * n(transfer.rate_per_kg)
      : n(row.transfer_cost),
    explicit_transfer: Boolean(transfer),
    transfer_source: transfer?.source || row.transfer_source || null,
    segment_source: segment?.source || null,
  };
}

export function logisticsDiagnostics(rows = []) {
  return {
    missing_distribution_rates: rows.filter((r) =>
      ['missing_rate', 'missing_cif_row', 'zero_rate'].includes(r.dist_method || r.method)
    ).length,
    revenue_pct_proxy: rows.filter((r) =>
      String(r.dist_method || r.method || '').includes('revenue_pct')
    ).length,
    missing_transfer_source: rows.filter((r) => !r.transfer_source).length,
    methods: Object.fromEntries(
      rows.reduce((m, r) => {
        const k = r.dist_method || r.method || 'unknown';
        m.set(k, (m.get(k) || 0) + 1);
        return m;
      }, new Map())
    ),
    fallback_count: rows.filter(
      (r) =>
        String(r.dist_method || r.method || '').includes('fallback') ||
        String(r.transfer_method || '').includes('fallback')
    ).length,
  };
}
