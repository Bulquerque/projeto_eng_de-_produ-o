import assert from 'node:assert/strict';
import { calculateCurrentTax } from '../../assets/js/core/tax/current-tax-engine.js';
import { calculateReformTax } from '../../assets/js/core/tax/reform-tax-engine.js';
import { combineTaxResults } from '../../assets/js/core/tax/transition-tax-engine.js';
import { DEFAULT_TAX_REFORM_CONFIG } from '../../assets/js/core/tax-reform-config.js';
import { runTaxCalculation } from '../../assets/js/core/tax/tax-orchestrator.js';

const flows = [
  {
    flow_id: 'es',
    origin_uf: 'ES',
    destination_uf: 'SP',
    fiscal_category: 'default_goods',
    gross_revenue: 1000,
  },
  {
    flow_id: 'sp',
    origin_uf: 'SP',
    destination_uf: 'SP',
    fiscal_category: 'default_goods',
    gross_revenue: 1000,
  },
];
const base = calculateCurrentTax({
  fiscalFlows: flows,
  baseTaxBlock: { total_tax_impact: 200 },
  baselineBundle: {},
});
const withIncentive = calculateCurrentTax({
  fiscalFlows: flows,
  baseTaxBlock: { total_tax_impact: 200 },
  baselineBundle: {},
  esOriginIncentive: { enabled: true, rate_reduction: 0.25 },
});
assert.equal(
  withIncentive.flow_breakdown[0].current_tax,
  base.flow_breakdown[0].current_tax * 0.75
);
assert.equal(withIncentive.flow_breakdown[1].current_tax, base.flow_breakdown[1].current_tax);
assert.equal(base.flow_breakdown[0].origin_incentive_applied, false);

const reform = calculateReformTax({
  fiscalFlows: flows,
  taxRegime: 'reform_full_2033',
  regimeDefinition: {
    cbs_rate: 0.1,
    ibs_rate: 0.1,
    selective_rate: 0.02,
    category_rules: {
      default_goods: { cbs_rate_multiplier: 1, ibs_rate_multiplier: 1, credit_rate: 0.1 },
    },
  },
});
assert.equal(reform.flow_breakdown[0].selective_tax, null);
assert.equal(reform.flow_breakdown[0].selective_tax_status, 'not_modeled_no_selective_category');
const selective = calculateReformTax({
  fiscalFlows: [
    { ...flows[0], selective_tax_category: 'selective_goods', selective_tax_rate: 0.03 },
  ],
  regimeDefinition: {
    cbs_rate: 0,
    ibs_rate: 0,
    category_rules: {
      selective_goods: {
        cbs_rate_multiplier: 1,
        ibs_rate_multiplier: 1,
        selective_rate_multiplier: 1,
      },
    },
  },
});
assert.equal(selective.flow_breakdown[0].selective_tax, 30);

const creditFlows = [
  { ...flows[0], flow_id: 'creditable', credit_eligible: true },
  { ...flows[1], flow_id: 'ineligible', credit_eligible: false },
];
const creditResult = calculateReformTax({
  fiscalFlows: creditFlows,
  creditOverride: 0.2,
  regimeDefinition: {
    cbs_rate: 0.1,
    ibs_rate: 0.1,
    category_rules: {
      default_goods: { cbs_rate_multiplier: 1, ibs_rate_multiplier: 1, credit_rate: 0 },
    },
  },
});
assert.equal(creditResult.flow_breakdown[0].credits, 40);
assert.equal(creditResult.flow_breakdown[1].credits, 0);
assert.equal(creditResult.flow_breakdown[1].credit_method, 'not_eligible');
assert.equal(DEFAULT_TAX_REFORM_CONFIG.regimes.reform_2026.current_weight, 1);
const weights = [
  'transition_2029',
  'transition_2030',
  'transition_2031',
  'transition_2032',
  'reform_full_2033',
].map((id) => DEFAULT_TAX_REFORM_CONFIG.regimes[id].current_weight);
assert.deepEqual(
  weights,
  [...weights].sort((a, b) => b - a)
);
const combined = combineTaxResults({
  currentResult: { total_current_tax: 100, flow_breakdown: [] },
  reformResult: { total_reform_tax: 50, flow_breakdown: [] },
  regime: DEFAULT_TAX_REFORM_CONFIG.regimes.reform_2026,
});
assert.equal(combined.total_tax, 100); // 2026 test levies are offset; do not add them as a second cost.
const transitional = combineTaxResults({
  currentResult: { total_current_tax: 100, flow_breakdown: [{ flow_id: 'f', current_tax: 100 }] },
  reformResult: {
    total_reform_tax: 15,
    flow_breakdown: [{ flow_id: 'f', total_tax: 15, cbs: 10, ibs: 10, credits: 5 }],
  },
  regime: { current_weight: 0.9 },
});
assert.equal(transitional.total_tax, 91.5);
assert.equal(transitional.flow_breakdown[0].total_tax, 91.5);

const orchestratorInput = {
  taxRegime: 'current',
  baseTaxBlock: { total_tax_impact: 100 },
  rebuiltFlows: flows,
  scenario: { changes: { esOriginIncentive: { enabled: true, rate_reduction: 0.2 } } },
};
const orchestrated = runTaxCalculation(orchestratorInput);
assert.equal(
  orchestrated.flow_breakdown.find((row) => row.flow_id === 'es').origin_incentive_applied,
  true
);
const reformOrchestrated = runTaxCalculation({
  ...orchestratorInput,
  taxRegime: 'reform_full_2033',
  scenario: { changes: { tax_year: 2033 } },
});
assert.equal(reformOrchestrated.tax_regime, 'reform_full_2033');
assert.ok(reformOrchestrated.total_tax > 0);
assert.throws(
  () =>
    runTaxCalculation({
      ...orchestratorInput,
      esOriginIncentive: { enabled: true, rate_reduction: 1.01 },
    }),
  RangeError
);
const testYear = runTaxCalculation({
  ...orchestratorInput,
  taxRegime: 'reform_2026',
  scenario: { changes: { tax_year: 2026 } },
});
assert.equal(testYear.reform_gross_tax_before_compensation, testYear.test_year_compensation);
assert.ok(testYear.reform_gross_tax_before_compensation > 0);
assert.equal(testYear.total_tax, testYear.total_current_tax);
console.log('fiscal-review: ok');
assert.equal(DEFAULT_TAX_REFORM_CONFIG.regimes.reform_2027_2028.ibs_rate, 0.001);
const laneTax = calculateCurrentTax({
  fiscalFlows: flows,
  baselineBundle: {
    core_data: {
      tax_data: ['ES', 'SP'].map((uf, i) => ({
        'UF Origem': uf,
        'UF Destino': 'SP',
        'Alq ICMS - Original': i ? 12 : 7,
        'Categoria NCM': 'outra',
      })),
    },
  },
});
assert.deepEqual(
  laneTax.flow_breakdown.map((r) => r.current_tax),
  [70, 120]
);
