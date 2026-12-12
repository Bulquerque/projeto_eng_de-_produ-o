import { canonicalCdLabel } from '../core/cd-utils.js';

const directCodes = new Set([1001, 3001]);
const direct = (flow) =>
  directCodes.has(Number(flow.origin_code)) || flow.flow_type === 'factory_to_destination';
const destKey = (flow) =>
  String(flow.destination || flow.destination_uf || '')
    .trim()
    .toUpperCase();

function monthlyBase(companyId, flow) {
  const value =
    companyId === 'empresa1'
      ? (flow.monthly_weight_kg ?? flow.annual_weight_kg / 12)
      : (flow.annual_revenue ?? flow.revenue) / 12;
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error('O fluxo de destino precisa de base mensal positiva na unidade da empresa.');
  }
  return value;
}

function customerFlows(bundle) {
  return bundle.flows.filter((f) => f.flow_type !== 'factory_to_cd');
}

function baseLoads(companyId, flows) {
  const loads = new Map();
  for (const flow of flows) {
    if (direct(flow)) continue;
    const key = canonicalCdLabel(flow.cd);
    loads.set(key, (loads.get(key) || 0) + monthlyBase(companyId, flow));
  }
  return loads;
}

export function missingCapacityCds({ companyId, scenario, baselineBundle }) {
  const loads = baseLoads(companyId, customerFlows(baselineBundle));
  return scenario.changes.active_cds.filter((cd) => !loads.has(canonicalCdLabel(cd)));
}

function prepareNodes(companyId, flows, scenario, options) {
  const loads = baseLoads(companyId, flows);
  const { utilization, capacities = {} } = options;
  if (
    utilization != null &&
    !(Number.isFinite(utilization) && utilization > 0 && utilization <= 1)
  ) {
    throw new RangeError('Utilização deve ser maior que zero e no máximo 100%.');
  }
  const explicit = new Map(
    Object.entries(capacities).map(([cd, value]) => [canonicalCdLabel(cd), value])
  );
  const cds = scenario.changes.active_cds.map((label) => {
    const key = canonicalCdLabel(label);
    const load = loads.get(key);
    const capacity = explicit.has(key)
      ? explicit.get(key)
      : utilization == null
        ? Infinity
        : load / utilization;
    if (
      (explicit.has(key) || utilization != null) &&
      (!Number.isFinite(capacity) || capacity < 0)
    ) {
      throw new Error(
        'Informe a capacidade mensal do CD sem carga de referência ou simule sem limite.'
      );
    }
    return {
      label,
      key,
      capacity,
      capacity_source: explicit.has(key)
        ? 'explicit'
        : utilization == null
          ? 'unlimited'
          : 'assumed_utilization',
    };
  });
  if (new Set(cds.map((cd) => cd.key)).size !== cds.length) throw new Error('CD ativo duplicado.');
  return cds;
}

// E1 requires both a distance and a rate. E2 only allows commercially observed
// pairs. A tax table, coordinates or a common state do not prove a shipping lane.
function eligibleRoutes(companyId, flows, core) {
  const byDestination = new Map();
  function register(key, cd, attrs) {
    if (!byDestination.has(key)) byDestination.set(key, new Map());
    byDestination.get(key).set(canonicalCdLabel(cd), attrs);
  }
  if (companyId === 'empresa1') {
    for (const row of core.distance_matrix || []) {
      const distance = row['Distancia(KM)'];
      const rate = row['Frete (R$/Kg)'];
      if (!Number.isFinite(distance) || distance < 0 || !Number.isFinite(rate) || rate <= 0)
        continue;
      register(destKey({ destination: row.DESTINO }), row.ORIGEM, {
        distance,
        rate,
        uf: row.UF_ORIGEM,
      });
    }
  } else {
    const originUfs = new Map();
    for (const row of core.tax_data || []) {
      const code = Number(row['Filial Origem']);
      if (!row['UF Origem']) continue;
      if (!originUfs.has(code)) originUfs.set(code, new Set());
      originUfs.get(code).add(row['UF Origem']);
    }
    for (const flow of flows) {
      const code = Number(flow.origin_code);
      const ufs = originUfs.get(code);
      const uf = flow.origin_uf ?? (ufs?.size === 1 ? [...ufs][0] : null);
      register(destKey(flow), flow.cd, {
        distance: null,
        code: flow.origin_code,
        uf,
        share: monthlyBase(companyId, flow),
      });
    }
  }
  return byDestination;
}

function template(flow, id, cd, lane) {
  const moved = cd.key !== canonicalCdLabel(flow.cd);
  return {
    ...flow,
    flow_id: id,
    reference_flow_id: flow.flow_id,
    previous_cd: moved ? flow.cd : undefined,
    previous_cd_uf: moved ? flow.cd_uf : undefined,
    cd: cd.label,
    assigned_cd: cd.label,
    origin: cd.label,
    ...(lane.code != null ? { origin_code: lane.code } : {}),
    cd_uf: lane.uf,
    origin_uf: lane.uf,
    assigned_cd_uf: lane.uf,
    reallocation_status: moved ? 'reallocated' : 'unchanged',
    distance_km: lane.distance,
    ...(lane.rate != null
      ? { freight_per_kg: lane.rate, distribution_cost: lane.rate * flow.annual_weight_kg }
      : {}),
  };
}

export function prepareDemandNetwork({ companyId, scenario, baselineBundle, options }) {
  const flows = customerFlows(baselineBundle);
  if (!flows.length) throw new Error('Não há fluxos de destino para simular.');
  const nodes = prepareNodes(companyId, flows, scenario, options);
  const lanes = eligibleRoutes(companyId, flows, baselineBundle.core_data ?? {});
  const destinations = [];
  const templates = [];
  const sources = flows.map((flow, i) => {
    const key = destKey(flow);
    if (!key) throw new Error('Destino não identificado.');
    let destination = destinations.findIndex((d) => d.key === key);
    if (destination === -1) destination = destinations.push({ key, uf: flow.destination_uf }) - 1;
    const base = monthlyBase(companyId, flow);
    const original = canonicalCdLabel(flow.cd);
    const fixed = direct(flow);
    if (fixed && !nodes.some((n) => n.key === original)) {
      nodes.push({
        label: flow.cd,
        key: original,
        direct: true,
        capacity: Infinity,
        capacity_source: 'direct_exempt',
      });
    }
    const routes = [];
    for (const [j, cd] of nodes.entries()) {
      if (fixed ? cd.key !== original : cd.direct) continue;
      const lane = lanes.get(key)?.get(cd.key);
      if (!lane) continue;
      const t = template(flow, `d${i}_c${j}`, cd, lane);
      routes.push({
        node: j,
        template: t,
        moved: cd.key !== original,
        priority: lane.distance ?? -lane.share,
      });
    }
    routes.sort(
      (a, b) =>
        (companyId === 'empresa1' && options.routeRule === 'lowest_freight'
          ? a.template.freight_per_kg - b.template.freight_per_kg
          : 0) ||
        Number(a.moved) - Number(b.moved) ||
        a.priority - b.priority ||
        a.node - b.node
    );
    if (options.reallocate === false || nodes.every((n) => n.capacity === Infinity))
      routes.splice(1);
    for (const route of routes) {
      route.index = templates.length;
      templates.push(route.template);
    }
    return { base, destination, routes };
  });
  return { sources, nodes, destinations, templates };
}
