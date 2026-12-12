# Custo, demanda e serviço em malhas pareadas

## Como usar

Abra [Monte Carlo no simulador local](http://localhost:8000/?company=empresa_mock#/network/scenarios/paired) para experimentar a rede fictícia de seis destinos. Para uma empresa protegida, desbloqueie a base, construa e simule uma malha em Cenários e abra Monte Carlo. A execução ocorre em um Web Worker no navegador. O JSON exportado contém as configurações, os resultados por trajetória e os diagnósticos da execução. Mantenha exportações empresariais em ambiente privado.

1. **Premissas** sorteia frete, demanda agregada, dias de estoque, taxa de carregamento e impacto fiscal. O choque vale por um ano, com um mês representativo repetido doze vezes.
2. **Demanda estocástica** varia a demanda mensal por destino e mantém os parâmetros de custo escolhidos. Consulte a [calibração](calibracao-proxies.md) e as [regras operacionais](demanda-servico.md).
3. **Combinado** usa a demanda mensal e os quatro choques de custo. O multiplicador agregado de demanda do cenário permanece fixo para evitar contar a incerteza duas vezes.

As dispersões dos perfis são hipóteses editáveis. Os choques normais são independentes entre premissas, com limites operacionais em `paired-inputs.js`. Dias e taxa usam desvios aditivos. Frete, demanda e impacto tributário usam desvios relativos. A taxa é decimal. A API também aceita séries históricas com procedência e pode reamostrar linhas conjuntas. A sensibilidade varia uma premissa por vez em torno do centro em uma malha com demanda determinística. A amplitude entre os dois custos mede o efeito local e depende do desvio escolhido.

## Desenho do experimento

A simulação usa números aleatórios comuns nas duas malhas, conforme o princípio de [Glasserman e Yao (1992)](https://pubsonline.informs.org/doi/10.1287/mnsc.38.6.884). A chave de sorteio inclui semente e trajetória. Cada par compartilha choques, condições fiscais e premissas selecionadas. A referência repõe os CDs ativos originais. A atribuição dá preferência ao CD original e depois à distância na Empresa 1 ou à participação na Empresa 2. A redistribuição usa apenas rotas elegíveis. Armazenagem permanece fixa por malha. Estoque acompanha o atendimento, sem acumulação entre meses. O multiplicador fiscal incide sobre o impacto calculado. A simulação preserva as aproximações tarifárias e fiscais do modelo.

Em cada trajetória, o atendimento anual é a razão entre os totais atendido e solicitado. A economia é 100 × (custo de referência − custo candidato) / custo de referência. Para entrar nessa estatística, as duas malhas precisam atingir a meta e ter a mesma falta por destino e mês, dentro da tolerância numérica. Sem pares elegíveis a economia fica indisponível. A probabilidade de economia positiva também é condicional. O custo médio, o P95 e a média da cauda superior usam todas as trajetórias válidas. A diferença contra o orçamento contábil fixo tem outro denominador e pode incluir mudanças de escopo.

Os intervalos de confiança da média e de Wilson medem erro de Monte Carlo sob as hipóteses adotadas. A estabilidade entre pontos de controle verifica variação da média de custo, P95, atendimento e probabilidade de economia positiva. A estabilidade numérica não resolve a baixa cobertura preditiva das proxies, a ausência de capacidade medida ou a conciliação tributária.

## Reprodução

Execute na raiz do repositório com dependências instaladas. Os dois últimos comandos exigem insumos protegidos e a senha local. Use uma pasta privada para os resultados.

```sh
python scripts/calibrate_demand.py --check
npm run quality:public
python scripts/audit_internal_demand.py
node scripts/run_paired_evidence.mjs --samples
```

O estudo em `entregaveis/risco-pareado` testa a retirada do CD de menor carga positiva. A escolha foi fixada antes da comparação. E0 e E1 representam o modelo anterior. P isola premissas. E2 a E6 acrescentam dimensões de demanda e capacidade. E7 combina as incertezas e repete o experimento com outra semente. E8 varia uma hipótese por execução. A comparação da referência consigo mesma deve produzir economia zero. As hipóteses de capacidade e o fechamento testado servem para investigar sensibilidade e requerem validação antes de orientar uma decisão operacional.
