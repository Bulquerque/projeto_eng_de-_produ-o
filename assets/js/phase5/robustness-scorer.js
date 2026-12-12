import { safeNumber } from '../core/common.js';

export function calculateRobustness({
  companyId,
  scenarioId,
  stressResults = [],
  quality = {},
  monteCarlo = null,
  evidence = null,
} = {}) {
  const validStressResults = stressResults.filter(
    (result) =>
      result?.status !== 'blocked' &&
      result?.saving_pct != null &&
      Number.isFinite(Number(result?.saving_pct))
  );
  const blockedStressCases = stressResults.length - validStressResults.length;
  const limitedStressCases = validStressResults.filter(
    (result) => result.data_quality_status === 'limited_fiscal_coverage'
  ).length;
  const total = validStressResults.length || 0;
  const positives = validStressResults.filter((r) => Number(r.saving_pct) > 0).length;
  const positiveRatio = total ? positives / total : 0;
  const worstCaseSavingPct = total
    ? Math.min(...validStressResults.map((r) => safeNumber(r.saving_pct)))
    : 0;
  // O indicador é uma frequência. Evidência e qualidade são dimensões separadas.
  const risk = String(quality.risk_level || '').toLowerCase();
  const stressScore = total ? positiveRatio * 100 : null;
  const mcProbability =
    monteCarlo?.summary?.robust_share ??
    (monteCarlo?.pairing?.status === 'paired'
      ? monteCarlo.summary?.probability_saving_positive
      : null);
  const mcP10 = monteCarlo?.summary?.p10_saving_pct;
  const hasMonteCarlo = Number.isFinite(mcProbability) && mcProbability >= 0 && mcProbability <= 1;
  const probabilisticScore = hasMonteCarlo ? 100 * mcProbability : null;
  const evidenceScore = evidence?.evidence_score;
  const evidencePenalty = 0;
  const robustness_score = probabilisticScore ?? stressScore;
  const status =
    robustness_score == null
      ? 'unavailable'
      : robustness_score >= 80
        ? 'high'
        : robustness_score >= 55
          ? 'medium'
          : 'low';
  const fiscalCoverageLimited = limitedStressCases > 0;
  const robustnessInterpretation = fiscalCoverageLimited
    ? 'robustez_condicional_exploratoria'
    : 'robustez_condicional_modelada';
  const alerts = [];
  if (blockedStressCases > 0)
    alerts.push(`${blockedStressCases} caso(s) de stress foram bloqueados por resultado inválido.`);
  if (limitedStressCases > 0)
    alerts.push(
      `${limitedStressCases} caso(s) de stress foram calculados com cobertura fiscal parcial; a robustez é exploratória.`
    );
  if (worstCaseSavingPct < 0)
    alerts.push('O cenário perde saving em pelo menos um caso de stress.');
  if (risk === 'high') alerts.push('Risco operacional alto. Avalie esse indicador separadamente.');
  if (hasMonteCarlo && mcProbability < 0.65)
    alerts.push('A probabilidade condicional de saving positivo é inferior a 65%.');
  if (Number.isFinite(evidenceScore) && evidenceScore < 55)
    alerts.push('A qualidade da evidência limita a interpretação da robustez.');
  return {
    company_id: companyId,
    scenario_id: scenarioId,
    robustness_method: hasMonteCarlo ? 'positive_paired_share' : 'positive_stress_share',
    robustness_score,
    conditional_robustness_score: robustness_score,
    certified_robustness_score: null,
    robustness_interpretation: robustnessInterpretation,
    robustness_status: status,
    cases_positive: positives,
    cases_total: total,
    cases_blocked: blockedStressCases,
    stress_status: blockedStressCases
      ? 'inconclusive'
      : limitedStressCases
        ? 'complete_with_warnings'
        : 'complete',
    cases_limited: limitedStressCases,
    worst_case_saving_pct: worstCaseSavingPct,
    stress_score: stressScore,
    probabilistic_score: probabilisticScore,
    monte_carlo_probability_positive: hasMonteCarlo ? mcProbability : null,
    monte_carlo_p10_saving_pct: hasMonteCarlo && Number.isFinite(mcP10) ? mcP10 : null,
    evidence_score: Number.isFinite(evidenceScore) ? evidenceScore : null,
    evidence_penalty: evidencePenalty,
    alerts,
    warnings: [],
    errors: [],
  };
}
