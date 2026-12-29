# Design system

Os valores estão em `app/src/styles/tokens.css`; os componentes, em `app/src/ui/components`. No app, **Configurações → Componentes e mensagens** mostra letras, cores, espera, tela vazia e todos os erros.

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
- O ponteiro nunca rola a tela; a roda rola a área sob ele.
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

## Voltar

- Uma pressão sobe um nível: fecha o painel ou diálogo, sai do teclado, volta à tela anterior com o mesmo item focado.
- De qualquer seção do menu, vai ao Início. No Início, a TV assume.
- Com alterações não salvas, pergunta antes de sair.

## Padrões de tela

- **Listas e grades** (`VirtualGrid`): desenham só o que aparece. O item ativo para na mesma altura, e o conteúdo desliza sob ele. Canal +/− pula uma página.
- **Categoria, lista e detalhes** ficam lado a lado. As setas laterais trocam de coluna.
- **Player:** os controles somem 6 s depois da última ação, e só com imagem na tela. Enquanto o canal abre ou reconecta, eles ficam. A primeira tecla só os traz de volta; as exceções são as que já agem sozinhas, como trocar de canal e avançar.
- **Vídeo atrás da tela.** A imagem fica por baixo de tudo: nada com fundo pode cobrir o lugar dela (`VideoSlot`). A prévia não tem moldura.
- **Estados do canal:** abrindo e reconectando usam o olho mágico no centro; uma parada curta, só um aviso no canto, com a última imagem à vista. Na prévia, o aviso fica sobre as iniciais do canal.
- **Troca de canal:** ↑ é o próximo e ↓ o anterior, como Canal + e −. Depois do último vem o primeiro, também no dial. Com o Magic Remote, clicar em uma estação ou girar a roda sobre o dial troca de canal. Com um erro na tela, as setas continuam trocando.
- **Painel lateral** para escolhas durante o vídeo: controles, avisos e legendas passam para a área livre. O vídeo não muda de tamanho, e o painel cobre parte dele. O item em uso leva um ✓.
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
