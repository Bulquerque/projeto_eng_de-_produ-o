import { runScenario } from '../phase3/scenario-simulator.js';
import { safeNumber } from '../core/common.js';
import { calculateSaving } from '../core/model-configuration.js';
function clone(obj) {
  return JSON.parse(JSON.stringify(obj || {}));
}
export function runSensitivity({
  companyId,
  selectedScenario,
  baselineBundle,
  sensitivityConfig = null,
} = {}) {
  const cfg = sensitivityConfig || { variable: 'freight_multiplier', values: [0.9, 1.0, 1.1, 1.2] };
  const allowed = new Set(['freight_multiplier', 'demand_multiplier', 'inventory_days', 'wacc']);
  if (!allowed.has(cfg.variable))
    return {
      company_id: companyId,
      scenario_id: selectedScenario?.scenario_id,
      sensitivity_results: [],
      most_sensitive_variable: null,
      warnings: [],
      errors: [`variável não suportada: ${cfg.variable}`],
    };
  const baselineTotal = safeNumber(baselineBundle?.costs?.costs?.total_with_tax);
  const sensitivity_results = (cfg.values || []).map((value) => {
    const scenario = clone(selectedScenario);
    scenario.scenario_id = `${selectedScenario.scenario_id}__sens_${cfg.variable}_${String(value).replace('.', '_')}`;
    scenario.changes = { ...(scenario.changes || {}), [cfg.variable]: value };
    const result = runScenario({ companyId, scenario, baselineBundle });
    const saving = calculateSaving({ baselineTotal, scenarioTotal: result.total_with_tax });
    return {
      variable: cfg.variable,
      value,
      total_with_tax: safeNumber(result.total_with_tax),
      saving_pct: saving.saving_pct,
      errors: result.errors || [],
      warnings: result.warnings || [],
    };
  });
  const vals = sensitivity_results.map((r) => r.total_with_tax);
  const slope =
    vals.length > 1
      ? Math.abs(vals[vals.length - 1] - vals[0]) /
        Math.max(1, Math.abs((cfg.values || [])[vals.length - 1] - (cfg.values || [])[0]))
      : 0;
  return {
    company_id: companyId,
    scenario_id: selectedScenario?.scenario_id,
    sensitivity_results,
    most_sensitive_variable: cfg.variable,
    sensitivity_slope: slope,
    warnings: [],
    errors: [],
  };
}

export function runSensitivityMatrix({
  companyId,
  selectedScenario,
  baselineBundle,
  matrixConfig = null,
} = {}) {
  const cfg = matrixConfig || {
    xVariable: 'freight_multiplier',
    yVariable: 'demand_multiplier',
    xValues: [0.9, 1, 1.1],
    yValues: [0.9, 1, 1.1],
  };
  const allowed = new Set(['freight_multiplier', 'demand_multiplier', 'inventory_days', 'wacc']);
  if (!allowed.has(cfg.xVariable) || !allowed.has(cfg.yVariable)) {
    return {
      company_id: companyId,
      scenario_id: selectedScenario?.scenario_id,
      x_variable: cfg.xVariable,
      y_variable: cfg.yVariable,
      matrix_results: [],
      warnings: [],
      errors: ['variável de matriz não suportada'],
    };
  }
  if (cfg.xVariable === cfg.yVariable) {
    return {
      company_id: companyId,
      scenario_id: selectedScenario?.scenario_id,
      x_variable: cfg.xVariable,
      y_variable: cfg.yVariable,
      matrix_results: [],
      warnings: [],
      errors: ['escolha duas variáveis diferentes para a matriz'],
    };
  }
  const baselineTotal = safeNumber(baselineBundle?.costs?.costs?.total_with_tax);
  const matrix_results = [];
  for (const yValue of cfg.yValues || []) {
    for (const xValue of cfg.xValues || []) {
      const scenario = clone(selectedScenario);
      scenario.scenario_id =
        `${selectedScenario.scenario_id}__matrix_${cfg.xVariable}_${xValue}_${cfg.yVariable}_${yValue}`.replace(
          /\./g,
          '_'
        );
      scenario.changes = {
        ...(scenario.changes || {}),
        [cfg.xVariable]: xValue,
        [cfg.yVariable]: yValue,
      };
      const result = runScenario({ companyId, scenario, baselineBundle });
      const total = safeNumber(result.total_with_tax);
      const saving = calculateSaving({ baselineTotal, scenarioTotal: total });
      matrix_results.push({
        x_variable: cfg.xVariable,
        y_variable: cfg.yVariable,
        x_value: xValue,
        y_value: yValue,
        total_with_tax: total,
        saving_abs: saving.saving_abs,
        saving_pct: saving.saving_pct,
        errors: result.errors || [],
        warnings: result.warnings || [],
      });
    }
  }
  return {
    company_id: companyId,
    scenario_id: selectedScenario?.scenario_id,
    x_variable: cfg.xVariable,
    y_variable: cfg.yVariable,
    x_values: cfg.xValues || [],
    y_values: cfg.yValues || [],
    matrix_results,
    warnings: [],
    errors: [],
  };
}

// Variação local, um fator por vez, sob as mesmas condições nas duas redes.
// A avaliação é injetada para reutilizar a política física da análise pareada.
export function pairedSensitivity({ base, spread, triangles = {}, evaluate }) {
  const center = evaluate(base);
  return Object.entries(spread)
    .map(([driver, width]) => {
      const additive = driver === 'inventory_days' || driver === 'wacc';
      const step = width * (additive ? 1 : base[driver]);
      const low = Math.max(
        triangles[driver]?.a ?? -Infinity,
        additive ? 0 : Number.EPSILON,
        base[driver] - step
      );
      const high = Math.min(
        triangles[driver]?.b ?? Infinity,
        driver === 'inventory_days' ? 365 : driver === 'wacc' ? 1 : Infinity,
        base[driver] + step
      );
      const left = evaluate({ ...base, [driver]: low });
      const right = evaluate({ ...base, [driver]: high });
      return {
        driver,
        low,
        high,
        center: base[driver],
        center_cost: center.cost,
        center_saving_pct: center.saving_pct,
        low_cost: left.cost,
        high_cost: right.cost,
        low_saving_pct: left.saving_pct,
        high_saving_pct: right.saving_pct,
        low_fill_rate: left.fill_rate,
        high_fill_rate: right.fill_rate,
        cost_range: Math.abs(right.cost - left.cost),
        elasticity:
          high !== low && center.cost > 0
            ? ((right.cost - left.cost) * base[driver]) / ((high - low) * center.cost)
            : null,
      };
    })
    .sort((a, b) => b.cost_range - a.cost_range);
}
