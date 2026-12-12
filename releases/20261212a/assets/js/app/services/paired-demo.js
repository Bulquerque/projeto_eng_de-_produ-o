// Laboratório sintético isolado. Usa o modelo de varejo em kg, sem carregar
// dados ou cenários de clientes nem alterar o ranking da empresa demonstrativa.
export function retailExample() {
  const companyId = 'empresa1';
  const cds = ['Norte', 'Sul', 'Centro'];
  const ufs = ['PE', 'BA', 'RS', 'SC', 'SP', 'MG'];
  const flows = ufs.map((uf, i) => {
    const cd = cds[Math.floor(i / 2)];
    const weight = [2200, 1450, 1950, 1680, 380, 160][i];
    return {
      flow_id: 'sintetico-' + i,
      cd,
      origin: cd,
      origin_uf: ufs[2 * Math.floor(i / 2)],
      destination: uf,
      destination_uf: uf,
      flow_type: 'cd_to_destination_proxy',
      monthly_weight_kg: weight,
      annual_weight_kg: 12 * weight,
      annual_revenue: weight * 120,
      monthly_revenue: weight * 10,
    };
  });
  const distance_matrix = cds.flatMap((cd, j) =>
    flows.map((f, i) => {
      const km = f.cd === cd ? 95 + 30 * i : 390 + 85 * ((i + 2 * j) % 5);
      return {
        ORIGEM: cd,
        UF_ORIGEM: ufs[2 * j],
        DESTINO: f.destination,
        UF_DESTINO: f.destination_uf,
        'Distancia(KM)': km,
        'Frete (R$/Kg)': 0.14 + km * 0.0008,
      };
    })
  );
  const baselineBundle = {
    model: { company_id: companyId, scenario_id: 'demo-base', active_cds: cds },
    flows,
    core_data: { distance_matrix },
    costs: {
      costs: {
        total_with_tax: 100000,
        storage_cost: 9450,
        inventory_cost: 10900,
        total_tax_impact: 52000,
      },
    },
  };
  const selectedScenario = {
    company_id: companyId,
    scenario_id: 'demo-rede-reduzida',
    base_scenario_id: 'demo-base',
    scenario_name: 'Varejo simulado · 3 para 2 CDs',
    changes: {
      active_cds: cds.slice(0, 2),
      closed_cds: [cds[2]],
      freight_multiplier: 1,
      demand_multiplier: 1,
      inventory_days: 60,
      wacc: 0.15,
      tax_mode: 'current',
      tax_regime: 'current',
    },
  };
  return { companyId, baselineBundle, selectedScenario };
}
