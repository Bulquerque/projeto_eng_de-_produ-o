import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def test_paired_risk_views_and_form_contract():
    source = r"""
      import assert from 'node:assert/strict';
      import { renderPairedRisk } from './assets/js/app/pages/paired-risk.js';
      import { parsePairedForm } from './assets/js/app/pages/paired-controls.js';
      const state = {context:{provider_kind:'project',company_id:'empresa2'},data:{selected_scenario:{scenario_id:'s1',scenario_name:'Candidata',changes:{active_cds:['CD1']}},scenario_result:{},baseline:{model:{active_cds:['CD1']},flows:[]}},ui:{route:'#/network/scenarios/paired',paired_config:null,scenario_draft_dirty:false}};
      const html = renderPairedRisk(state);
      assert.match(html,/Custo e nível de serviço/);
      assert.match(html,/data-testid="paired-run"/);
      assert.match(html,/taxa de carregamento/i);
      assert.match(html,/cobertura fora da amostra foi baixa/i);
      assert.match(html,/0,5/);
      assert.match(html,/data-triangular/);
      const resultsState = {...state, data:{...state.data,paired_risk:{summary:{valid_iterations:2,invalid_iterations:0,mean_cost:100,mean_saving_pct:5,probability_positive:.6,mean_fill_rate:.98,comparable_iterations:2,baseline_fill_rate:.98,probability_target:.9,probability_overload:.1,mean_demand:20,mean_served:19,mean_reallocated:0,mean_unserved:1,mean_budget_saving_pct:2,canonical_cost:110,p95_cost:120,cvar95_cost:125,p10_saving_pct:-1,p50_saving_pct:3,p90_saving_pct:7,standard_error_cost:2,cost_ci95:[96,104],wilson_low:.2,wilson_high:.8,probability_target:.9,probability_overload:.1,distance_coverage:null,mean_distance_km:null},monthly:[],sensitivity:[],convergence:[],warnings:['Hipótese exploratória']}} ,ui:{...state.ui,paired_config:{config:{mode:'combined',utilization:null,target:.98,distanceKm:500},seed:42,iterations:2}}};
      const resultHtml = renderPairedRisk(resultsState);
      assert.match(resultHtml,/Exportar análise em JSON/);
      assert.match(resultHtml,/paired-convergence/);
      console.log('PAIRED_RISK_UI_OK');
    """
    result = subprocess.run(
        ['node', '--input-type=module', '-e', source],
        cwd=ROOT,
        check=False,
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, result.stderr


if __name__ == '__main__':
    test_paired_risk_views_and_form_contract()
    print('PAIRED_RISK_UI_OK')
