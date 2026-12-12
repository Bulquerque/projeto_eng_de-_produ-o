# Evidência externa e hipóteses de engenharia

## Onde termina a evidência

O simulador distingue três camadas. A base interna fornece os fluxos e o custo de referência. As séries externas descrevem condições de mercado. Os parâmetros de transferência e os limites operacionais representam escolhas de modelagem. As séries de mercado são congeladas para permitir reprodução da análise. Consulta em 12 de dezembro de 2026.

| Parâmetro | Evidência disponível | Hipótese e teste | O que permitiria estimar diretamente |
|---|---|---|---|
| Demanda da Empresa 1 | Peso mensal interno e [volume do comércio varejista, IBGE 8880](https://sidra.ibge.gov.br/tabela/8880) | Resíduos por UF e sazonalidade do varejo. Alternativa por segmento e escala de variância | Pedidos, rupturas, cancelamentos e peso por destino em vários anos |
| Demanda da Empresa 2 | Faturamento e classificação do cadastro. [Produção industrial por atividade, IBGE 8885](https://sidra.ibge.gov.br/tabela/8885) | Produção de cosméticos como proxy. [Varejo de farmácia e perfumaria, IBGE 8882](https://sidra.ibge.gov.br/tabela/8882) como alternativa com outro escopo | Receita deflacionada ou unidades, devoluções, preço e mix por canal |
| Frete | [Preço médio de revenda do diesel S10, ANP](https://www.gov.br/anp/pt-br/assuntos/precos-e-defesa-da-concorrencia/precos/precos-revenda-e-de-distribuicao-combustiveis/serie-historica-do-levantamento-de-precos) | Choque nacional nominal no multiplicador de frete. O [método da ANTT](https://www.gov.br/antt/pt-br/assuntos/cargas/politica-nacional-de-pisos-minimos-de-frete/como-calcular) distingue operação, distância e configuração do veículo. A proxy não calcula um piso aplicável a cada rota | Tarifas contratadas, veículo, eixos, combustível, carga útil, cláusula de reajuste e defasagem |
| Taxa de carregamento | [Meta Selic do Copom, BCB](https://www.bcb.gov.br/controleinflacao/historicotaxasjuros) e [unidade da série 432](https://dadosabertos.bcb.gov.br/dataset/432-taxa-de-juros---meta-selic-definida-pelo-copom) | Deslocamento em pontos percentuais. A meta de juros não identifica o WACC. A taxa central de 15% usada no experimento é uma premissa | Custo de dívida e de capital próprio, estrutura de capital, período, impostos e aprovação financeira |
| Estoque | Dias de referência do cenário e fórmula de carregamento | Dispersões de 5, 9 e 14 dias. Não há validação temporal interna dessas amplitudes | Estoque médio, saídas e lead time por CD, mês e família |
| Tributos | Regime selecionado e [LC 214/2025, texto atualizado](https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp214.htm) como referência normativa | Choque relativo sobre o impacto calculado. A lei não estima desvios de 2,5%, 4% ou 6% e este ensaio não valida enquadramento tributário | Memória de cálculo por operação, crédito, vigência, origem, destino, regime e conciliação fiscal |
| Capacidade | Carga mensal de referência e rotas elegíveis | Capacidade implícita pela utilização inicial. Ensaio de 70%, 80%, 90% e 95%, com e sem redistribuição | Volume processável por turno, calendário, restrições de doca, mão de obra e armazenagem |
| Serviço | Demanda atendida dividida pela solicitada | Meta experimental de 98% sobre o ano. A frequência de atingir a meta tem trajetórias como denominador | SLA, pedido completo e prazo prometido e realizado para medir OTIF |

## Como os choques públicos entram no modelo

Foram extraídos 60 meses de janeiro de 2021 a dezembro de 2025. A planilha [Brasil mensal da ANP](https://www.gov.br/anp/pt-br/assuntos/precos-e-defesa-da-concorrencia/precos/precos-revenda-e-de-distribuicao-combustiveis/shlp/mensal/mensal-brasil-desde-jan2013.xlsx) fornece preço médio de revenda em R$/litro, produto OLEO DIESEL S10. Da [API do histórico do Copom](https://www.bcb.gov.br/api/servico/sitebcb/historicotaxasjuros) seleciona-se a meta anual em vigor no último dia de cada mês. A média simples dos doze valores mensais dá o nível de cada ano. Para o IBGE usam-se as séries nacionais originais identificadas na [nota de calibração](calibracao-proxies.md). A média anual do índice representa o patamar setorial. Não houve deflação do diesel nem estimação de preços empresariais.

| Ano sobre anterior | Diesel S10 | Meta Selic, diferença em p.p. | Varejo geral | Produção de cosméticos |
|---|---:|---:|---:|---:|
| 2022 | +44,45% | +7,81 | +0,99% | −8,64% |
| 2023 | −12,56% | +0,63 | +1,71% | +4,55% |
| 2024 | +2,52% | −2,29 | +4,10% | −3,08% |
| 2025 | +2,71% | +3,60 | +1,58% | −11,33% |

Para diesel e índices, g = média do ano / média anterior − 1. Para juros, Δi = (meta média do ano − meta média anterior) / 100, com as metas de origem expressas em percentual anual. O repasse λ assume 0 no controle, 0,5 no cenário parcial ou 1 no integral. Esses valores delimitam situações de exposição e não foram ajustados a contratos. A hipótese integral pode ser severa porque o diesel corresponde a uma parcela do custo de transporte. O teste aplica os choques às duas redes, preserva os demais parâmetros e usa os mesmos números aleatórios.

- **P** desloca os centros do frete e da taxa para F × (1 + λg_diesel) e i + λΔi. A demanda agregada continua sob o perfil equilibrado. Os choques externos deslocam o centro, mantendo as dispersões de engenharia.
- **D** desloca o nível de demanda para Q × (1 + λg_setor). Mantém os resíduos mensais de M1 e a sazonalidade, com utilização de 90% e realocação. Custos unitários ficam fixos. O nível nacional é comum às UFs. A proxy alternativa do painel modifica a curva mensal, mantendo a série nacional principal para o choque anual.
- **Combinado** permite os três deslocamentos na interface. O relatório de estresse isola P e D para facilitar interpretação.

Quatro variações anuais não sustentam ajuste confiável de uma distribuição de choques anuais. As janelas de calibração e de estresse se sobrepõem. O ensaio é retrospectivo e condicional, sem pretensão de prever o ano ou validar o modelo fora da amostra. As probabilidades simuladas são condicionais ao choque escolhido. Não se atribuiu probabilidade de ocorrência aos anos.

## Fundamentos técnicos e limites

[Correia e Melo (2021)](https://doi.org/10.1007/s40314-021-01560-0) estudam localização e planejamento de capacidade sob incerteza. O estudo motiva tratar demanda e flexibilidade conjuntamente. O presente simulador fixa capacidades hipotéticas e permite redistribuição após observar o choque. Não resolve o mesmo problema de otimização nem estima capacidade ótima.

[Rossetti, Analysis of Inventory Systems](https://rossetti.github.io/RossettiInventoryBook/01-Chapter1.html) fornece o enquadramento de medidas de serviço em estoques. Aqui a cobertura se refere a volumes no horizonte anual. O modelo não acompanha ciclos de reposição nem verifica entrega pontual. Na Empresa 2 o peso é monetário, por isso a denominação precisa é cobertura de receita a preços constantes.

[Greenberg (2013), NASA, A Step-Wise Approach to Elicit Triangular Distributions](https://ntrs.nasa.gov/citations/20130013015) descreve elicitação de parâmetros triangulares. No painel, a opção manual exige mínimo, moda e máximo. Para uma aplicação empresarial, recomenda-se registrar o responsável, unidade, horizonte, evidência dos extremos e revisão independente. O ajuste M1 parte dos momentos dos resíduos setoriais. A escolha da família triangular continua sendo hipótese, confrontada com uniforme e lognormal sob os mesmos momentos. A cobertura limitada observada no teste de 2026 deve acompanhar os resultados.

## Reprodução

Com Python e Node instalados, execute `python scripts/external_references.py` para validar o calendário, o hash mensal, as transformações e os valores usados pelo painel. Para atualizar as fontes, instale openpyxl e execute o comando com `--refresh` em uma cópia de trabalho. A atualização altera o recorte e os hashes se os órgãos revisarem os dados. As URLs e hashes das respostas originais constam em `data/uncertainty/externas/fontes.json`. O recorte mensal está no pacote, que dispensa acesso à rede para conferir as contas.

Em ambiente autorizado, `node scripts/run_external_stress.mjs` produz `entregaveis/risco-pareado/estresse-externo.csv`. O arquivo tem duas empresas × dois modos × nove condições. Cada linha agrega 1.000 trajetórias com semente 42. A condição de controle de P corresponde à execução P de 1.000 trajetórias. A de D corresponde a D90R. As linhas não constituem 36 amostras independentes.
