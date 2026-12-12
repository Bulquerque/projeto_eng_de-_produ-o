# Demanda e nível de serviço

## Contrato

A simulação de demanda combina uma lei marginal positiva, fatores sazonais mensais e choques espaciais com cópula gaussiana. As streams são endereçadas por semente, trajetória, mês e destino, de modo que a ordem de avaliação de rotas não altera os sorteios. Os perfis e parâmetros vêm do catálogo de incerteza e o fator de transferência é um cenário explícito.

O método M1 é triangular simétrica em torno de 1 e conserva média e moda quando seus limites são admissíveis. A sazonalidade tem doze fatores positivos normalizados. `rho` controla o componente espacial comum e `temporalRho` a dependência temporal. Valores escolhidos pelo cenário são hipóteses de sensibilidade e não estimativas observadas.

## Leis marginais e controle de dispersão

A interface oferece três leis. A triangular usa os limites mínimo, moda e máximo. A uniforme usa os mesmos média e variância calculados a partir dos parâmetros triangulares, com suporte entre `média−√(3·variância)` e `média+√(3·variância)`. A execução rejeita a uniforme quando seu limite inferior fica abaixo de zero. A lognormal também preserva média e variância da triangular. Seus parâmetros são `σ²=ln(1+variância/média²)` e `μ=ln(média)−σ²/2`, com quantil `exp(μ+σz)` para escore normal `z`. Com variância zero, qualquer lei retorna o valor médio constante.

O controle de variância relativa vai de 0% a 400%. O fator de amplitude aplicado aos parâmetros triangulares é `λ=√(percentual/100)`. Cada limite é transformado por `x'=1+λ(x−1)`, o que multiplica a variância por `λ²` em torno do centro 1. Portanto 100% preserva a dispersão do perfil e 400% dobra o desvio padrão. O valor 0% colapsa os parâmetros em 1. As leis uniforme e lognormal são então parametrizadas pelos momentos da triangular transformada. O ajuste de proxy, inclusive por UF, fornece o perfil de partida.

Na configuração manual, os valores mínimo, moda e máximo substituem o perfil nacional/regional. A média pode se afastar de 1. O controle de variância e o fator de transferência são fixados em 100% e a seleção de ajuste por UF é desativada. A sazonalidade e dependências configuradas continuam aplicáveis. A interface só expõe os limites manuais com a lei triangular selecionada.

Os perfis M1, P10/P50/P90 do bootstrap, M2 e M3 correspondem a larguras diferentes da triangular e podem ser selecionados antes do controle de variância. Os fatores sazonais multiplicam o sorteio mensal quando a opção de sazonalidade está ativa. Como as séries usadas para calibrar os perfis têm baixa cobertura fora da amostra, esses controles definem cenários de sensibilidade condicionais.

## Rotas, capacidade e recourse

Para cada destino, elegibilidade usa distância e tarifa disponíveis no conjunto de rotas da primeira empresa; na segunda, apenas pares filial-destino presentes nos fluxos observados. Distância, UF ou proximidade geográfica, isoladamente, não criam uma rota.

Capacidade pode ser explícita, inferida por uma utilização presumida aplicada à carga de referência, ou ilimitada. Capacidade zero é válida; CD sem referência não recebe capacidade inferida. O atendimento primário respeita a rota incumbente. Sobrecargas são rateadas proporcionalmente e a demanda residual pode ser realocada por rotas elegíveis com capacidade remanescente. O algoritmo busca aumentar atendimento, sem alegar minimização de custo.

O resultado conserva a demanda: atendido mais não atendido iguala demandado, com detalhamento por destino e por CD. Fill rate usa kg para a primeira empresa e receita para a segunda; receita não é conversão para peso. Cobertura por distância não representa OTIF ou SLA observado.

## Limites de interpretação

Dados empresariais de um mês não identificam variabilidade mensal anual. A operação com demanda estocástica é uma trajetória de demanda e capacidade sem estado de estoque/backlog entre meses. Taxas de capacidade presumida e parâmetros proxy devem ser apresentados como cenários condicionais. A validação pública deve usar apenas fixtures sintéticas; testes de bundles protegidos permanecem locais.
