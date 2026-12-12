import { prepareDemandNetwork } from './demand-network.js';
import { prepareDemandSampler, resolveDemandProfile } from './demand-laws.js';
export { resolveDemandProfile, triangularQuantile } from './demand-laws.js';
export { missingCapacityCds } from './demand-network.js';

// Each destination flow first requests its incumbent (or closest eligible
// replacement). Split an overloaded primary node pro rata before recourse.
function primaryAllocation({ sources, nodes, templates }, factors) {
  const requested = new Float64Array(sources.length);
  const loads = new Float64Array(nodes.length);
  for (let i = 0; i < sources.length; i++) {
    const { base, destination, routes } = sources[i];
    requested[i] = base * factors[destination];
    if (routes.length) loads[routes[0].node] += requested[i];
  }
  const balance = nodes.map((cd, j) => Math.max(0, cd.capacity - loads[j]));
  const overloaded = nodes.some((cd, j) => loads[j] > cd.capacity);
  const allocation = new Float64Array(templates.length);
  const missing = requested.slice();
  for (let i = 0; i < sources.length; i++) {
    const route = sources[i].routes[0];
    if (!route) continue;
    const j = route.node;
    const fraction = loads[j] > nodes[j].capacity ? nodes[j].capacity / loads[j] : 1;
    allocation[route.index] = requested[i] * fraction;
    missing[i] -= allocation[route.index];
  }
  return { requested, loads, overloaded, balance, allocation, missing };
}

// Bipartite residual network. Reverse arcs displace allocations when a source
// has a single eligible CD that is occupied by a more flexible source.
// A shortest augmenting path maximizes service without claiming minimum cost.
function redistribute({ sources, nodes }, { missing, balance, allocation }) {
  const epsilon = 1e-9;
  const incoming = nodes.map(() => []);
  sources.forEach(({ routes }, source) => {
    for (const { node, index } of routes) incoming[node].push({ source, index });
  });
  while (balance.some((v) => v > epsilon)) {
    const queue = [];
    const seenSource = new Uint8Array(sources.length);
    const seenNode = new Uint8Array(nodes.length);
    for (let i = 0; i < sources.length; i++) {
      if (missing[i] > epsilon && sources[i].routes.length) {
        queue.push({ source: i, limit: missing[i] });
        seenSource[i] = 1;
      }
    }
    let path = null;
    for (let h = 0; h < queue.length && !path; h++) {
      const step = queue[h];
      for (const { node, index } of sources[step.source].routes) {
        if (seenNode[node]) continue;
        seenNode[node] = 1;
        if (balance[node] > epsilon) {
          path = { step, node, index };
          break;
        }
        for (const arc of incoming[node]) {
          if (seenSource[arc.source] || allocation[arc.index] <= epsilon) continue;
          seenSource[arc.source] = 1;
          queue.push({
            source: arc.source,
            limit: Math.min(step.limit, allocation[arc.index]),
            prev: step,
            reverse: arc.index,
            forward: index,
          });
        }
      }
    }
    if (!path) break;
    const increment = Math.min(path.step.limit, balance[path.node]);
    allocation[path.index] += increment;
    balance[path.node] -= increment;
    let step = path.step;
    while (step.prev) {
      allocation[step.reverse] -= increment;
      allocation[step.forward] += increment;
      step = step.prev;
    }
    missing[step.source] -= increment;
  }
}

const scaledFields = [
  'annual_weight_kg',
  'monthly_weight_kg',
  'weight_kg',
  'annual_revenue',
  'monthly_revenue',
  'revenue',
  'gross_revenue',
  'distribution_cost',
  'freight_cost',
  'credit_base',
  'quantity',
  'monthly_quantity',
  'annual_quantity',
];

function scaledFlow(template, scale) {
  const flow = { ...template, scale };
  for (const field of scaledFields) if (Number.isFinite(template[field])) flow[field] *= scale;
  return flow;
}

function results(network, state, settings, compact) {
  const { sources, nodes, destinations, unit, base } = network;
  const { loads, requested, missing, allocation, overloaded } = state;
  const { distanceKm, target } = settings;
  const flows = [];
  const unservedByDestination = new Array(destinations.length).fill(0);
  const demandByDestination = compact ? null : new Float64Array(destinations.length);
  const servedByNode = compact ? null : new Float64Array(nodes.length);
  let demanded = 0,
    unserved = 0,
    reallocated = 0,
    rerouted = 0,
    uncovered = 0,
    distance = 0,
    near = 0,
    direct = 0;
  for (let i = 0; i < sources.length; i++) {
    const source = sources[i];
    demanded += requested[i];
    unserved += missing[i];
    unservedByDestination[source.destination] += missing[i];
    if (!compact) demandByDestination[source.destination] += requested[i];
    if (!source.routes.length) uncovered += requested[i];
    for (let k = 0; k < source.routes.length; k++) {
      const route = source.routes[k];
      const quantity = allocation[route.index];
      if (!quantity) continue;
      const template = route.template;
      const scale = quantity / source.base;
      flows.push(compact ? { flow_id: template.flow_id, scale } : scaledFlow(template, scale));
      if (!compact) servedByNode[route.node] += quantity;
      if (k > 0) reallocated += quantity;
      if (route.moved) rerouted += quantity;
      if (nodes[route.node].direct) direct += quantity;
      if (template.distance_km != null) {
        distance += template.distance_km * quantity;
        if (template.distance_km <= distanceKm) near += quantity;
      }
      if (!overloaded) break;
    }
  }
  const served = demanded - unserved;
  const fillRate = demanded > 0 ? served / demanded : null;
  const service = {
    unit,
    demanded,
    served,
    unserved,
    reallocated,
    rerouted,
    overloaded,
    uncovered,
    direct_exempt: direct,
    unserved_by_destination: unservedByDestination,
    fill_rate: fillRate,
    target_met: fillRate == null ? null : fillRate >= target,
    distance_km: unit === 'kg' && served > 0 ? distance / served : null,
    distance_coverage: unit === 'kg' && demanded > 0 ? near / demanded : null,
  };
  if (!compact) {
    service.by_destination = destinations.map(({ key }, i) => ({
      destination: key,
      demanded: demandByDestination[i],
      served: demandByDestination[i] - unservedByDestination[i],
      unserved: unservedByDestination[i],
    }));
    service.by_cd = nodes.map((cd, j) => ({
      cd: cd.label,
      requested: loads[j],
      served: servedByNode[j],
      capacity: Number.isFinite(cd.capacity) ? cd.capacity : null,
      capacity_source: cd.capacity_source,
      overloaded: loads[j] > cd.capacity,
    }));
  }
  return { flows, service, servedRatio: served / base };
}

export function prepareDemandOperation({ companyId, scenario, baselineBundle, options = {} }) {
  const profile = resolveDemandProfile(companyId, options);
  const network = prepareDemandNetwork({ companyId, scenario, baselineBundle, options });
  const { destinations, sources, nodes, templates } = network;
  network.base = sources.reduce((sum, s) => sum + s.base, 0);
  network.unit = companyId === 'empresa1' ? 'kg' : 'BRL';
  const sample = prepareDemandSampler(destinations, profile, options);
  const settings = { distanceKm: options.distanceKm ?? 500, target: options.target ?? 0.98 };
  if (
    ![settings.distanceKm, settings.target].every((v) => Number.isFinite(v) && v >= 0) ||
    settings.target > 1
  ) {
    throw new RangeError('Limite de distância ou meta de atendimento inválidos.');
  }
  const recourse = options.reallocate !== false;
  return {
    templates,
    metadata: {
      unit: network.unit,
      profile,
      base_monthly: network.base,
      destinations: destinations.map((d) => d.key),
      rng: 'mix32-box-muller-v1',
      eligibility: companyId === 'empresa1' ? 'distance_and_rate' : 'observed_branch_destination',
      direct_exempt: nodes.some((n) => n.direct),
      capacity_sources: [...new Set(nodes.map((n) => n.capacity_source))],
      ...settings,
    },
    runMonth(args) {
      const state = primaryAllocation(network, sample(args));
      if (state.overloaded && recourse) redistribute(network, state);
      return results(network, state, settings, args.compact === true);
    },
  };
}
