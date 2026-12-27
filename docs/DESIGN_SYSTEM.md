# Design system

Base inicial. A Fase 2 completa os componentes e apresenta os mockups. Os valores abaixo estão em `app/src/styles/tokens.css`.

## Princípios

1. O foco é o cursor: sempre visível, nunca perdido.
2. Uma ação principal por tela.
3. Legível a 3 metros, sem esforço.
4. Conteúdo primeiro, decoração depois.

## Tela

- 1920x1080, com margem segura de 96 px nas laterais e 54 px em cima e embaixo (5%).
- Espaçamento em múltiplos de 8 px.

## Cores

| Token | Valor | Uso | Contraste sobre `--color-bg` | Sobre `--color-surface` |
|---|---|---|---|---|
| `--color-bg` | `#0b0f17` | Fundo | | |
| `--color-surface` | `#161c28` | Cartões e painéis | | |
| `--color-border` | `#5b6880` | Contorno de controles | 3,4:1 | 3,0:1 |
| `--color-text` | `#f3f5f9` | Texto principal | 17,6:1 | 15,6:1 |
| `--color-text-muted` | `#a9b3c4` | Texto secundário | 9,1:1 | 8,1:1 |
| `--color-accent` | `#ffb547` | **Só foco** | 10,9:1 | 9,7:1 |

- O âmbar é exclusivo do foco. A ação principal usa preenchimento claro (`--color-text`) com texto escuro (`--color-bg`).
- Todo controle tem contorno com contraste mínimo de 3:1, para ser reconhecido mesmo sem foco.

Cor nunca é o único indicador: o foco também mostra um anel e aumenta a escala.

## Tipografia

Fonte do sistema da TV, com alternativa sem serifa. Tamanho mínimo: 24 px.

| Token | Tamanho | Uso |
|---|---|---|
| `--font-size-display` | 72 px | Título de abertura |
| `--font-size-title` | 48 px | Título de tela |
| `--font-size-body` | 32 px | Texto e listas |
| `--font-size-caption` | 24 px | Apoio |

## Foco

- Anel de 4 px em `--color-accent`, afastado 6 px do elemento (`--focus-ring`), que pode ocupar a margem segura.
- Escala de até 1,05 só em itens pequenos, como cartões e botões curtos. Linhas, campos e botões largos usam apenas o anel, porque a escala cresce com a largura.
- O anel é feito com `box-shadow`: no Chromium 68, `outline` não acompanha cantos arredondados.
- Use `:focus`. `:focus-visible` não existe no Chromium 68.
- Mouse do Magic Remote: passar sobre o item move o foco para ele. Não existe estilo `:hover` separado, para nunca haver dois itens destacados.
- Clicar em área vazia não tira o foco. Se o item focado sumir, a próxima seta ou OK recupera o foco (`app/src/ui/focus/keepFocus.ts`).

## Movimento

- `--motion-fast` (120 ms) para foco; `--motion-base` (200 ms) para telas.
- Anime só `transform` e `opacity`. Nunca no `<video>`.

## Texto

- Português costuma ser mais longo que inglês. Nenhum rótulo tem largura fixa sem espaço para isso.
- Frases curtas e ação no verbo: "Tentar de novo", não "Erro 403".
