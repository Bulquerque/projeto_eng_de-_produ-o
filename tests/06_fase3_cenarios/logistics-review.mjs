import assert from 'node:assert/strict';
import {
  storageByCdCost,
  inventoryMerchandiseBasis,
  resolveLogisticsRate,
  logisticsDiagnostics,
} from '../../assets/js/phase3/paired-logistics.js';

const storage = storageByCdCost({
  flows: [{ cd: 'A', annual_weight_kg: 1200 }],
  changes: { active_cds: ['A'], storage_by_cd: { A: { fixed_monthly: 100, variable_per_kg: 2 } } },
  fallback: 999,
});
assert.equal(storage.cost, 3600); // fixed x12 plus served annual volume, without a cap
assert.equal(storage.method, 'explicit_fixed_plus_served_variable');
assert.equal(
  storageByCdCost({
    companyId: 'empresa2',
    flows: [
      { cd: 'B', annual_revenue: 1000, scale: 0.25 },
      { cd: 'B', annual_revenue: 400, origin_code: 1001 },
    ],
    changes: {
      active_cds: ['B'],
      storage_by_cd: { B: { fixed_monthly: 10, variable_per_brl: 0.02 } },
    },
  }).cost,
  125
);
assert.throws(() =>
  storageByCdCost({
    companyId: 'empresa2',
    changes: {
      active_cds: ['B'],
      storage_by_cd: { B: { fixed_monthly: 10, variable_per_kg: 0.02 } },
    },
  })
);
assert.throws(() =>
  storageByCdCost({ flows: [], changes: { active_cds: ['X'], storage_by_cd: {} }, fallback: 7 })
);
assert.equal(
  storageByCdCost({
    flows: [{ cd: 'A', annual_weight_kg: 1200, scale: 0.5 }],
    changes: {
      active_cds: ['A'],
      storage_by_cd: { A: { fixed_monthly: 100, variable_per_kg: 2 } },
    },
  }).cost,
  2400
);
assert.equal(
  inventoryMerchandiseBasis(
    { inventory_cost_fraction: 0.1, inventory_pooling: true, inventory_pooling_factor: 0.5 },
    2,
    500
  ).cmv,
  25
);
assert.equal(inventoryMerchandiseBasis({}, 2).cmv, null);
assert.throws(() =>
  resolveLogisticsRate(
    { supply_origin_uf: 'RJ', assigned_cd_uf: 'SP', annual_weight_kg: 10 },
    { transfer_method: 'transfer_rate_table' },
    { transfer_rates: { 'RJ→SP': { rate_per_kg: 2 } } }
  )
);
assert.equal(
  resolveLogisticsRate(
    { destination_uf: 'SP', annual_weight_kg: 10, annual_revenue: 100 },
    { distribution_cost: 80, transfer_cost: 3, dist_method: 'revenue_pct_fallback' },
    { distribution_fraction: 0.2, freight_segments: { SP: { multiplier: 1.5 } } }
  ).distribution,
  30
);
assert.equal(
  logisticsDiagnostics([
    { dist_method: 'missing_rate' },
    { dist_method: 'revenue_pct_fallback', transfer_source: 'planilha' },
  ]).revenue_pct_proxy,
  1
);
console.log('LOGISTICS_REVIEW_OK');
