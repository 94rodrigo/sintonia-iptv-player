# Design system

Os valores estão em `app/src/styles/tokens.css`; os componentes, em `app/src/ui/components`. A tela **Configurações → Componentes e mensagens** mostra letras, cores, espera, tela vazia e todos os erros. Ela não aparece para quem usa o app: para vê-la, rode `localStorage.setItem('sintonia:review', '1')` no console e reabra Configurações.

## Ideia

Sintonia é o ato de achar a estação. A interface se comporta como o **dial de um rádio**:

- **O vidro** é verde-petróleo escuro.
- **A luz** acende só o item focado. Nada mais na tela usa essa cor.
- **O ponteiro** coral marca sempre "agora": o ponto do programa, do filme ou do dial. Nunca é enfeite.
- **O olho mágico**, a válvula verde dos rádios antigos, representa toda espera.

Tudo ao redor é quieto: placas retas, sem sombra nem gradiente decorativo.

## Princípios

1. O foco é o cursor: sempre visível, nunca perdido.
2. Uma ação principal por tela.
3. Legível a 3 metros, sem esforço.
4. Conteúdo primeiro, decoração depois.

## Tela

- 1920x1080, com margem segura de 96 px nas laterais e 54 px em cima e embaixo (5%).
- Espaçamento em múltiplos de 8 px.

## Cores

| Token | Valor | Uso | Contraste sobre `bg` | Sobre `surface` | Sobre `raised` |
|---|---|---|---|---|---|
| `--color-bg` | `#0f2227` | Fundo | | | |
| `--color-surface` | `#1b343b` | Placas: botões, linhas, painéis | | | |
| `--color-raised` | `#26444c` | Ação principal e avisos | | | |
| `--color-border` | `#75929b` | Contorno de controles e escalas | 5,0:1 | 4,0:1 | 3,1:1 |
| `--color-text` | `#f4f0e6` | Texto | 14,4:1 | 11,5:1 | 9,2:1 |
| `--color-text-muted` | `#b0c2c6` | Texto secundário | 8,9:1 | 7,1:1 | 5,7:1 |
| `--color-accent` | `#ffdf9e` | **Só foco** | 12,8:1 | 10,2:1 | 8,1:1 |
| `--color-needle` | `#ff7a5c` | **Só "agora"** | 6,4:1 | 5,1:1 | 4,1:1 |

Sobre a luz do foco: texto `--color-ink` (12,2:1), secundário `--color-ink-muted` (7,0:1) e ponteiro `--color-needle-on-light` (4,8:1).

- A ação principal só tem a placa um tom mais clara. Nada além do foco pode brilhar.
- Cor nunca é o único indicador. O item escolhido tem um "✓"; o erro tem ícone e texto.

## Tipografia

**Barlow** (OFL-1.1, embutida no pacote), inspirada em placas de estrada, feitas para leitura à distância. **Barlow Semi Condensed** fica para números, horários e o dial. As fontes do sistema da TV são a alternativa, inclusive para alfabetos que a Barlow não tem.

| Token | Tamanho | Uso |
|---|---|---|
| `--font-size-display` | 72 px | Abertura e nome em destaque |
| `--font-size-title` | 48 px | Título de tela |
| `--font-size-heading` | 38 px | Seção |
| `--font-size-body` | 32 px | Texto e listas |
| `--font-size-caption` | 26 px | Apoio. Nada é menor |

## Foco

- **Botões, linhas e campos:** a placa inteira acende. Botões ganham também um anel afastado (`--focus-ring`).
- **Imagens:** anel e título aceso, sem cobrir a figura.
- O anel é feito com `box-shadow`: no Chromium 68, `outline` não acompanha cantos arredondados.
- Use `:focus`. `:focus-visible` não existe no Chromium 68.
- Clicar em área vazia não tira o foco. Se o item focado sumir, o mais próximo assume na hora; se era a ação principal, assume a nova ação principal (`focus/keepFocus.ts`).

### Magic Remote

- Passar sobre um item move o foco para ele (`focus/pointer.ts`, um só lugar para o app todo). Não existe estilo `:hover`, para nunca haver dois itens destacados.
- O ponteiro nunca rola a tela; a roda rola a área sob ele. Nas fileiras, há um ‹ e um › clicáveis nas pontas quando existem mais cartões daquele lado. As setas do controle não param neles.
- Nas categorias, o ponteiro só destaca. A troca é no clique, para poder atravessá-las a caminho da lista.
- Na lista de canais, os detalhes ao lado só mudam depois de 0,3 s sobre o mesmo canal. Assim o ponteiro chega a "Favoritar" sem trocar de canal no caminho.
- O que está atrás de um painel não reage. Clicar fora do painel o fecha.
- `platform/input.ts` descarta movimentos de um ponteiro parado e reconhece tecla segurada mesmo que a TV não avise. Nenhuma tela precisa tratar isso.

### Campos de texto

As setas param na moldura do campo, não no `<input>`, porque a TV abre o teclado assim que um `<input>` recebe foco. OK entra; OK ou Voltar sai. Ao entrar, o campo sobe para o topo, porque o teclado cobre a parte de baixo.

### Navegação por setas

`focus/spatial.ts` leva ao item mais próximo naquela direção. Marcas no HTML ajustam o comportamento:

| Marca | Efeito |
|---|---|
| `data-focus-scope` | Diálogo ou painel: as setas não saem dele |
| `data-focus-group` e `data-group-entry` | Entrar no grupo leva ao item escolhido, não ao mais próximo |
| `data-focus-side` | Menu lateral: nunca conta como "abaixo" ou "acima" do conteúdo |
| `data-scroll` (`x` ou `y`) e `data-scroll-section` | Área que rola para mostrar o item, com o título da seção |
| `data-focus-id` | Item para onde Voltar devolve o foco |
| `data-autofocus` | Onde o foco começa |
| `data-stage-focus` | Sobre o vídeo: controles ou aviso que recebem o foco ao aparecer |

**Conteúdo que chega depois** (`ui/navigation.tsx`): `useFocusOnArrival` põe o foco na tela que substitui a de espera, no item de antes se for uma volta. `useFocusOnLateArrival` devolve o foco a uma parte atrasada, como os episódios, se o usuário ainda estiver no item que a representou.

## Voltar

- Uma pressão sobe um nível: fecha o painel ou diálogo, sai do teclado, volta à tela anterior com o mesmo item focado.
- No vídeo com imagem, a primeira pressão recolhe os controles, também em pausa, e a seguinte sai. Enquanto o vídeo abre ou mostra um erro, sai direto. Mexer o ponteiro no segundo seguinte não traz os controles de volta, porque apertar Voltar balança o Magic Remote. Se eles voltarem só por causa do ponteiro, Voltar sai.
- De qualquer seção do menu, vai ao Início. No Início, a TV assume.
- Com alterações não salvas, pergunta antes de sair.

## Padrões de tela

- **Listas e grades** (`VirtualGrid`): desenham só o que aparece. O item ativo para na mesma altura, e o conteúdo desliza sob ele. Canal +/− pula uma página.
- **Categoria, lista e detalhes** ficam lado a lado. As setas laterais trocam de coluna.
- **Player:** os controles somem 6 s depois da última ação, ou com Voltar, e só com imagem na tela. Enquanto o canal abre ou reconecta, eles ficam. A primeira tecla só os traz de volta; as exceções são as que já agem sozinhas, como trocar de canal e avançar.
- **Vídeo atrás da tela.** A imagem fica por baixo de tudo: nada com fundo pode cobrir o lugar dela (`VideoSlot`). A prévia não tem moldura.
- **Estados do canal:** abrindo e reconectando usam o olho mágico no centro; uma parada curta, só um aviso no canto, com a última imagem à vista. Na prévia, o aviso fica sobre as iniciais do canal.
- **Troca de canal:** ↑ é o próximo e ↓ o anterior, como Canal + e −. Depois do último vem o primeiro, também no dial. Com o Magic Remote, clicar em uma estação ou girar a roda sobre o dial troca de canal. Com um erro na tela, as setas continuam trocando.
- **Início:** o último canal em destaque; abaixo, "Continuar assistindo", canais favoritos, e filmes e séries favoritos, até 20 por fileira. Fileira vazia não aparece. Sem nada disso, um convite para explorar a lista. Um cartão de "Continuar assistindo" abre direto no vídeo. O último cartão dessa fileira, "Tirar títulos", abre um painel com todos eles: OK tira, e OK de novo desfaz. Com mais de cinco títulos, esse cartão some da vista, e a mesma ação aparece também ao lado do nome da fileira. Nada muda de lugar com o painel aberto. O ponto em que o usuário parou fica guardado, por isso não há pergunta antes, e o título volta à fileira quando é assistido de novo.
- **Fileiras e cartões** (`Row`, `Card`): canal tem imagem deitada (320 × 180); filme e série, em pé (220 × 300). O nome ocupa até duas linhas de 26 px. O que é preciso saber para escolher vem abaixo: programa, ano, episódio e minutos que faltam.
- **Página do filme:** pôster à esquerda; nome em até duas linhas, dados, ação principal, sinopse e elenco. Se já começou, a ação é "Continuar de 0:42", ao lado de "Do início".
- **Página da série:** a ação principal já é o episódio certo. Abaixo, temporadas e episódios lado a lado, como categorias e canais: a seta troca a temporada, e OK entra nos episódios. "Sobre a série" abre o texto completo num painel, que ↑ e ↓ rolam com o foco parado em "Fechar". OK antes de os episódios chegarem mostra "Abrindo" e vale enquanto o foco ficar no botão.
- **Player de filmes:** ← e → andam 10 s por toque e 30 s com a tecla segurada, e a linha do tempo muda na hora. Com os controles ocultos, OK pausa. Pausado, eles só somem com Voltar. No fim, volta à página, com o próximo episódio em destaque. Se a TV não voltar ao ponto, um aviso diz que o vídeo recomeçou.
- **Favoritos:** o mesmo botão põe e tira. O que foi tirado fica na lista até sair da categoria.
- **Busca:** resultados em fileiras, por tipo. Os anteriores ficam na tela até chegarem os novos, e o "Buscando" fica no canto, para nada se mover a cada letra. Quando há mais do que cabe, a ajuda do campo pede mais letras.
- **Painel lateral** para escolhas durante o vídeo: controles, avisos e legendas passam para a área livre. O vídeo não muda de tamanho, e o painel cobre parte dele. O item em uso leva um ✓.
- **Painel de legendas:** abre com o foco na escolha em uso e já buscando. De cima para baixo: sincronia (0,5 s por toque, com "Zerar"), crédito e cota, "Sem legenda", as do vídeo, a última usada, as do idioma preferido e as do outro, seis de cada e "Mostrar mais"; no fim, aparência. O nome da versão é o título da linha, em até três linhas, porque é o que diferencia uma da outra. "Na TV" marca as que não gastam a cota. Com os dois provedores ativos, cada linha diz de qual é, por último. Se só um falha, um aviso sob o crédito diz qual. A chave do SubDL vem do celular; o campo para digitá-la só abre a pedido, e Voltar pergunta antes de perder o que foi digitado. O erro de um download aparece dentro da própria linha, e a legenda anterior continua na tela. Nada muda de lugar com o painel aberto, e o item em foco nunca sai da vista.
- **Legenda sobre o vídeo:** 40, 52 ou 66 px, branca ou amarela, sem fundo, translúcido ou sólido. Sobe quando os controles aparecem.
- **Poucos valores** (`Choice`, com ‹ ›): os lados mudam o valor e OK passa ao próximo. O resultado aparece na hora.
- **Linha que abre outra tela** termina com ›. **Liga/desliga** tem uma caixa.
- **Formulário com erro:** Salvar mostra todos os problemas e leva ao primeiro.
- **Ação destrutiva:** pergunta antes, com o foco em "Cancelar".
- **Enquanto carrega:** placas vazias do tamanho do conteúdo. O olho mágico fica para esperas de tela inteira e testes.
- **Lista vazia ou não baixada:** diz o que falta e oferece um caminho.
- **Atualização em segundo plano:** um aviso discreto no cabeçalho. A lista anterior continua em uso, inclusive se a atualização falhar.
- **Imagem que não chega:** ficam as iniciais, na cor derivada do nome.
- **Mockup de fase futura:** traz "Demonstração, com conteúdo fictício" no topo de toda tela. O aviso fica acima da margem segura, para não cobrir o cabeçalho: única exceção à regra.
- **Endereço que pode ter senha:** ao editar, começa oculto, com "Mostrar endereço".
- **Nome longo de categoria:** duas linhas menores na lista, e o nome completo ao lado do título.
- **Erro:** o que houve, o que fazer e botões, com o melhor caminho primeiro.
- **Pareamento:** QR, endereço e PIN em dois grupos de três. Conectado, tudo isso sai da tela, porque o PIN já não vale. Trocar de aparelho pergunta antes, com o foco em "Continuar esperando". O que chega abre um diálogo de conferência, com a senha oculta e só o servidor de um endereço que possa ter conta.

## Página do celular ou computador

- `app/src/page`: uma coluna de até 560 px, feita para o celular. Mesmas cores, fontes e olho mágico; tamanhos próprios, para ler de perto.
- Uma etapa por vez: PIN, lista, "confirme na TV", envio do arquivo, fim. O foco vai para o título ou o campo de cada etapa.
- Os campos mudam com o tipo escolhido. Cada um é conferido ao sair dele. O erro fica junto ao campo ou ao botão, e Enviar leva ao primeiro.
- **Exceção às cores:** aqui, a cor do foco também marca o botão principal, a opção escolhida e o progresso, e a cor de "agora" marca os erros. No celular não há foco por setas com que confundir.
- O que foi digitado continua no formulário se a TV descartar a lista ou trocar o PIN.

## Movimento

- `--motion-fast` (120 ms) para listas; `--motion-base` (200 ms) para o dial.
- Anime só `transform` e `opacity`. Nunca no `<video>`.
- Só a espera se move sozinha.

## Texto

- Português costuma ser mais longo que inglês. Nenhum rótulo tem largura fixa sem espaço para isso.
- Frases curtas e ação no verbo: "Tentar de novo", não "Erro 403".
- Só nomes vindos da lista do usuário podem terminar em reticências. Textos do app nunca são cortados: o teste de fumaça confere.
- A ação mantém o nome em todo o caminho: "Favoritar" leva a "Desfavoritar".
