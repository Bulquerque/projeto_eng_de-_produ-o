function isDominated(a, b) {
  return (
    b.total_cost <= a.total_cost &&
    b.quality_score >= a.quality_score &&
    (b.total_cost < a.total_cost || b.quality_score > a.quality_score)
  );
}
export function buildTradeoffFrontier({ companyId, scenarioRecords = [], scoredScenarios = [] }) {
  const scoreMap = new Map((scoredScenarios || []).map((s) => [s.scenario_id, s]));
  const points = (scenarioRecords || []).map((r) => ({
    scenario_id: r.result.scenario_id,
    scenario_name: r.result.scenario_name,
    x_total_cost: r.result?.total_with_tax ?? null,
    y_quality_score: r.quality?.quality_score ?? null,
    risk_level: r.quality?.risk_level,
    final_score: scoreMap.get(r.result.scenario_id)?.final_score ?? null,
  }));
  const frontier_points = points.map((p) => ({
    ...p,
    is_frontier_candidate:
      Number.isFinite(p.x_total_cost) &&
      Number.isFinite(p.y_quality_score) &&
      !points.some(
        (o) =>
          o !== p &&
          Number.isFinite(o.x_total_cost) &&
          Number.isFinite(o.y_quality_score) &&
          isDominated(
            { total_cost: p.x_total_cost, quality_score: p.y_quality_score },
            { total_cost: o.x_total_cost, quality_score: o.y_quality_score }
          )
      ),
  }));
  return {
    company_id: companyId,
    frontier_points,
    warnings: points.length ? [] : ['Sem pontos para fronteira.'],
    errors: [],
  };
}

/** Generic Pareto frontier for simulated rows. Directions map metric names to
 * `lower_is_better` / `higher_is_better`; missing metrics are excluded.
 */
export function findParetoFrontier(rows = [], directions = {}) {
  const metrics = Object.keys(directions);
  const valid = (row) =>
    metrics.length > 0 &&
    metrics.every(
      (metric) =>
        typeof row?.[metric] === 'number' &&
        Number.isFinite(row[metric]) &&
        ['higher_is_better', 'lower_is_better'].includes(directions[metric])
    );
  return rows.map((row, index) => ({
    ...row,
    is_frontier_candidate:
      valid(row) &&
      !rows.some((other, otherIndex) => {
        if (index === otherIndex) return false;
        if (!valid(other)) return false;
        let strictlyBetter = false;
        for (const metric of metrics) {
          const a = row[metric];
          const b = other[metric];
          if (directions[metric] === 'higher_is_better' ? b < a : b > a) return false;
          if (directions[metric] === 'higher_is_better' ? b > a : b < a) strictlyBetter = true;
        }
        return strictlyBetter;
      }),
  }));
}
