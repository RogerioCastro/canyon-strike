# Canyon Strike — análise da referência de interface

Base: `reference.jpg` (2688×1512, 16:9).
Objetivo: um jogo original de navegador no gênero "shooter de rio com combustível", com visual próprio e moderno.

> **Nota sobre identidade.** O título público é **Canyon Strike**. A mecânica do gênero (rolagem, rio estreito, combustível, pontes) é usada livremente, mas o logotipo, a arte, os sons e as fases são próprios, sem referências a outros jogos. `NeoRiverRaid` fica só como nome interno da pasta.

## Decisões tomadas

| # | Tema | Decisão |
|---|---|---|
| 1 | Tecnologia | **3D com Three.js** (TypeScript + Vite). Ver §5 |
| 2 | Orientação | **Só paisagem** (16:9). Em celular em retrato, mostrar aviso "gire o aparelho" |
| 3 | Nome | **Canyon Strike** |
| 4 | Arma especial | **Bomba lançada para baixo**, com estoque limitado. Substitui os mísseis. Ver §4.1 |
| 5 | Modelos 3D | **Feitos em código** (geometria e texturas procedurais), sem arquivos GLB. Jato e emblema originais, insígnia fictícia |

---

## 1. Leitura geral da imagem

| Aspecto | O que a referência mostra | Implicação para o jogo |
|---|---|---|
| **Câmera** | Perseguição em 3ª pessoa, atrás e acima do jato (~35–45° de inclinação), com ponto de fuga no centro do topo | Não é top-down clássico: pede renderização **3D** (ou 2.5D com projeção em perspectiva) |
| **Cenário** | Cânion com paredões de rocha, pinheiros, rio sinuoso com corredeiras e espuma nas margens | O rio é o "corredor" jogável, os paredões são a área de colisão |
| **Estilo** | Realismo fotográfico com luz de fim de tarde, névoa atmosférica ao fundo | Num navegador o viável é **realismo estilizado** (low/mid-poly com boa luz, névoa e pós-processamento), não fotorrealismo |
| **Formato** | Paisagem 16:9 | Ao contrário do gênero clássico (vertical). Decidir se o jogo também suporta retrato (celular) |
| **Densidade** | ~10 ameaças simultâneas, tiros, explosões e esguichos na água | Ótimo como peça de marketing. No jogo real, a densidade precisa crescer de forma gradual por fase |

---

## 2. HUD (interface)

### 2.1 Estrutura

```
┌──────────────── painel superior (trapézio invertido) ────────────────┐
│  SCORE: 034,200     HI-SCORE: 150,000     STAGE: 03 (RIVER SECTOR)   │
└──────────────┐                                       ┌───────────────┘
               │      ✈ ✈ ✈ ✈  x 3   (sub-painel vidas) │
               └───────────────────────────────────────┘

                          (área de jogo livre)

               ┌──── painel inferior (trapézio) ──────┐
               │ FUEL  E [▮▮▮▮▮▮▮▮▮▮▮▯▯▯▯] F  ⏲  ⚠   │
               └──────────────────────────────────────┘
```

- **Superior** (~5% da altura): pontuação, recorde, fase com nome do setor.
- **Sub-painel de vidas** (~5%): ícones de jato + multiplicador.
- **Inferior** (~6%): barra de combustível segmentada (≈18 segmentos), ícone de velocímetro e alerta.
- Os painéis ocupam só o centro horizontal, e as laterais (paredões) ficam livres. **Boa decisão**: o HUD nunca cobre a água, onde está a ação.

### 2.2 Linguagem visual

| Elemento | Valor sugerido (amostrado/aproximado) |
|---|---|
| Fundo do painel | ardósia escura `#1B2630` a ~85% de opacidade, leve gradiente vertical |
| Borda/chanfro | linha clara `#6F8796` de 1–2 px, cantos em ângulo de 45° |
| Rótulos (SCORE, FUEL…) | azul acinzentado `#9FB8C6` |
| Valores numéricos | branco `#F2F5F7`, peso semibold |
| Combustível (cheio → vazio) | gradiente âmbar `#FFD25A` → `#F39A1E`. Segmentos vazios `#3A3A32` |
| Alerta | laranja `#FF6A1A` (triângulo com contorno) |
| Tipografia | sans condensada técnica: **Barlow Condensed**, **Rajdhani** ou **Oxanium** (Google Fonts, livres) |
| Números | dígitos tabulares e zeros à esquerda (`034,200`) para o texto não "pular" |

### 2.3 Inconsistências na referência (a resolver)

1. **Vidas**: há 4 ícones de jato **e** "x 3". Escolher um formato: só ícones (até 5) ou ícone único + contador.
2. **Velocímetro sem valor**: o ícone sugere velocidade, mas não mostra nada. Proposta: o ícone acende/gira conforme o acelerador, ou um mini-arco de 3 níveis (lento/normal/rápido).
3. **Alerta sempre visível**: deve aparecer só com combustível < 25%, piscando e com bipe. Com < 10% o bipe acelera e a barra fica vermelha.
4. **Barco com "FUEL" escrito** (à direita, próximo ao jato): confunde com os depósitos. Inimigos não devem ter o mesmo rótulo dos coletáveis.
5. **Separador de milhar com vírgula**: padrão EN. Decidir se haverá localização PT-BR (`034.200`).

### 2.4 HUD responsivo

- Implementar o HUD em **HTML/CSS sobre o canvas** (nítido em qualquer DPI, fácil de traduzir, `clip-path` para os trapézios).
- Escala por `min(vw, vh)`. Em retrato no celular, os três campos do topo viram duas linhas, e a barra de combustível ocupa a largura toda acima dos controles de toque.

---

## 3. Elementos de jogo identificados

| Elemento na imagem | Papel proposto | Observações |
|---|---|---|
| **Jato do jogador** (bimotor, cargas sob as asas) | Avatar. Tiro duplo de canhão (traçantes). Bomba como arma especial (§4.1) | Os pós-combustores servem de feedback de aceleração. As cargas sob as asas mostram quantas bombas restam |
| **Helicópteros** | Inimigo aéreo, movimento lateral em zigue-zague | Lugar natural para tiro inimigo nas fases avançadas |
| **Lanchas-patrulha** (com esteira de espuma) | Inimigo de água, cruzam o rio ou sobem contra o jogador | A esteira ajuda a ler a trajetória: bom para a jogabilidade |
| **Ponte treliçada com veículos** | Marco de fim de setor / checkpoint. Destruí-la avança a fase | Veículos na ponte = pontos bônus |
| **Depósitos de combustível** em plataformas nas margens | Reabastecimento ao sobrevoar. Atirar neles dá pontos, mas perde-se o combustível | **Ficam junto às margens**: obrigam o jogador a se aproximar do perigo. Ótima tensão de risco × recompensa |
| **Esguichos na água** | Feedback de tiro que errou | Barato e muito eficaz |
| **Explosões** com faíscas e fumaça | Feedback de acerto | Partículas + bloom + leve tremor de câmera |
| **Paredões / margens** | Colisão = perda de vida | A largura do rio é o principal controle de dificuldade |

---

## 4. Proposta de mecânica (núcleo)

1. **Rolagem contínua** para frente. O jogador controla **posição lateral** e **velocidade** (acelerar/frear), dentro de uma faixa mínima–máxima.
2. **Combustível** cai com o tempo (mais rápido ao acelerar). Sobrevoar um depósito reabastece de forma gradual, com som de enchimento.
3. **Colisão** com margem, inimigo ou ponte não destruída = perda de vida. Ao voltar, o jogador recomeça na última ponte destruída.
4. **Setores**: cada setor termina numa ponte. A fase ("STAGE 03 – RIVER SECTOR") agrupa N setores e troca o bioma (cânion de pinheiros → desfiladeiro árido → rio nevado → zona industrial noturna).
5. **Pontuação**: helicóptero 60, lancha 30, veículo na ponte 100, ponte 500, depósito destruído 80 (valores de partida, a balancear). Vida extra a cada 10.000.
6. **Dificuldade progressiva**: rio mais estreito, mais curvas e ilhas, inimigos mais rápidos, depósitos mais espaçados.
7. **Geração do rio**: procedural, com semente fixa por fase. Assim o percurso é sempre igual na mesma fase (memorizável) e há modo "infinito" com semente aleatória.

### Legibilidade em perspectiva (ponto crítico)

Na referência, os objetos ao fundo ficam minúsculos. Numa câmera inclinada, o jogador **vê menos distância à frente** do que num top-down. Medidas:
- Inclinação moderada (~50–55° em relação ao horizonte, mais próxima de "vista de cima" do que a imagem) e FOV estreito (~35–45°).
- Névoa só bem ao fundo, nunca na faixa de reação (≈2–3 s à frente).
- Inimigos com **contorno/realce** sutil (rim light ou outline) para destacar do cenário verde/cinza.
- **Hitbox 2D** no plano da água (x, z), independente da altura visual do modelo.

### 4.1 Bomba especial

**Conceito:** uma carga pesada lançada para baixo. Cai à frente do jato, num arco, e explode em área ao tocar a água ou o solo. É a resposta para situações em que o canhão não basta: ponte reforçada, comboio de lanchas, bateria antiaérea na margem.

| Regra | Proposta inicial |
|---|---|
| Estoque | Começa com **3**, máximo **5** |
| Recarga | +1 a cada ponte destruída. +1 em caixa de suprimento rara, que flutua no rio |
| Trajetória | Cai cerca de **1,2 s à frente** do jato (a distância cresce com a velocidade). Um **retículo no chão** mostra o ponto de impacto enquanto o botão está pressionado. Soltar o botão lança a bomba |
| Área | Raio de ~1/4 da largura média do rio. Destrói tudo que está **na água ou no chão** dentro da área |
| Não atinge | Helicópteros e outros alvos aéreos (esses continuam sendo do canhão). Assim a bomba não vira "botão de limpar a tela" |
| Ponte | Algumas pontes são **reforçadas**: aguentam o canhão e só caem com bomba. Se o jogador chegar sem bomba, ainda pode derrubá-las com tiros concentrados, mas leva vários segundos |
| Depósitos | Uma bomba perto de um depósito também o destrói. O jogador precisa mirar com cuidado para não perder o combustível |
| Bônus | Vários alvos numa mesma explosão multiplicam os pontos (×2 para 2 alvos, ×3 para 3 ou mais) |
| Recarga entre lançamentos | 1,5 s, para impedir lançamento em sequência |

**Feedback visual e sonoro:**
- Assobio de queda + sombra da bomba crescendo na água.
- Explosão com coluna d'água alta, onda de choque circular na superfície, leve tremor de câmera e um *flash* curto no bloom.
- Peixes e destroços na superfície são opcionais, mas reforçam o impacto.

**HUD:** no painel inferior, à direita da barra de combustível, trocar o ícone de velocímetro (que não tinha função) por **ícones de bomba + contador** (`💣 x3`). Com estoque zero, o ícone fica cinza. Ao ganhar uma bomba, o ícone pulsa em âmbar.

**Controles:**

| Ação | Teclado | Gamepad | Toque |
|---|---|---|---|
| Mover | ← → / A D | Analógico esquerdo | Joystick virtual (lado esquerdo) |
| Acelerar / frear | ↑ ↓ / W S | Analógico esquerdo (vertical) | Joystick virtual (vertical) |
| Canhão | Espaço / J | A / gatilho direito | Botão grande (direita) |
| Bomba (segurar = mirar, soltar = lançar) | Shift / K | B / gatilho esquerdo | Botão menor acima do de tiro |
| Pausa | Esc / P | Start | Ícone no canto |

---

## 5. Stack técnica recomendada

| Camada | Escolha | Motivo |
|---|---|---|
| Linguagem/build | **TypeScript + Vite** | Dev server rápido, build estático para hospedar em qualquer lugar |
| Renderização | **Three.js** (`WebGLRenderer` no início. `WebGPURenderer` como opção futura) | Leve, maduro, bom suporte a GLTF, instancing e pós-processamento. Alternativas avaliadas: Babylon.js (mais completo, porém mais pesado) e PlayCanvas (ótimo desempenho, mas centrado no editor online). Three.js tem o melhor equilíbrio entre controle e tamanho do pacote |
| Modelos | GLB low/mid-poly (Blender), texturas KTX2/Basis | Carregamento rápido |
| Água | Shader próprio: normal maps rolando + espuma por distância à margem + reflexo simplificado | É o elemento visual mais importante da cena |
| Vegetação | `InstancedMesh` para pinheiros e rochas | Centenas de árvores com poucas *draw calls* |
| Pós-processamento | Bloom (traçantes, explosões, pós-combustores), vinheta, correção de cor quente | É o que dá o "tom" de fim de tarde da referência |
| Partículas | Sistema próprio com pool (fumaça, faíscas, esguichos, esteiras) | Controle de custo |
| Áudio | Web Audio API (ou Howler.js) | Motores, tiros, explosões, alerta de combustível |
| HUD/menus | HTML + CSS sobreposto | Ver §2.4 |
| Entrada | Teclado, Gamepad API, toque (joystick virtual + botões) | Tudo mapeado para as mesmas ações |

### Arquitetura

- **Loop com passo fixo** (60 Hz de lógica, render interpolado).
- **Mundo em blocos ("chunks")** de rio gerados à frente e reciclados atrás. O jogador fica parado perto da origem e o mundo se move (evita imprecisão de ponto flutuante em partidas longas).
- O rio é definido por uma **curva central + função de largura**. A mesma definição gera a malha (margens, paredões) e a colisão.
- **Object pools** para tiros, inimigos, partículas: zero alocação durante a partida.
- Estados: `Boot → Menu → Playing → Paused → Respawn → GameOver`.
- Persistência local (`localStorage`) para hi-score e opções.

### Orçamento de desempenho (alvo)

- 60 fps num notebook com GPU integrada e em celular intermediário (com preset "baixo").
- < 150 *draw calls*, < 300 mil triângulos visíveis, texturas totais < 64 MB.
- Presets de qualidade: sombras, densidade de árvores, bloom, resolução de renderização.

---

## 6. Direção de arte (para fugir da cópia e dar identidade)

- Manter da referência: **luz quente lateral, cânion verde/cinza, água verde-azulada com espuma branca, HUD militar em ardósia + âmbar**.
- Diferenciar: silhueta de jato **própria** (não copiar aeronaves reais com insígnias reais: a estrela da referência deve ser trocada por uma insígnia fictícia), facção inimiga com cor de identificação própria (ex.: oliva com faixas vermelhas), depósitos com logotipo fictício.
- Paleta por bioma, para variar sem novos modelos: só a luz, a névoa e as texturas do terreno mudam.

---

## 7. Roteiro sugerido

| Fase | Entrega |
|---|---|
| **0 – Protótipo cinza** | Rio procedural com cubos, jato controlável, colisão com margem, combustível. Valida câmera e legibilidade |
| **1 – Núcleo jogável** | Tiro, bomba, 2 inimigos (lancha, helicóptero), depósitos, ponte/checkpoint, vidas, pontuação, HUD |
| **2 – Visual** | Água com shader, paredões, árvores instanciadas, luz/névoa, partículas, pós-processamento |
| **3 – Conteúdo** | 4 biomas, curva de dificuldade, mais inimigos (veículos, baterias antiaéreas), áudio completo. *Feito: 4 ambientes, tiros inimigos, som sintetizado, controle por toque (antecipado da fase 4). Feito depois: bateria antiaérea blindada (só bomba) e jato inimigo de frente. Veículos no topo do cânion descartados (fora do alcance das armas)* |
| **4 – Polimento** | Menus, opções, controles de toque, presets de qualidade, PWA/offline, testes em dispositivos |

---

## 8. Próximas definições (menores)

1. Logotipo e paleta final da marca **Canyon Strike**.
2. Valores de pontuação e estoque de bombas: ajustar com testes de jogo na Fase 1.
3. ~~Origem dos modelos 3D~~: decidido, feitos em código (ver Decisões tomadas).
4. Dificuldade dos tiros inimigos: frequência, velocidade e distância de início (hoje 700 m) a calibrar com testes de jogo.
5. Música: o som atual é só de efeitos; decidir se haverá trilha (sintetizada ou licenciada).
