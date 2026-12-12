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

## Duas perguntas de pesquisa

**P. Quanto o custo e a economia variam sob incerteza das premissas anuais?** As três execuções P_conservative, P_balanced e P_broad usam 20.000 trajetórias cada, sem restrição de capacidade, choque mensal ou sazonalidade. Reutilizam a semente 42. A rede, as médias de entrada e os números aleatórios são mantidos. O experimento varia as dispersões em conjunto. Para separar efeitos, a análise local altera um fator por vez e a análise de Spearman calcula a associação monotônica nos sorteios conjuntos. Os postos empatados recebem o posto médio. Uma variável constante não admite correlação. A correlação com a economia considera apenas pares elegíveis, sujeitos a seleção pelo serviço.

| Variável | Conservador | Equilibrado | Amplo | Limites após sorteio |
|---|---:|---:|---:|---|
| Frete | 4,5% | 8% | 12% | 0,6 a 1,8 vezes o centro |
| Demanda agregada | 3,5% | 7% | 10% | 0,6 a 1,6 vezes o centro |
| Estoque | 5 dias | 9 dias | 14 dias | 0 a 365 dias |
| Taxa de carregamento | 1,2 p.p. | 2 p.p. | 3 p.p. | 0 a 100% |
| Impacto tributário | 2,5% | 4% | 6% | 0,70 a 1,35 vezes o impacto |

Os desvios e limites são hipóteses de engenharia herdadas do simulador para testes de sensibilidade. Eles não foram estimados das séries do IBGE nem validados como volatilidade empresarial. As variáveis multiplicativas recebem choque relativo à base. Dias e taxa recebem choque aditivo. Valores fora dos limites são fixados nas bordas, o que pode alterar os momentos finais. O painel reporta média e desvio amostral realizados e o número de cortes. Para recalibrar, seriam necessárias séries internas comparáveis de frete por unidade e rota, consumo, cobertura de estoque, custo de capital e impacto efetivo por regime.

**D. Quanto a capacidade e a realocação protegem o serviço sob demanda incerta?** O desenho D cruza quatro utilizações com duas políticas. D70, D80, D90 e D95 representam 70%, 80%, 90% e 95% de utilização inicial. F mantém a alocação prioritária após o fechamento. R permite redistribuir o excedente. Cada célula usa as mesmas 1.000 trajetórias de demanda mensal, M1, sazonalidade ativa, dependência espacial automática e sem persistência temporal. As premissas de custo unitário ficam fixas. O custo total varia com volumes e rotas. Os sorteios são comuns às políticas e níveis de utilização, logo as células não são amostras independentes.

A relação capacidade = carga inicial / utilização implica margens sobre a carga de 42,86%, 25%, 11,11% e 5,26%. A margem é local a cada CD. Rotas, geografia e canais diretos podem impedir o aproveitamento de capacidade ociosa. As taxas de utilização são hipóteses dimensionais. Uma calibração operacional exigiria capacidade por turno, dias trabalhados, produtividade e gargalos de expedição. O atendimento aqui é fração da demanda coberta. A meta de 98% é um limiar experimental, sem garantia de pontualidade, OTIF ou nível contratual.

**E7. Verificação conjunta.** A análise combinada acrescenta choques de custo ao modelo mensal. Não se somam resultados ou tamanhos amostrais das três análises para aumentar a precisão. A mesma semente tem a função de reduzir ruído nas diferenças.

Consulte também as [fontes externas e hipóteses de engenharia](fontes-engenharia.md).
