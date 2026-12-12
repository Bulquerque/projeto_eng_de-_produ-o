import { SERIES } from './paired-series.js';

// As variações vêm das médias anuais nacionais, sem qualquer dado empresarial.
export function annualShock(companyId, config) {
  if (!config.externalYear) return null;
  const source = SERIES.find((x) => x.year === config.externalYear)?.changes;
  const pass = config.exposure;
  if (!source || ![0.5, 1].includes(pass)) throw Error('Ano ou repasse externo inválido.');
  const sector = companyId === 'empresa1' ? 'varejo_geral' : 'industria_cosmeticos_higiene';
  return {
    year: config.externalYear,
    exposure: pass,
    sector,
    freight: config.mode === 'demand' ? 0 : pass * source.diesel_s10_brl_l,
    wacc: config.mode === 'demand' ? 0 : pass * source.meta_selic_pct_aa_fim_mes,
    demand: config.mode === 'premises' ? 0 : pass * source[sector],
  };
}

export function applyShock(scenario, shock) {
  if (!shock) return scenario;
  const base = scenario.changes;
  const changes = {
    ...base,
    freight_multiplier: base.freight_multiplier * (1 + shock.freight),
    demand_multiplier: base.demand_multiplier * (1 + shock.demand),
    wacc: Number(base.wacc) + shock.wacc,
  };
  if (!(changes.wacc >= 0 && changes.wacc <= 1))
    throw Error(
      'O choque de juros deixa a taxa fora de 0% a 100%. Reduza o repasse ou altere o ano.'
    );
  return { ...scenario, changes };
}

export function shockText(shock) {
  if (!shock) return 'Sem choque adicional. As premissas centrais do cenário são preservadas.';
  const signed = (x) =>
    (100 * x).toLocaleString('pt-BR', {
      signDisplay: 'exceptZero',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  return `Variação de ${shock.year} sobre ${shock.year - 1} · repasse de ${shock.exposure * 100}% · frete ${signed(shock.freight)}% · taxa ${signed(shock.wacc)} p.p. · demanda ${signed(shock.demand)}%.`;
}
