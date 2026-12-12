# Calibração exploratória de proxies de demanda

## Escopo e reprodução

Esta nota descreve uma calibração de índices públicos do IBGE para parametrizar cenários de incerteza. E1 significa categorias anônimas de varejo e E2 significa cadastro de cosméticos. Os resultados são **proxies setoriais** e não observações nem estimativas da demanda empresarial.

Com Python 3 (biblioteca padrão) e as dependências Node instaladas pelo projeto, reproduza a partir da raiz:

```bash
python scripts/calibrate_demand.py --check
python scripts/calibrate_demand.py
```

`--check` recalcula em memória e verifica os artefatos gerados. A segunda chamada os grava e também atualiza `assets/js/phase3/demand-profiles.js`. Para refazer a coleta, preserve a atual e indique um diretório novo com `python scripts/collect_ibge.py --output data/uncertainty/ibge_nova_coleta`. A calibração lê `data/uncertainty/ibge`, portanto a nova coleta precisa ser copiada para esse caminho após preservar o snapshot atual. O coletor se recusa a sobrescrever diretório existente. A coleta é datada e pode mudar com revisões do IBGE. Os JSON arquivados permitem reprodução exata.

## Fontes e escolha

`collect_ibge.py` consulta a API SIDRA do IBGE, mensalmente de jan/2017 a out/2026, preserva respostas JSON, URLs, data/hora UTC e SHA-256 em `data/uncertainty/ibge/manifest.json`. Há consultas auxiliares para testar aderência e cobertura, além das duas séries centrais:

| Uso | Série calibrada | Justificativa e ressalva |
|---|---|---|
| E1 | PMC, tabela 8880, variável 7169, categoria 56734 (volume do varejo geral), Brasil e UFs | Índice amplo com série mensal nacional e cobertura por UF. A série não identifica a composição das categorias anônimas. A variável 7170, ajustada sazonalmente, não foi selecionada. |
| E1 alternativa | PMC, tabela 8882, variável 7169, categoria 90672 (supermercados, alimentos, bebidas e fumo), Brasil | Indicador de atividade mais específico. Sua aderência à composição de E1 precisa ser confirmada antes de substituir a série geral. |
| E2 | PIM-PF, tabela 8885, variável 12606, categoria 129221 (cosméticos, perfumaria e higiene pessoal), Brasil | CNAE 20.63, aderente ao cadastro de cosméticos. Mede produção industrial, que difere da venda e da demanda recebida pela empresa. |
| E2 alternativa | PMC, tabela 8882, variável 7169, categoria 103155 (farmácia, perfumaria e cosméticos), Brasil | Indicador pelo canal varejista e com escopo diferente. Serve para análise de sensibilidade à escolha da fonte. |

O coletor também registra PMC 8882 por UF/setor, PIM-PF 8888, indústria de bens de consumo 8889 e metadados das tabelas. PMC mede volume de vendas no varejo. PIM-PF mede produção física. As séries não medem kg, receita da empresa ou demanda latente. As definições podem ser conferidas na [API SIDRA do IBGE](https://sidra.ibge.gov.br/) e nas tabelas [8880](https://sidra.ibge.gov.br/tabela/8880), [8882](https://sidra.ibge.gov.br/tabela/8882), [8885](https://sidra.ibge.gov.br/tabela/8885), [8888](https://sidra.ibge.gov.br/tabela/8888) e [8889](https://sidra.ibge.gov.br/tabela/8889). Metadados arquivados e dimensões/categorias codificadas em `collect_ibge.py` permitem auditoria. Confira códigos e descrições antes de usar outra janela.

## Tratamento e fórmulas

O período está congelado em treino jan/2022–dez/2024 (36 meses), validação jan–dez/2025 e teste jan–out/2026. O intervalo 2017–2019 serve de referência histórica e 2020–2021 de período de estresse. Em cada série positiva, o script ajusta por MQO `log(y_t)=α_m + βt + erro_t`, com interceptos mensais e tendência comum, usando somente os índices do treino. A mesma especificação de treino estima os fatores sazonais `S_m=exp(α_m)/média_m(exp(α_m))`, cuja média é 1. O resíduo multiplicativo é `X_t=y_t/[exp(α_m+βt) × nível]`. O nível corresponde à média de `y_t/exp(α_m+βt)` no treino e centraliza X em 1. A função `decompose` aplica esses parâmetros do treino a cada janela de avaliação. Para o diagnóstico histórico, o ajuste é refeito exclusivamente em 2017–2019.

Modelo principal M1 usa `CV=sd(X_t)/média(X_t)` no treino e multiplicador triangular `Tri(a,m,b)`, com `a=1−√6·CV`, `m=1`, `b=1+√6·CV`. A média e a moda ficam em 1. A variância teórica da triangular coincide com a variância amostral pela fórmula `[(a−m)²+(a−b)²+(m−b)²]/36`. Se os parâmetros forem inviáveis, a execução falha. Para todas as quatro proxies são calculados perfis baixo, moderado e alto por bootstrap circular com blocos de 3, 6 e 12 meses e 2.000 réplicas, seed base 20261211. Os perfis usam P10/P50/P90 do CV em blocos de 6. As séries regionais da proxy principal de E1 também recebem esses ajustes por UF. M2 ajusta escala e forma aos quantis 5/25/50/75/95 com média fixada em 1. M3 amplia o suporte até os extremos de treino. Em uma simulação, aplique o multiplicador ao baseline e use `S_m` quando o horizonte mensal exigir sazonalidade explícita.

As métricas reportadas são CRPS aproximado por integração numérica da perda quantílica, cobertura empírica do intervalo P5–P95, observações fora do suporte triangular e erros de variância e média. São diagnósticos descritivos, sem teste de significância. `mean_error` é média prevista menos média observada. Correlações regionais usam postos transformados em escores normais. A média das 351 correlações entre 27 UFs é limitada a [0,1] para alimentar um fator comum. Esse escalar não estima a matriz regional completa.

## Resultados observados

| Proxy | CV treino; tendência anual estimada | Teste jan–out/2026: cobertura P5–P95; fora do suporte; erro de média; CRPS |
|---|---|---|
| E1 varejo geral | 1,15%; 2,93% | 40% (4/10); 2; +2,05%; 0,01616 |
| E1 supermercados (alternativa) | 1,69%; 4,17% | 10% (1/10); 7; +5,17%; 0,04221 |
| E2 PIM-PF cosméticos | 6,91%; 0,63% | 30% (3/10); 3; +14,34%; 0,10752 |
| E2 PMC farmácia/perfumaria/cosméticos (alternativa) | 2,38%; 5,98% | 80% (8/10); 0; +2,50%; 0,01789 |

O erro de média na tabela é previsto menos observado, calculado sobre os resíduos conforme o procedimento descrito. CRPS está na escala do índice normalizado. A validação de 2025 também é fraca para o varejo geral (cobertura 67%) e PIM-PF cosméticos (33%). A alternativa PMC de E2 teve cobertura de 83%. Os resultados mostram subcobertura em 2026, especialmente no indicador mais próximo da atividade industrial de E2. O período de estresse 2020–2021 também excede amplamente o suporte histórico em varejo. Os números apoiam cenários condicionais e análise de sensibilidade. Eles não validam uma distribuição preditiva empresarial.

## Integridade dos artefatos

SHA-256 dos principais insumos congelados:

| Arquivo | SHA-256 |
|---|---|
| `data/uncertainty/series_centrais.csv` | `811950832a3bb9fd15997c2d0ab6e87316bb30bebad79066fe0e9519e152b1b1` |
| `data/uncertainty/ibge/manifest.json` | `602d64b18f34053aae4c40524782eff21fe789960084927184843e07fedda0aa` |
| `varejo_uf.json` | `17789092e48ee5410254857169e016e1825a0c72a4e3fe84a4c630d028673681` |
| `varejo_setores_br.json` | `33825a362cbcb3e2c1a33f452d77fc6c7bc3d81188572b87039b048ef1f31537` |
| `industria_cosmeticos_especifica.json` | `e9c6f5b10ab8a60992b75ad68458c87d6ffd3c6c90702955bb3cb65f49887db9` |

O hash completo de cada resposta coletada consta no manifesto. Os perfis e diagnósticos gerados estão em `profiles.json`, `parameters.csv`, `calibration.json` e `validation.svg`. O hash do CSV é fixado no código e comparado série a série com a API arquivada.

## Limitações e referências metodológicas

Há 36 meses de treino e 10 meses no teste final. As coberturas têm grande incerteza amostral. A divisão temporal mantém 2025 e 2026 fora do ajuste dos parâmetros. A função `decompose` estima tendência, sazonalidade e nível apenas com a janela informada, que é 2022–2024 para avaliação e teste. O ajuste histórico usa somente 2017–2019. A tendência treinada é extrapolada nos períodos posteriores. Revisões estatísticas e mudanças estruturais podem alterar a série. A correlação entre UFs varia amplamente no varejo geral, com média 0,288, mínimo −0,332 e máximo 0,770. O fator comum simplifica essa dependência e requer diagnóstico na simulação. O bootstrap cobre incerteza amostral local e não contempla erro estrutural de proxy, mudança de regime ou divergência entre empresa e setor.

Para E1, a correspondência entre categorias anônimas e composição do varejo geral ou de segmento específico precisa de validação com pesos/receita e evidência autorizada. Para E2, o cadastro não conta produtos vendidos e o faturamento anual não informa sazonalidade mensal. Conversão de receita em kg exige evidência documentada. PMC e PIM-PF não observam vendas, estoque, demanda latente, capacidade ou nível de serviço da empresa. A transferência da volatilidade setorial como intervalo probabilístico empresarial requer fator de transferência, validação com histórico interno permitido e aprovação metodológica.

Referências verificáveis incluem [IBGE/SIDRA](https://sidra.ibge.gov.br/) e a [documentação da API SIDRA](https://servicodados.ibge.gov.br/api/docs/agregados?versao=3). Künsch, H. R. (1989), “The Jackknife and the Bootstrap for General Stationary Observations”, [DOI 10.1214/aos/1176347265](https://doi.org/10.1214/aos/1176347265), discute bootstrap para séries dependentes. O'Hagan, A. (2019), “Expert Knowledge Elicitation: Subjective but Scientific”, [DOI 10.1080/00031305.2018.1518265](https://doi.org/10.1080/00031305.2018.1518265), trata elicitação especializada. As relações de momentos da triangular são propriedades matemáticas e não validam essa distribuição como lei universal da demanda.
