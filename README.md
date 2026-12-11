# Canyon Strike

Shooter em 3D para navegador (Three.js + TypeScript + Vite). Visão do projeto e decisões em [ANALISE.md](ANALISE.md).

**Jogar online:** https://rogeriocastro.github.io/canyon-strike/ — publicado automaticamente pelo GitHub Actions (`.github/workflows/deploy.yml`) a cada envio ao `main`. Na versão publicada o painel de ajuste começa fechado (tecla **G** abre).

## Rodar

```bash
npm install
npm run dev
```

Abra http://localhost:5173. `npm run build` gera a versão estática em `dist/`.

## Estado atual: etapa 3 (som, tiros inimigos, ambientes, toque)

**Etapa 0 — base**
- Rio procedural com semente fixa, gerado em blocos de 120 m à frente e descartado atrás.
- Jato com movimento lateral e controle de velocidade; colisão 2D com as margens.
- Combustível com consumo proporcional à velocidade; depósitos nas margens reabastecem ao sobrevoar. Cada depósito tem 3 tanques (≈ 16 m de comprimento): uma passagem em velocidade de cruzeiro rende ≈ 20% do tanque.
- HUD em HTML/CSS no estilo da referência; aviso "gire o aparelho" em retrato.

**Etapa 1 — combate**
- **Canhão duplo** (Espaço/J): traçantes, faíscas nos acertos e nos paredões, esguicho quando o tiro se perde na água.
- **Bomba** (Shift/K): segurar mostra o retículo no ponto de impacto; soltar lança. Explosão em área (raio 9 m) que atinge só alvos de água/solo. Vários alvos numa bomba multiplicam os pontos (×2, ×3). Estoque 3, máximo 5; +1 por ponte e por caixa de suprimento.
- **Inimigos**: lanchas (paradas ou cruzando o rio), helicópteros (patrulha lateral, imunes à bomba), caminhões sobre as pontes. Bater num inimigo destrói o jato.
- **Depósitos** podem ser destruídos (+80), mas aí deixam de reabastecer.
- **Pontes** a cada 1.200 m: são o checkpoint. Destruí-las avança o STAGE e vira o ponto de renascimento. A cada 3 pontes uma é **reforçada** (aviso na tela): aguenta ~3 s de canhão ou cai com uma bomba.
- Renascimento reconstrói o trecho: os inimigos voltam nos mesmos lugares (percurso memorizável) e as pontes já destruídas não voltam.
- Pontuação por alvo, vida extra a cada 10.000 pontos.

**Etapa 2 — visual**
- **Água** com ondas procedurais (sem texturas externas), faixas de espuma arrastadas pela correnteza e reflexo do céu.
- **Espuma animada** ao longo das margens e **esteira em V** atrás das lanchas.
- **Paredões** com saliências, estratos de rocha e veios ocre; grama e manta de folhas no topo; **pedras** na base e no alto; **pinheiros** de três camadas.
- **Luz de fim de tarde**: sol baixo à esquerda (sombras longas dos paredões e das árvores sobre o rio), céu de ambiente para os reflexos.
- **Pós-processamento**: brilho (bloom) em traçantes, chamas e explosões; gradação de cor quente/fria; vinheta; clarão de tela em impactos grandes.
- **Partículas**: bolas de fogo, faíscas, destroços, fumaça, gotas e névoa; clarão nos canhões; poeira nos tiros que acertam o paredão.
- Jato com entradas de ar e luzes de navegação; helicópteros com disco de rotor; pontes com quebra-mares e **peças fundidas** (de ~170 para ~110 chamadas de desenho por quadro).
- **Qualidade**: presets alto / médio / baixo no painel G e **ajuste automático** (desce um nível se o jogo ficar abaixo de ~42 fps por 2 s).

**Etapa 2½ — realismo (tudo feito em código, sem arquivos de modelo)**
- **Texturas procedurais** geradas em canvas: pintura com painéis, rebites, sujeira, escorridos e desgaste; concreto; asfalto; rótulo "FUEL"; emblema fictício.
- **Jato novo**: fuselagem por perfil de revolução, dorso cinza e ventre claro, naceles e entradas de ar, asas trapezoidais com bordas arredondadas, lemes duplos inclinados, cabine de vidro com verniz, bombas sob as asas.
- **Lancha** com casco em V por seções (loft), convés, cabine envidraçada, torre de canhão, corrimão e radar. **Helicóptero** com fuselagem arredondada, asas com casulos de foguete, esquis e rotor de cauda animado. **Caminhão** com 3 eixos e lona. **Depósito** com três tanques, flutuadores, faixas de perigo, escadas, guarda-corpo e tubulação. **Ponte** com laje de concreto, asfalto, meio-fio, longarinas e contraventamento.
- **Paredões** com granulado, estratos, rachaduras e relevo fino no shader (sem texturas); manchas na grama.
- **Água rasa** esverdeada nos 10 m junto às margens, sob a espuma.
- **Pinheiros** de cinco camadas irregulares que **balançam com o vento**; **arbustos**; pedras com facetas irregulares.
- **Oclusão de ambiente (AO)** opcional no painel G (Qualidade › oclusão): escurece contatos de pedras, pilares e a base do paredão. Fica desligada por padrão porque custa ~5 ms a mais.

Custo por quadro medido num Mac (tela 2048×1536, com leitura síncrona da GPU, que superestima um pouco): alto ≈ 13 ms, médio ≈ 6 ms, baixo ≈ 3 ms; alto + AO ≈ 19 ms. Orçamento de 60 fps: 16,7 ms. (A medição da etapa 2, de 8 / 3 / 1 ms, usou outro método e não é comparável diretamente.)

**Controle por mouse**
- Clique no jogo para começar: o cursor é capturado (Pointer Lock) e some.
- Mover para os lados leva o jato até a posição apontada (100 px de mouse ≈ 6 m de deslocamento, ajustável no painel G).
- Mover para frente/trás é uma **alavanca de aceleração** que fica onde foi deixada; a posição dela aparece como um traço âmbar no indicador **SPD**.
- Botão esquerdo atira; botão direito segura a mira da bomba e lança ao soltar.
- `Esc` solta o cursor e pausa; um clique volta ao jogo. Teclado e gamepad continuam valendo e têm prioridade quando usados.

**Etapa 3 — conteúdo**
- **Som sintetizado** em tempo real (Web Audio, sem arquivos): motor que acompanha a aceleração, canhão, explosões com grave, respingos, assobio da bomba caindo, tiro inimigo, projétil passando raspando, coleta, ponte destruída, alarme de combustível (mais rápido no nível crítico) e tique de abastecimento. Volume atenuado pela distância. Tecla **M** liga/desliga (lembra a escolha); volume no painel G.
- **Tiros inimigos** a partir de 700 m: helicópteros e metade das lanchas atiram quando estão 70–200 m à frente. Antes de cada disparo o inimigo brilha (0,45 s de aviso). O projétil é lento e brilhante e vai até onde o jato estava no disparo: andar ~8 m de lado basta para desviar. A frequência e a velocidade aumentam com a dificuldade (ver "Dificuldade por setor"). Um acerto derruba o jato ("ATINGIDO POR FOGO INIMIGO"). Logo após renascer, há um trecho sem tiros.
- **Quatro ambientes**, um por setor entre pontes, em ciclo: **Canyon** (fim de tarde), **Mesa** (rocha vermelha, poucas árvores, luz forte), **Alpine** (rocha cinza, neve no topo, água fria) e **Jungle** (mata densa, água esverdeada). A troca é misturada em volta de cada ponte: cores do terreno, pedras, árvores, arbustos, céu, névoa, sol e água. O HUD mostra o nome do setor.
- **Controle por toque**: aparece no primeiro toque. Arrastar na metade esquerda desvia (lados) e acelera/freia (cima/baixo), como o mouse; botões **FOGO** (segurar) e **BOMBA** (segurar para mirar, soltar para lançar) à direita; botão de pausa no canto. Um toque começa o jogo e tenta entrar em tela cheia na horizontal.

- **Mira da bomba** sempre bem à frente: ≈ 90 m na velocidade mínima, 128 m no cruzeiro, 190 m na máxima (`CONFIG.bomb.lead`).
- **Bateria antiaérea** (a partir do 2º setor): na beira do rio, numa base de concreto com sacos de areia. A torre acompanha o jato e dispara rajadas de 3 tiros depois do brilho de aviso. É **blindada**: o canhão só faz faíscas ("BLINDADO · USE A BOMBA"); a bomba destrói (150 pontos). Para acertar, voe perto da margem dela.
- **Jato inimigo** (a partir do 3º setor): desce o rio de frente, em ziguezague. Ao começar a vir, aparece "JATO INIMIGO À FRENTE" com som de aviso, e um **marcador vermelho na borda de cima** mostra a posição lateral dele enquanto ainda está fora da vista (~5 s). O canhão derruba (120 pontos); bater nele mata.
- Os novos inimigos usam um sorteio próprio: os inimigos antigos continuam nos mesmos lugares.

Custo por quadro na etapa 3 (mesmo método, trecho de transição entre ambientes com tiros): alto ≈ 15 ms, médio ≈ 6 ms, baixo ≈ 3 ms.

**Curvas do rio** (`CONFIG.world.riverBigWave/riverBigAmp/riverSmallWave/riverSmallAmp`): o rio é a soma de duas ondas suaves, agora longas e abertas (≈ 800 m e 300 m entre curvas). A curva mais fechada tem ≈ 10–13° (antes ≈ 30°), e o tiro reto, 100 m à frente, cai perto do paredão em 1–7% do percurso (antes 21–31%), com o rio tão sinuoso quanto antes. O jato continua apontando sempre reto. Os recordes por setor recomeçaram com o rio novo.

**App instalável e offline** (versão publicada):
- Fonte local (Barlow Condensed via `@fontsource/barlow-condensed`, licença OFL, só o subconjunto latino dos pesos 500/600/700); o jogo não faz mais nenhuma requisição externa.
- Manifesto (`public/manifest.webmanifest`) e ícones originais (`public/icon.svg` e PNGs 192/512/180): dá para instalar pelo navegador ("Instalar app" no Chrome/Edge, "Adicionar à Tela de Início" no Safari do iPhone/iPad). Abre em tela cheia, na horizontal.
- Cache offline: o build gera `sw.js` (plugin em `vite.config.ts`) com a lista exata dos arquivos. Depois da primeira visita o jogo abre sem internet. A página é buscada na rede quando há conexão, então cada nova publicação chega no próximo acesso (às vezes no segundo).
- O painel de ajuste (tecla G) só é baixado quando aberto: o código principal caiu de ~795 kB para ~766 kB.
- Para testar a versão de produção localmente: configuração `canyon-strike-build` (`npm run preview`, porta 4173).

**Placar dos 10 melhores** (`src/leaderboard.ts`): cada partida encerrada entra no placar salvo no aparelho, com pontos, setor alcançado, distância e data. O fim de jogo mostra a posição ("5º LUGAR NO PLACAR", "NOVO RECORDE · 1º LUGAR" ou "Fora dos 10 melhores") e a tabela com a partida destacada; o menu mostra a melhor partida. O recorde do HUD acompanha o 1º lugar.

**Versão 1.0** (acabamento para lançar):
- O menu mostra "Tiro aéreo sobre o rio" no lugar do rótulo de protótipo e a versão no canto (vem do `package.json`, injetada pelo `vite.config.ts`).
- Tela de carregamento com o título e uma barra animada, mostrada antes do código rodar e escondida depois dos primeiros quadros desenhados.
- Aviso "Nova versão disponível · ATUALIZAR" quando uma publicação nova chega com o jogo aberto (por exemplo, o app instalado voltando do segundo plano). Só aparece fora da partida (menu, pausa, fim de jogo) e só quando o código publicado é diferente do que está rodando.
- Para publicar uma versão nova com número novo, mude `version` no `package.json`.

**Dificuldade por setor** (`CONFIG.world.difficultyRamp/difficultyFull`, `CONFIG.enemyFire`): a cada ponte o jogo fica um pouco mais difícil, mais nos primeiros setores, até o máximo no 8º setor (no meio de cada setor: 1º ≈ 15%, 2º ≈ 39%, 3º ≈ 56%, 4º ≈ 69%, 6º ≈ 87%). Com a dificuldade:
- os tiros inimigos ficam mais rápidos (32 → 50 m/s: a 150 m chegam em ~1,7 s em vez de ~2,1 s) e mais frequentes (primeiro disparo mais cedo, alcance de 200 → 225 m, mais lanchas com artilheiro); o aviso antes do disparo continua 0,45 s;
- o rio ganha **gargantas**: trechos aleatórios de 140–260 m em que ele aperta e depois volta a alargar (`CONFIG.world.narrow*`). Nunca há duas seguidas. Elas aparecem mais vezes e ficam mais apertadas com a dificuldade: ≈ 0,4 por setor no 1º (cobrindo ~5% do rio, mínimo ~38 m) e ≈ 1,5 por setor do 7º em diante (~25% do rio, mínimo 25 m). Fora delas a largura normal cai pouco (78 → 62 m).
Medido com um piloto automático no mesmo rio: 15% a 50% mais tiros por setor que antes (por exemplo 22 → 26 no 4º e 22 → 33 no 7º).

**Música** (`src/music.ts`): trilha original gerada em tempo real, sem arquivos. Um tema por ambiente — Canyon (ré dórico, 112 bpm), Mesa (mi frígio dominante, 120 bpm, com suingue), Alpine (lá eólio, 100 bpm, arpejo de sino), Jungle (sol dórico, 126 bpm, com tons) —, trocado no começo do compasso ao mudar de setor. Camadas por intensidade: pad e baixo; + bumbo e chimbal (1º setor); + caixa e arpejo (2º e 3º); + melodia (4º em diante). Um jato inimigo vindo sobe uma camada por 8 s. Melodias geradas com sorteio de semente fixa, em frases A A B A. Na pausa a música fica abafada e mais baixa; no menu e no fim de jogo, mais calma; ao ser abatido ela some por um instante. Volume próprio no menu de opções (padrão 60%); a tecla M desliga tudo.

**Resultado do setor**: ao cruzar a ponte destruída que fecha um setor, um quadro entra pela esquerda (sobre o paredão, sem pausar nem tapar o rio) e fica 7 s (`CONFIG.sectorReportSeconds`). Mostra pontos no setor, inimigos abatidos, depósitos preservados, bombas usadas, combustível abastecido, tempo e vidas perdidas ("SEM PERDER VIDAS" quando zero), e o recorde de pontos daquele setor, salvo no navegador ("NOVO RECORDE DO SETOR" quando bate). As mortes no meio do setor continuam contando: o setor só fecha ao cruzar a ponte. Na **pausa** o quadro aparece sempre (o último setor concluído ou, antes da primeira ponte, o setor em andamento), e o texto da pausa vai para a direita para não ficar sob ele. A opção "Resultado ao cruzar a ponte" (EXIBIR/OCULTAR) desliga só a aparição durante o jogo.

**Menu de opções** (botão OPÇÕES no menu e na pausa, ou tecla **O**): volume geral, volume da música, som liga/desliga, qualidade (automática, alta, média, baixa), inclinação (25–70°, padrão 25°) e distância (60–130 m, padrão 110 m) da câmera, exibir ou ocultar o resultado ao cruzar a ponte, sensibilidade lateral e de aceleração do mouse e do toque, inverter frente/trás. Cada mudança vale na hora e fica salva no navegador (`localStorage`); "Restaurar padrão" volta aos valores de fábrica. No celular deitado a tela cabe sem rolar. Ao mudar a câmera, o ponto que ela mira à frente se ajusta sozinho para o jato ficar sempre na mesma altura da tela.

Painel de ajuste (tecla **G**, para desenvolvimento): câmera, névoa, invencibilidade, combustível/bombas infinitos, "ir para a próxima ponte", semente do rio, som (volume, liga/desliga), qualidade (preset, bloom, sombras, AO).

## Estrutura

| Arquivo | Papel |
|---|---|
| `src/config.ts` | Todos os valores de ajuste (velocidades, armas, pontos, dificuldade) |
| `src/river.ts` | Definição do rio (centro, largura, relevo, pontes) — fonte única para malha e colisão |
| `src/world.ts` | Blocos de terreno, espuma das margens, árvores e pedras instanciadas; avisa quando um bloco nasce |
| `src/entities.ts` | Inimigos, depósitos, caixas e pontes: geração por bloco, movimento, consultas de colisão |
| `src/weapons.ts` | Canhão (traçantes instanciados) e bombas com retículo |
| `src/effects.ts` | Partículas (fogo, faíscas, fumaça, gotas), colunas d'água, ondas de choque — pools fixos |
| `src/water.ts` | Shaders da água, espuma e esteiras; céu de ambiente |
| `src/post.ts` | Pós-processamento (bloom, gradação, vinheta) e presets de qualidade |
| `src/models.ts` | Modelos inimigos e cenário; montados uma vez, fundidos por material e clonados |
| `src/geom.ts` | Utilitários de geometria: revolução, superfícies com borda, casco por seções, tubos, caixas com UV em metros |
| `src/textures.ts` | Texturas procedurais (pintura, concreto, asfalto, rótulos, emblema) |
| `src/jet.ts` | Jato do jogador |
| `src/main.ts` | Ciclo de jogo (passo fixo de 60 Hz), estados, combate, câmera, painel de ajuste |
| `src/hud.ts`, `src/style.css` | Interface |
| `src/input.ts` | Teclado, gamepad, mouse (Pointer Lock) e toque |
| `src/music.ts` | Trilha sonora gerada: sequenciador, temas por ambiente e instrumentos |
| `src/sectorstats.ts` | Estatísticas por setor e recordes por setor |
| `src/settings.ts`, `src/options.ts` | Preferências do jogador (salvas no navegador) e tela de opções |
| `src/audio.ts` | Som sintetizado (motor, armas, explosões, alarmes) |
| `src/enemyfire.ts` | Tiros inimigos: aviso, projéteis, colisão e quase-acertos |
| `src/biomes.ts` | Ambientes por setor (paletas, vegetação, atmosfera) e mistura entre eles |
