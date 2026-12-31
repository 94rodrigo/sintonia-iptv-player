# Arquitetura

## Visão geral

```
App web (React, Chromium 68)                 Serviço JS (Node 8.12)
 ui → state → domain → data ── Luna ──▶ pareamento LAN | requisições com User-Agent
                  │                                 ▲ HTTP, só com a tela aberta
                  ├─ Worker: M3U, XMLTV             └── navegador do computador/celular
                  ├─ IndexedDB: catálogo, histórico, legendas
                  └─ PlayerEngine: nativo → mpegts.js (reserva para TS)
```

Desenho confirmado na TV pela [prova de conceito](POC_RESULTS.md).

## Pastas

| Pasta | Papel | Entra na fase |
|---|---|---|
| `app/src/platform` | Teclas, Voltar, idioma, Luna. Única camada que conhece o webOS | 0 |
| `app/src/i18n` | Traduções e configuração | 0 |
| `app/src/domain` | Regras puras: perfis, endereços, leitores de M3U, Xtream e XMLTV. Sem React nem webOS, e o lint garante | 3 |
| `app/src/data`, `app/src/workers` | Rede, armazenamento, e no Worker a importação e a busca. A entrada é `data/library.ts` | 3 e 7 |
| `app/src/state` | As listas como as telas as veem. `state/lists.ts` é o único que fala com a `Library`; `state/titles.ts`, criado por ele, cuida de filmes, séries, favoritos e progresso | 4 e 7 |
| `app/src/ui` | Componentes e telas. `App.tsx` abre o app; `session.ts` guarda onde o usuário estava | 2 a 4 |
| `app/src/player` | Reprodução e reconexão. Sem React nem listas: recebe um alvo (`target.ts`) e publica um estado | 6 |
| `app/src/subtitles` | Leitura de SRT e ZIP, provedores (interface `SubtitleProvider`) e o que fica guardado. `state/subtitles.ts` é o único que fala com eles | 8 |
| `app/src/page` | Página que o celular ou computador abre. Sem React, com as regras, os textos e as cores do app. Sai em `build/page` e vai dentro do serviço | 5 |
| `service/` | Serviço da TV: proxy, pareamento e entrega do arquivo | 1 e 5 |
| `poc/` | App de diagnóstico na TV: Fase 1 e importações da Fase 3. Temporário | 1 |
| `mock/`, `e2e/` | Servidor de teste e testes ponta a ponta | 1 e 4 |
| `scripts/` | Verificações, empacotamento e teste de fumaça | 0 |

Workspaces e bibliotecas entram quando houver código que os use.

## Decisões

| # | Decisão | Motivo |
|---|---|---|
| D1 | React 19, com componentes próprios | A LG associa o webOS 5.0 ao [Enact 3.2.5](https://webostv.developer.lge.com/develop/guides/enyo-enact-guide). Usar uma versão mais nova nele não é verificado, e o visual seria o da LG. Se o React 19 falhar na TV, a alternativa é o 18 |
| D2 | Bundle clássico único | Módulos ES são [bloqueados em `file://`](https://forum.webostv.developer.lge.com/t/module-script-loads-blocked-under-file-origin-for-installed-webos-app-no-cors-workaround-found/28351), segundo relato em emulador webOS 6 |
| D3 | core-js gerado para o Chrome 68 | O build inclui só os polyfills de JavaScript que o Chromium 68 precisa, e eles valem também para as dependências. Não cobre APIs web, `Intl`, `WeakRef` nem flags novas de RegExp |
| D4 | TypeScript 6.0 | O typescript-eslint ainda não aceita a versão 7 |
| D5 | Legendas com renderização própria | Controle de sincronia e estilo; WebVTT nativo é o plano B |
| D6 | Configuração por servidor na própria TV | Sem nuvem. Confirmado na TV: celular e computador abriram a página |
| D7 | Chave do OpenSubtitles embutida no build | Exigência dos termos. Pode ser extraída do .ipk, então deve ser dedicada e revogável, e a Release pública sai sem ela (`npm run release` confere). Trocá-la exige um novo .ipk, e versões antigas ficam sem legendas. Um administrador do serviço [confirma esse modelo](https://forum.opensubtitles.com/t/proper-flow-and-quotas-for-integration-into-free-app/8038) |
| D8 | Player nativo, sem declarar o tipo do arquivo | A TV toca TS, HLS, MP4 e MKV. Declarar o tipo de MKV faz ela recusar o arquivo |
| D9 | Vídeo com User-Agent passa pelo proxy do serviço | O app não consegue enviar esse cabeçalho. Só nos perfis que o definem, porque o serviço parado leva cerca de 4 s para responder |
| D10 | Estado salvo a cada mudança | A TV encerrou o app em segundo plano ao abrir outro, e segurar Voltar também o fecha |
| D11 | Catálogo compacto e sem imagens | Cota medida: 36 MB |
| D12 | Navegação por setas própria, no lugar da Norigin prevista no plano | São pouco mais de 100 linhas, com testes. As regras de painel, menu lateral, lista virtual e volta ao mesmo item ficam num só lugar, sem adaptar uma biblioteca |
| D13 | Pilha de telas própria | Voltar precisa devolver foco, rolagem e posição de cada tela |
| D14 | Fonte Barlow embutida | Mesmo visual em toda TV. Soma cerca de 145 KB ao pacote |
| D15 | Um banco por geração do catálogo, em dois nomes que se revezam | No Chromium 68, linhas apagadas continuaram ocupando até 20 MB. Apagar o banco inteiro devolve o espaço na hora |
| D16 | Worker embutido no bundle, aberto como Blob | Foi assim que a gravação no IndexedDB funcionou na TV, na Fase 1 |
| D17 | Guia só dos canais da lista, de 3 h atrás a 36 h à frente, com até 8 MB divididos entre os perfis (mínimo de 2 MB) | O arquivo costuma trazer uma semana e milhares de canais que a lista não tem. Passada a metade do limite, entram só os títulos |
| D18 | Mockup das próximas fases separado do app real | Valeu até a Fase 7. As legendas eram a última parte, e o mockup saiu na Fase 8 |
| D19 | Perfis só no IndexedDB, sem cópia no `localStorage` | Uma segunda cópia da senha complicaria a exclusão. Se o Chromium apagar os bancos, o app volta à configuração inicial |
| D20 | O app volta ao mesmo lugar se reabrir em até 1 hora | A TV encerra o app em segundo plano. Tela, foco e rascunho ficam no `localStorage`, sem senha nem endereço com conta |
| D21 | Sem biblioteca de estado (o plano previa Zustand) | `useSyncExternalStore`, do próprio React, basta para uma única fonte de estado |
| D22 | A página pareia primeiro e preenche depois | O PIN é gasto ao conectar, então não vence enquanto o usuário digita. O QR leva o PIN depois do `#`, que não trafega na rede: com a câmera, não é preciso digitá-lo |
| D23 | Arquivo M3U repassado à importação em pedaços, sem cópia na TV | A cota é de 36 MB, e uma lista grande tem mais que isso. Só depois da confirmação na TV o arquivo começa a ser enviado |
| D25 | Um só `<video>`, criado uma vez e nunca movido no documento. As telas só dizem onde ele aparece (`VideoSlot`) | A prévia e a tela cheia são a mesma transmissão: abrir e voltar não recomeça, nem gasta outra conexão da conta. Também garante PLY-6 |
| D26 | O player confere se a imagem anda, em vez de confiar nos eventos do vídeo | Uma queda pode não gerar evento nenhum. A cada 250 ms, ele compara a posição |
| D27 | A causa de uma falha é investigada depois que ela acontece | O `<video>` não diz se foi a senha, o limite de aparelhos ou o canal. O app pergunta à TV pela rede, ao painel pela conta e ao servidor pelo canal, nessa ordem |
| D28 | Favoritos e progresso guardam uma cópia do item, e não só o identificador | O Início abre sem ler o catálogo, e um título que saiu da lista ainda aparece, com um aviso |
| D29 | A busca lê todos os nomes para a memória do Worker | Com mais de 200 mil itens, procurar no IndexedDB a cada letra seria lento. São poucos textos longos, e não um objeto por item |
| D30 | O salto só é pedido quando o usuário para de apertar | Cada salto é uma nova leitura no servidor, e levou 5,2 s na TV |
| D24 | A página usa o código do app (`domain/` e i18n), sem pasta `shared/` | As validações são as mesmas nos dois lados, sem segunda versão para manter |

## Configuração pelo celular ou computador

```
celular ── GET /, /session ──▶ serviço          PIN na tela da TV (e no QR)
        ── POST /messages (cifrado) ──▶ pair    PIN certo: a chave do aparelho fica conhecida
        ── POST /messages (cifrado) ──▶ list    a TV pergunta: Salvar e importar?
        ── GET /state ──▶                       code → filling → waiting → sending → done
        ── POST /pieces/N (cifrado) ──▶         só arquivo, depois do sim, um pedaço por vez
                                 └─▶ endereço local de uso único ─▶ Worker ─▶ IndexedDB
```

- `service/src/pairing.js` é a sessão, `relay.js` entrega o arquivo ao app, `list.js` confere a forma do que chega. No app, `platform/pairing.ts` fala com o serviço e `ui/screens/Pair.tsx` mostra.
- **O pareamento só existe com a tela aberta e o app na frente.** Se o app sai da frente, fecha; na volta, abre com outro PIN. Um arquivo já aceito continua chegando.
- **Prazos:** 15 minutos sem uso encerram. O arquivo pode ficar até 3 minutos em silêncio, porque o celular pode apagar a tela.
- **O que a TV mostra não muda.** Enquanto ela pergunta, só a mesma lista, reenviada porque a resposta se perdeu, recebe "ok". Outra é recusada, e a página avisa.
- **Página sem resposta:** ela pergunta à TV em que ponto está antes de pedir qualquer coisa. Só pede o PIN se a TV estiver esperando um. Se perder o contato depois de enviar, manda conferir na TV, porque o serviço fecha 3 s após a confirmação.
- **Um pareamento por vez:** abrir outro corta um arquivo que ainda chega, e por isso a TV pergunta antes.
- **Pedaço repetido** recebe a mesma resposta, então uma queda curta do Wi-Fi não estraga o arquivo.
- **Página recarregada:** a chave fica na aba (`sessionStorage`), e a conexão continua. O que foi digitado se perde.
- **Lista repetida:** mesmo tipo, endereço e usuário (ou, em arquivo, o mesmo nome) atualiza a que já existe. Guia e User-Agent em branco mantêm os da TV, porque a página não pode mostrá-los. Outra lista com o mesmo nome ganha um número.

## Dados

```
Rede → leitor em fluxo (Worker) → blocos de até 500 linhas, por categoria, comprimidos → IndexedDB
Tela → CatalogReader → só os blocos do trecho visível
```

- **Troca segura.** A lista nova é gravada num banco à parte. No fim, um único registro passa a apontar para ela. Queda de rede, cancelamento, falta de espaço ou TV desligada mantêm a anterior. O que sobrou é apagado em seguida ou na próxima abertura.
- **Memória.** Nenhum arquivo é guardado inteiro: M3U é lido por linha; JSON e XMLTV, por item.
- **M3U.** Filme e episódio são reconhecidos pelo endereço (`/movie/`, `/series/` ou extensão de vídeo), e o episódio, pelo `S01E02` no nome. A lista não informa isso de outra forma.
- **Identificador em M3U.** É um hash do endereço sem usuário e senha, para favoritos sobreviverem a uma troca de senha. Sem `/live` ou semelhante no caminho, as pastas só são retiradas se forem a conta do endereço da lista.
- **Guia.** Casa pelo `tvg-id`. Se não houver, pelo nome sem acento e sem HD, FHD etc.
- **Uma importação por vez.** As demais esperam na fila. A que o usuário pede cancela a de outra lista.
- **Atualização automática.** Na TV, ela trava a tela por segundos, então começa quando ninguém veria: após 30 s sem tecla, fora do player, ou com um canal tocando há 1 minuto. Quem não para de navegar espera no máximo 15 minutos, e um canal que nunca firma, 2 h. Durante um filme, não começa. Lista ainda não baixada não espera: começa 3 s depois de abrir. Vale também na volta ao app, se já passou da hora. Se a rede falhar, tenta de novo em 1 minuto e depois a cada 10, ou quando a TV avisar que a rede voltou, assim que ninguém estiver navegando. O tempo de um filme ou de um canal não conta nos 15 minutos.
- **A vez de quem usa.** A cada tecla ou movimento do ponteiro, a tela pede ao Worker 1,5 s de descanso, e 10 s quando a imagem para para carregar. Ele descansa entre um pedaço do trabalho e outro, no máximo 2 s por vez, para o servidor não desistir da conexão, e 5 minutos ao todo, para a atualização chegar ao fim. Não descansam a primeira importação de uma lista, o arquivo que vem do celular e a importação que o usuário está vendo na tela.
- **Importação que a TV interrompeu.** Não se repete sozinha por 1 dia: se foi ela que fechou o app, fecharia de novo a cada abertura.
- **Lista trocada com a tela aberta.** A leitura falha com `outdated`, e a tela reabre a versão nova no mesmo lugar.
- **Imagens.** Só `http` e `https`, sem informar a origem. Endereço da rede local só vale se a lista também for local. Enquanto não chegam, ficam as iniciais do nome. Desistem após 15 s, e só as que o servidor recusou não são pedidas de novo. Pôsteres do TMDB vêm em tamanho menor, para poupar memória.
- **Episódios de M3U.** Ficam em 64 grupos próprios, pelo hash da série, para abrir uma série sem ler as outras da categoria.
- **Falta de espaço.** Os guias, que podem ser baixados de novo, são apagados, e a importação tenta mais uma vez.
- **Painel com defeito.** Resposta vazia, texto de recusa com HTTP 200, ou seção que tinha itens e voltou vazia conta como falha e mantém a lista anterior. Se o provedor retirar mesmo uma seção inteira, é preciso excluir a lista e adicioná-la de novo.
- **Perfil editado.** Mudar servidor ou conta cancela a importação em andamento, que gravaria a lista do endereço antigo. Mudar endereço ou usuário também apaga o que já tinha sido baixado.
- **Textos guardados.** No V8, um trecho de texto prende na memória o pedaço inteiro do arquivo. O que fica guardado passa por `own()`.

**Tetos contra arquivos hostis:** 400 mil itens, 20 mil categorias, 400 MB de lista e 1 GB de guia já descompactados, 300 caracteres por nome. Acima disso, a importação falha com `too-large` ou corta o texto.

**Limites:** entradas que não são `http` ou `https` contam como ignoradas. O cabeçalho por canal (`#EXTVLCOPT`, `|User-Agent=`) é descartado: vale o do perfil.

## TV ao vivo

```
tela ── lists.targetOf(canal) ──▶ Target { id, open, diagnose }
     ── player.play(target) ──▶ abrindo → tocando ⇄ esperando → reconectando → falhou
```

- **Alvo.** `id` é um hash do endereço: nenhuma tela nem estado leva a URL. `open` monta o endereço na hora e, em lista com User-Agent, passa pelo proxy do serviço.
- **Prévia.** Abre depois de 0,7 s parado no canal, e não começa enquanto o foco está nas categorias.
- **Canal da rede de casa em lista da internet.** Nunca abre sozinho: nem na prévia, nem ao trocar de canal, nem ao reabrir o app. Só depois de um aviso que o usuário confirma, e que vale para os outros canais do mesmo servidor até o app fechar.
- **Troca de canal.** Solta o decodificador, espera 0,5 s e abre o próximo. Numa troca rápida, só o último canal é pedido.
- **Imagem.** Só conta depois que o relógio do vídeo anda 0,2 s. O salto inicial da TV ao vivo não conta: na TV, ele veio até 5 s antes da imagem. Prazo de 20 s, ou 40 s se o player já leu algo do canal.
- **Reserva.** O que não é HLS e a TV recusa duas vezes passa ao mpegts.js. A escolha vale só para aquele canal: uma recusa passageira não tira os outros do player da TV. O carregador é próprio, porque o da biblioteca não fecha a conexão de um canal parado.
- **Outro formato.** Em lista Xtream, é testado só no canal que falhou, e salvo na lista depois da primeira imagem.
- **Queda.** Imagem parada por 1 s mostra a espera; por 12 s, reconecta. Seis tentativas, com esperas de 1, 2, 4, 8, 15 e 15 s, que recomeçam do zero após 10 s de imagem. Canal que nunca abriu é tentado de novo uma vez, sem perguntas. Senha, conta vencida e formato não se repetem. A busca pela causa tem 15 s, dos quais 5 s para o painel.
- **Sem rede.** Mostra o erro e volta sozinho quando a TV avisar, ou na verificação a cada 5 s. Se a TV diz que há rede, mas não internet, o app só acredita se o servidor também não responder.
- **App oculto.** Solta o vídeo e a conexão, fecha o proxy, e na volta abre o canal ao vivo.
- **App que cai ao abrir um canal.** Uma marca é gravada enquanto o canal abre. Se o app cair assim duas vezes seguidas, começa do Início, e não no mesmo canal. Uma vez só pode ser a TV desligada.
- **Posição na lista.** Guardada pelo identificador do canal. Se uma atualização muda a ordem, o destaque e a tela cheia acompanham o canal.
- **Guia.** Baixado nas mesmas condições da lista, se tiver mais de 12 h. Não espera quando o usuário acaba de salvar ou trocar de lista, nem logo depois de uma importação, se nenhum vídeo ocupa a TV; se falhar, nova tentativa após 3 h. Dá a vez à lista que o usuário manda atualizar. Sem programação de um canal Xtream em destaque, o app pede só a dele ao painel.

## Filmes, séries e o que foi visto

- **Página do título.** Em Xtream, detalhes e episódios vêm do painel a cada título e valem por 10 minutos. O filme pode ser assistido antes de eles chegarem. Painel que recusa a conta com HTTP 200 e `user_info` mostra o erro da conta, e não uma série vazia. Em M3U, a lista só dá os episódios.
- **Marcas.** Favoritos e progresso ficam na tabela `marks` do banco principal, por lista. Excluir a lista apaga as dela. São guardados os 100 títulos vistos por último.
- **Progresso.** Vale a partir de 30 s e é gravado a cada 30 s, na pausa, ao sair e quando o app deixa a tela. Com 95% visto, o título conta como concluído: o filme sai de "Continuar assistindo", e a série passa ao próximo episódio.
- **Salto.** Vai para o tempo pedido 0,4 s depois da última tecla. Se a TV parar a mais de 15 s do ponto, tenta de novo uma vez.
- **Quando a TV não volta ao ponto.** O vídeo recomeça, com aviso. O ponto antigo continua salvo até o usuário passar dele ou escolher "Do início".
- **Filme parado.** Espera 30 s antes de reabrir, contra 12 s nos canais: na TV, houve pausas de 11 s que terminaram sozinhas, e reabrir custa mais que esperar.
- **Fim ou corte?** O vídeo que termina a menos de 30 s do fim acabou, assim como o que para por 3 s no último segundo, mesmo sem aviso da TV. Antes disso, foi a conexão: reabre no mesmo ponto. Se parar de novo no mesmo lugar, a tela fecha, com o ponto salvo.
- **Atualização durante o filme.** Se o endereço mudar, continua do mesmo ponto, inclusive pausado. Se o título sair da lista, segue com o endereço que tinha. Listas e guia só atualizam quando o filme acaba.
- **Provedor que muda de endereço.** As marcas são conferidas depois da importação: se os títulos não baterem, o provedor é outro, e elas são apagadas. Trocar só o usuário mantém tudo, porque costuma ser a mesma pessoa com conta nova.
- **Favorito retirado** continua à vista até sair da categoria. Assim, um segundo OK desfaz, em vez de retirar o vizinho.
- **Busca.** Sem acento nem maiúsculas, palavras em qualquer ordem, 0,3 s depois da última letra e a partir de duas. Mostra 20 de cada tipo. Ao sair da tela, os nomes ficam na memória por 90 s, para Voltar não os ler de novo. Ocultar o app ou importar uma lista os libera.
- **Capas.** Só são pedidas quando aparecem na tela.

## Barreiras contra regressão

| Barreira | O que pega |
|---|---|
| ESLint | API web ausente no Chrome 68, opções de `Intl` que falham sem erro e texto fixo, no nosso código. O `eslint-plugin-compat` não conhece tudo: as lacunas achadas ficam em `eslint.config.js` |
| `stylelint` | CSS não suportado, inclusive `gap` em flex |
| `scripts/check-bundle.mjs` | Sintaxe posterior ao ES2019 e CSS proibido no bundle final, inclusive das dependências e do Worker embutido |
| `scripts/smoke-chromium68.mjs` | Percorre as telas nos dois idiomas, só com teclas, em um Chromium 68 real: erros, texto ausente ou cortado e foco perdido ou fora da tela |
| `scripts/check-secrets.mjs` | Formatos comuns de credencial, no disco e no que será commitado. Roda também no hook de pre-commit |

**Limites conhecidos:** as listas não são completas. Uma API web nova usada por uma dependência só é pega se o teste de fumaça passar por ela. O percurso `pair` usa o serviço real no Node 8.12, com a página em outra aba. O Chromium 68 de desktop não tem H.264, nem a memória e a Luna da TV: os percursos `live` e `films` tocam um WebM no lugar do vídeo real. `npm run live:rehearse` usa H.264 em HLS, TS, MP4 e MKV no Chrome atual, com queda do servidor e User-Agent.

## Fatos da plataforma

| Fato | Fonte |
|---|---|
| webOS 5.x = Chromium 68; 6.x = 79; 22 = 87; 23 = 94; 24 = 108; 25 = 120; 26 = 132 | [LG](https://webostv.developer.lge.com/develop/specifications/web-api-and-web-engine) |
| Serviços JS no 5.0 e no 6.0 usam Node 8.12.0 e encerram após 5 s ociosos, salvo atividade mantida | [LG](https://webostv.developer.lge.com/develop/guides/js-service-basics), [FAQ](https://webostv.developer.lge.com/develop/guides/js-service-faq) |
| Voltar = tecla 461. Com `disableBackHistoryAPI`, o app a recebe. Na raiz, o 5.0 abre a Home e o 6.0+ pergunta se quer sair | [LG](https://webostv.developer.lge.com/develop/guides/back-button) |
| Cookies não funcionam em app empacotado | [LG](https://webostv.developer.lge.com/develop/specifications/web-api-and-web-engine) |
| Só um `<video>` ou `<audio>` por vez | [LG](https://webostv.developer.lge.com/faq) |
| Formatos do 5.0: TS, MP4 e MKV com H.264/HEVC | [LG](https://webostv.developer.lge.com/develop/specifications/video-audio-50) |

## Legendas

- **Provedores.** OpenSubtitles.com, com a chave do app, e SubDL, só com uma chave do usuário. O app chama os dois direto, sem o serviço da TV: eles aceitam chamadas de páginas web (CORS conferido em 29 e 30/12/2026). Os resultados se alternam em cada idioma, para um não esconder o outro. Se um falha, o outro basta, e a tela avisa. Quando um traz resultados, o outro tem mais 5 s. Sem downloads restantes no OpenSubtitles.com, os do SubDL vêm primeiro.
- **Busca.** Começa ao abrir o painel, porque buscar não conta na cota. Usa o número do TMDB que o painel do provedor informa. Sem ele, ou sem resultado, usa o título limpo do que as listas acrescentam ("[4K]", "Dublado", "BR |"), com ano, temporada e episódio. Se um filme não aparece com o ano da lista, procura sem ele e aceita um ano de diferença. Cada passo é um pedido por idioma: o preferido e o outro.
- **Hash do arquivo.** Acha legendas feitas para o mesmo arquivo. Lê os 64 KB do começo e do fim do filme, o que abre outra conexão com o provedor do usuário. Por isso, só acontece em Xtream e quando o painel informa o limite da conta e sobram duas vagas além do filme. Contas de uma ou duas conexões ficam sem hash. Falhou, ou o preparo da busca passou de 6 s, a busca segue sem ele.
- **Download.** Só quando o usuário escolhe. O texto fica em um banco separado, `sintonia-subtitles`, com até 60 legendas ou 4 MB; sai a que não é usada há mais tempo. Escolher de novo uma delas não gasta a cota, nem precisa de internet. Um pedido já feito conta na cota, então o app termina de baixar e guarda, mesmo se o usuário desistir. O link temporário não é guardado.
- **Memória da escolha.** A legenda e o ajuste de cada filme ou episódio voltam sozinhos ao continuar. "Sem legenda" também é lembrado, e a última usada continua na lista. No episódio seguinte, o usuário escolhe de novo: os termos proíbem baixar o que ninguém pediu.
- **Conta.** O app só entra com ela na hora de baixar. Se o provedor a recusar, não insiste: apaga a senha, avisa, e os downloads seguintes contam como sem conta. Sair da conta apaga primeiro na TV e só depois avisa o provedor.
- **Chave recusada.** O app para de chamar o provedor até ser reaberto.
- **SubDL.** A chave vai na consulta do endereço, porque a documentação exige. Segundo o Bazarr, o provedor a devolve dentro dos endereços dos arquivos, então o app guarda só o caminho deles. Pede `unpack=1`, para baixar só o episódio e não a temporada inteira. Se vier só o pacote, o texto é salvo com o número do episódio, porque o mesmo pacote serve a vários. Arquivos RAR, que o Bazarr diz existir em envios antigos, não abrem: o app pede outra legenda. Só HTTP 401, ou 403 que fale da chave, a marca como recusada. A última decisão sobre a chave vence as conferências ainda em curso. O código do português do Brasil, `BR_PT`, e os nomes dos erros vêm do Bazarr, projeto aberto que usa a mesma API: a página oficial dos idiomas recusa programas.
- **Texto na tela.** Desenhado pelo app, conferido a cada 0,1 s contra o relógio do vídeo. Cores e posições do arquivo são ignoradas, para valer a aparência que o usuário escolheu.
- **Legendas do próprio vídeo.** Aparecem na lista se a TV as mostrar ao app, e quem as desenha é a TV: sincronia e aparência não valem para elas, e a escolha não sobrevive ao fechamento do app. Nunca aparecem junto com a do app. As de MKV não chegam ao app.

## Riscos em aberto

| Risco | Como tratar |
|---|---|
| O navegador de 2018 ainda aplica o horário de verão em lugares que o aboliram, como o Brasil: relógio e programação uma hora adiantados. Confirmado no Chromium 68 do computador; na TV, não se sabe | `domain/zones.ts` troca esses lugares por um de horário fixo. Irã, Groenlândia e outros casos raros ficam de fora. O usuário conferiu o relógio na TV, no fuso dele |
| Tecla de pausa ainda sem registro. As demais estão em [POC_RESULTS.md](POC_RESULTS.md) | Pendente da Fase 6: parte 1 do roteiro |
| Troca de áudio em canal ao vivo: só foi provada em arquivo MKV | Pendente da Fase 6: partes 1 e 6 do roteiro |
| Por qual serviço a TV avisa que a internet caiu | A imagem voltou sozinha na TV. O caminho exato não foi medido |
| Proteção de tela com a prévia parada: a LG só diz como evitá-la em tela cheia | Pendente da Fase 6: parte 2 do roteiro |
| Canal com som e sem imagem conta como tocando, porque pode ser rádio | Rever se aparecer na TV |
| Cursor que some: a TV pode mandar `mouseleave` ou teclas próprias, fechando o menu ou mostrando os controles | Sem relato de problema na Fase 4, mas não se sabe se o Magic Remote foi usado. Pendente da Fase 6: parte 5 do roteiro |
| Troca de canal demorada: de 3,2 a 10 s, [medida na TV](POC_RESULTS.md#medidas-na-tv-fase-9) | O app responde por 0,6 s. Com canais da rede local, levou quase o mesmo: a maior parte é da TV. Meta revista para 5 s, e MPEG-TS tende a ser mais rápido |
| O Chromium pode apagar todos os bancos do app se achar o armazenamento corrompido, e com eles os perfis. Frequência na TV desconhecida | Aceito (D19). Rever se acontecer na sua TV |
| Falta de memória no Worker pode fechar o app inteiro. Não verificado na TV | Uma importação interrompida não se repete sozinha por 1 dia |
| Se `navigator.language` muda quando a TV avisa a troca de idioma (`webOSLocaleChange`). A LG não diz | O idioma escolhido no app vale mais. Sem escolha, o pior caso é o app mudar só na próxima abertura |
| Atualizar o guia pausou a tela por até 151 ms, e a leitura dele levou 35 s | Desde a Fase 9, só começa quando ninguém navega, e cede a vez ao controle. Falta medir de novo na TV |
| Memória com muitas imagens grandes na grade de filmes | No computador, a memória sobe com as capas e para em um teto. O da TV é outro: partes 1 e 2 do roteiro de fechamento |
| HTTPS pelo serviço: o Node 8.12 não tem TLS 1.3 e traz certificados de 2018. Uma lista pode abrir direto e falhar só com User-Agent | Testar um servidor real que exija User-Agent |
| Se a proteção de tela da TV fecha o pareamento enquanto o usuário preenche no celular | Não apareceu em 5 minutos na TV do usuário. Se acontecer em esperas maiores, a página guarda o que foi digitado e pede o novo PIN |
| Se a TV tiver mais de uma rede ativa, o QR usa o primeiro endereço. Os outros aparecem escritos | Rever se alguém relatar |
| Velocidade para decifrar um arquivo grande no processador da TV | Ainda não medido na TV: falta o envio de um arquivo M3U |
| Conta com uma só conexão: cada salto abre outra leitura, e o provedor pode recusar se a TV não fechar a anterior | Sem relato de problema na Fase 7, mas não se sabe quantas conexões a conta permite |
| Arquivo só com áudio DTS toca sem som, e o app não avisa. Falta saber o que `audioTracks` mostra na TV nesse caso | Não apareceu na Fase 7. Se aparecer, o aviso entra depois |
| O áudio escolhido vale até sair do filme: na volta, começa o áudio padrão | Sugestão em [ROADMAP.md](ROADMAP.md) |
| Abrir um filme da lista do usuário leva de 10 a 15 s na TV, e um da rede local, de 1 a 2 s | A causa está no provedor, na internet ou nos arquivos. Nada foi mudado no app |
| Memória usada pela busca com a conta real, de 228 mil itens. O primeiro resultado veio em menos de 1 s | No computador, cerca de 50 MB no processo. Falta medir na TV |
| Legenda da TV: se `textTracks` traz algo em HLS ou MP4 com legenda embutida, e se a TV a desenha | Não verificado. Em MKV, a Fase 1 mostrou que não |
| Segunda conexão para o hash em contas que informam mal quantas aceitam | Só com limite informado e duas vagas de sobra. Se um filme parar ao abrir Legendas, rever |
| Uma versão anterior do app não abre o banco depois desta | Não instale um .ipk antigo por cima. Os dados ficam, mas o app mostra erro de armazenamento |
| Uso prolongado | No computador, 5 minutos repetidos sem vazamento. Faltam as 4 horas na TV: parte 2 do roteiro de fechamento |

## Segurança

- As credenciais ficam no armazenamento do app, que não é um cofre criptografado. Quem tiver acesso de desenvolvedor à TV pode lê-las.
- Um registro apagado pode continuar nos arquivos do Chromium por algum tempo. Excluir um perfil apaga os bancos dele antes de confirmar. Se a TV demorar mais de 10 s para apagar algum, a limpeza continua em seguida ou na próxima abertura.
- O rascunho do formulário nunca guarda a senha nem um endereço que vá além do servidor, porque a conta pode estar em qualquer parte dele. A senha salva só volta ao rascunho se servidor e usuário forem os mesmos.
- **Imagens, limites que o app não controla:** o Chromium pode guardar em cache um logo cujo endereço tenha a conta; um endereço público pode redirecionar para a rede local; e quem publica a lista vê quais imagens foram pedidas.
- Sem o proxy, o app só vê o endereço final: não avisa se o servidor passou por um endereço sem criptografia e voltou a um protegido.
- O pacote do app registra `proxy`, `pairing` e `answer`. `diagnostics` e `fetch` ficam no app de diagnóstico.
- **Não verificado:** se a TV grava em log os endereços das requisições que falham, ou as mensagens entre o app e o serviço. Estas levam o PIN e, na lista recebida, a senha.
- URLs de stream são segredos. Em Xtream, o catálogo e as marcas guardam só o identificador, e a URL é montada na hora. Em M3U, os dois guardam o endereço, que costuma ter a conta. Quando o endereço da lista muda, as marcas perdem o antigo na mesma gravação e só recebem outro da lista nova. Um título que saiu da lista também fica sem endereço. O app não escreve no console, e o lint garante. Os erros levam só um código, e o pouco texto livre que chega à tela passa por `maskSecrets`.
- O pareamento usa HTTP na rede local. Os dados são cifrados para uma chave temporária da TV, com o PIN **dentro** do conteúdo cifrado e um identificador de sessão de uso único. Isso protege contra escuta passiva, mas não contra quem altere a página na rede.
- `crypto.subtle` não existe em página HTTP comum. A cifragem usa uma biblioteca JavaScript pequena, tweetnacl, provada no Node 8.12 e no Chromium 68.
- O serviço JS só acessa `http` e `https`, com limites de tamanho, tempo e redirecionamento.
- **Quem chama o serviço:** a LG documenta que `sender` traz o nome de quem chama, mas não em que formato nem se vem sempre. O serviço recusa só o que vier com outro nome. **Não verificado na TV:** o formato, e se o webOS 5 já impede outros apps de chamar.
- **Chute do PIN:** com 5 erros por aparelho e 50 no total, a chance de acerto por sessão é de até 50 em 1 milhão. Quem acerta só consegue propor uma lista: ela ainda passa pela confirmação na TV.
- **Contra abuso da rede:** até 32 conexões, 8 por aparelho; 20 s por requisição e 60 s por pedaço de arquivo; mensagens de até 64 KB; mensagem gravada e reenviada é recusada, mesmo escrita de outra forma. Envio indecifrável conta como erro só enquanto há PIN a proteger. Depois, outros aparelhos são recusados sem contar, ou poderiam derrubar um envio já aceito.
- **O que a página mostra:** nada do que está salvo na TV. Só sabe se deve pedir um arquivo de novo, sem o nome da lista.
- **Cada arquivo tem a própria chave**, enviada dentro da mensagem cifrada e nunca guardada. Assim, uma aba duplicada não cifra outro arquivo com a mesma chave. No fim, a página apaga as chaves e o formulário. Se perder o contato durante a confirmação, apaga 15 minutos depois ou quando voltar a ser vista.
- **Endereço local do arquivo:** porta e nome aleatórios, lido uma única vez, só em `127.0.0.1`.
- **Endereços que a lista escolhe:** com User-Agent, o proxy só deixa chegar à rede de casa o servidor da própria lista, ou um endereço abertamente local que o usuário mandou abrir. Qualquer outro nome público que leve para dentro de casa é recusado. **Risco aceito:** o dono do servidor da lista pode, depois, apontar o próprio nome para um endereço de casa. Listas HLS são reconhecidas pelo começo do conteúdo, mesmo com o tipo errado.
- **Proxy aberto só quando preciso:** fecha com o app oculto e após 30 minutos sem uso.
- **Redirecionamentos e listas HLS no proxy:** um servidor pode levar para mais longe, nunca para mais perto. Salvo a exceção acima, da internet não se chega à rede de casa nem à própria TV, seja por número, nome ou outra grafia do endereço. Sem o proxy, quem segue o redirecionamento é o Chromium, e o app não controla isso.
- **Legendas:** a senha da conta do OpenSubtitles.com e o token de 24 h ficam no mesmo armazenamento, sem cofre. A chave do app e o token só vão para os dois servidores da API que a documentação cita, nunca para o endereço do arquivo, e um redirecionamento da API é recusado. O provedor recebe o título, o ano, o número do TMDB e, se houver, o hash; nunca a lista, a conta dela ou o endereço do filme. A tela de Configurações → Legendas diz isso ao usuário. Excluir uma lista apaga as escolhas e os textos usados só por ela. A chave do SubDL fica no mesmo armazenamento e só vai para os servidores do SubDL. **Risco aceito:** o download segue redirecionamentos, e o app não vê o destino. A chave só chegaria a outro servidor se o SubDL a pusesse no novo endereço. Falta conferir com uma chave real se há redirecionamento. O celular a envia pelo mesmo pareamento das listas, aberto para esse fim: nesse modo, o serviço recusa listas, e no modo normal recusa chaves. Digitada na TV, ela aparece: é longa, sem sentido e fácil de trocar no site.
- **Medir ou inspecionar a TV:** a ferramenta da LG abre o inspetor para a rede inteira, sem senha. `npm run tv:measure` e `npm run tv:inspect` o limitam a este computador. O medidor registra só números.
- **Arquivo de legenda vem de fora:** até 2 MB de texto, linhas cortadas antes de qualquer expressão regular, um só arquivo por ZIP, aberto aos poucos sem confiar no tamanho declarado, e sempre mostrado como texto.
- A alternativa de página hospedada exigiria um intermediário na nuvem. Se for necessária, terá desenho próprio e sua aprovação antes.

## Fases

| Fase | Entrega | Estado |
|---|---|---|
| 0 | Fundação | Concluída |
| 1 | Prova de conceito na TV | Concluída: [resultados](POC_RESULTS.md) |
| 2 | Design system e mockups | Concluída: aprovada pelo usuário na TV em 27/12/2026 |
| 3 | Dados: M3U, Xtream, XMLTV, armazenamento, mocks | Concluída: [medidas na TV](POC_RESULTS.md#importação-na-tv-fase-3) em 27/12/2026 |
| 4 | Base do app: foco, i18n, onboarding, perfis | Concluída: [aprovada pelo usuário na TV](POC_RESULTS.md#base-do-app-na-tv-fase-4) em 28/12/2026 |
| 5 | Configuração pelo computador | Concluída: [validada pelo usuário na TV](POC_RESULTS.md#configuração-pelo-celular-ou-computador-na-tv-fase-5) em 29/12/2026. Ele decidiu fechar sem testar lá o envio de arquivo M3U, que fica pendente |
| 6 | TV ao vivo | Concluída: [validada pelo usuário na TV](POC_RESULTS.md#tv-ao-vivo-na-tv-fase-6) em 29/12/2026. Ele decidiu fechar com alguns testes [pendentes](POC_RESULTS.md#tv-ao-vivo-na-tv-fase-6) |
| 7 | Filmes, séries, início e busca | Concluída: [validada pelo usuário na TV](POC_RESULTS.md#filmes-séries-início-e-busca-na-tv-fase-7) em 29/12/2026 |
| 8 | Legendas | Concluída: OpenSubtitles.com e SubDL [validados pelo usuário na TV](POC_RESULTS.md#subdl-na-tv-fase-8) em 30/12/2026 |
| 9 | Fechamento: desempenho, Simulators, guia e aceitação | Concluída: validada pelo usuário na TV em 31/12/2026. Ele decidiu fechar sem o teste de 4 horas, que fica [pendente](POC_RESULTS.md#critérios-de-aceite-spec-seção-10) |
