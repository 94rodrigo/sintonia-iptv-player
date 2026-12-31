# Resultados da prova de conceito (Fase 1)

**Estado: concluída. Testes feitos pelo usuário em 27/12/2026, na TV 50UN7310PSC, webOS 5.6.2, firmware 04.64.00.** O roteiro está em [TV_SETUP.md](TV_SETUP.md).

## Provado no computador

| O quê | Onde |
|---|---|
| React 19 e o app de diagnóstico abrem por `file://` | Chromium 68 |
| Serviço: pareamento, cifragem com tweetnacl, limites de PIN, proxy, tempo de vida e entradas maliciosas (31 testes) | Node 8.12.0, com uma Luna simulada |
| Página de pareamento envia texto acentuado e recusa PIN errado | Chromium 68 e Chrome atual |
| Importação de 100 mil itens em Worker criado por Blob, com gravação no IndexedDB | Chromium 68 |
| Proxy envia User-Agent, segue redirecionamento e reescreve HLS; mpegts.js e hls.js tocam | Chrome atual |

A troca de áudio e a legenda embutida não foram ensaiadas: o Chrome não oferece essas faixas.

O ensaio imita a TV em dois pontos: desliga o CORS e simula a Luna. Tempos e formatos aceitos no computador **não** valem para a TV.

## Defeitos achados e corrigidos no ensaio e nas revisões

- `TextDecoder.decode(undefined)` falha no Chromium 68. Vale para o importador da Fase 3.
- `Referrer-Policy: no-referrer` faz o Chromium 68 enviar `Origin: null`, e o pareamento recusava o envio. Corrigido com `same-origin`.
- Uma requisição maliciosa derrubava o serviço, no pareamento e no proxy.
- O proxy quebrava o HLS quando o player pedia a lista em partes (`Range`), tratava queda do provedor como fim normal e demorava a soltar a conexão ao desistir de um canal.
- O nome `info` colide com um método que a biblioteca do webOS [já registra](https://github.com/webosose/nodejs-module-webos-service/blob/master/lib/service.js). O nosso virou `diagnostics`.

## Resultados na TV

| Pergunta | Resultado | Decisão |
|---|---|---|
| O celular acessa a TV? | **Sim.** O celular enviou o texto com acentos, e o computador também abriu a página | Configuração por servidor na própria TV |
| TS ao vivo toca no player da TV? | **Sim**, e também com mpegts.js | Nativo primeiro, mpegts.js de reserva |
| HLS gravado, ao vivo e com redirecionamento? | **Sim** | Nativo. O hls.js sai do projeto |
| MP4 e MKV? | H.264 com AAC ou Dolby Digital e HEVC com Dolby Digital Plus: imagem e som. **DTS: só imagem** | Avisar quando o arquivo não tiver faixa de áudio que a TV toque |
| Como carregar MKV? | A TV recusa o arquivo se o app declarar o tipo `video/x-matroska`, e toca sem declarar | Nunca declarar o tipo de MKV |
| Dá para trocar o áudio? | **Sim**, por `audioTracks` | Menu de áudio |
| E a legenda embutida no MKV? | **A TV não a mostra ao app** | Só legendas externas. Limitação a documentar |
| A legenda do app aparece sobre o vídeo? | **Sim**, no nativo e no mpegts.js. WebVTT também aparece | Renderização própria |
| O app lê respostas sem CORS? | **Sim** | Acesso direto |
| User-Agent próprio? | Direto, não. **Pelo serviço, sim**: requisições, HLS e TS | Usar o serviço só nos perfis que definem User-Agent |
| Worker, cota e importação | Worker por arquivo e por Blob abrem. 50 mil itens em 23,4 s e 100 mil em 37,4 s, com o download. **Cota: 36 MB** | Meta de 30 s mantida. Catálogo compacto, sem guardar imagens |
| O vídeo retoma depois de outro app? | **Não se aplica: a TV encerrou o app**, nas duas tentativas (reaberto depois de 21 a 29 s) | Salvar tela, canal e posição a cada mudança e restaurar ao abrir |
| O idioma do navegador é o da TV? | **Sim**, os dois em pt-BR | `navigator.language`. Falta conferir com a TV em inglês |
| React 19 e fluidez | Abre. 58 quadros por segundo | React 19 mantido |
| O que acontece ao segurar Voltar? | **O app fecha**, segundo o usuário | O sistema decide, não o app. Vale a mesma proteção: estado sempre salvo |
| Quais teclas chegam? Um toque em Voltar no menu abre a Home? | Sem registro na Fase 1: o app fechou antes de gravar | Roteiro da Fase 4 aprovado pelo usuário, com Voltar e as teclas de canal |

## Observações

- **Demora para começar:** de 2 a 20 s. A causa provável é o Wi-Fi: cada segmento de 4 s levou cerca de 4 s para chegar, perto de 3 Mbit/s, a mesma taxa do vídeo. O ping até a TV variou de 3 a 326 ms. Estes tempos não medem o player. Medir de novo na Fase 6, com rede melhor ou vídeo mais leve.
- **Serviço parado leva cerca de 4 s para responder** à primeira chamada. Em perfis com User-Agent, iniciar o serviço ao abrir o app.
- **`Range` em listas HLS:** a TV sempre pede com `bytes=0-`. A correção do proxy era necessária.
- **hls.js:** falhou ao carregar a lista, sem que o pedido chegasse ao servidor. No Chromium 68 de computador ele carrega a lista. Causa desconhecida.

## Não coberto por esta fase

Uso prolongado, troca rápida de canais, queda de rede durante a reprodução, servidores reais e retomada do vídeo sem que a TV encerre o app.

# Importação na TV (Fase 3)

**Estado: concluída. Testes 7 e 8 feitos pelo usuário em 27/12/2026, na mesma TV, com listas geradas no computador. Nenhuma falha.**

| Teste | Tempo total | Rede | Leitura | Gravação | Guardado |
|---|---|---|---|---|---|
| M3U com 50 mil itens | 27,4 s | 4,1 s | 23,0 s | 0,3 s | 2,5 MB |
| M3U com 100 mil itens | 53,6 s | 7,3 s | 45,5 s | 0,8 s | 5,0 MB |
| Xtream com 33 mil itens | 28,4 s | 17,7 s | 10,6 s | 0,1 s | 1,4 MB |
| Guia com 1.000 canais e 168 mil programas | 37,3 s | 1,6 s | 35,4 s | 0,3 s | 2,1 MB |
| M3U com 10 mil itens, pelo serviço (User-Agent) | 11,3 s | 1,5 s | 9,7 s | 0 s | 0,5 MB |

"Rede" é só o tempo parado à espera de dados. O download continua durante a leitura, então ele também pode atrasá-la. Só baixar a lista de 50 mil levou 16,0 s, a 6 Mbit/s.

- **A meta de 30 s para 50 mil itens foi cumprida, com pouca folga.** A TV lê cerca de 15 vezes mais devagar que o computador.
- **A tela não travou.** Maior pausa: 83 ms nas listas de 50 mil e 151 ms no guia, acima da meta de 100 ms para responder a uma tecla. Medir de novo quando o guia for atualizado com telas reais.
- **Lista guardada:** primeira tela em 279 ms com o app aberto, salto de até 130 ms. Programação de 12 canais seguidos em 285 ms e de 12 espalhados em 522 ms.
- **Queda e cancelamento** mantiveram a lista anterior. Cinco atualizações seguidas ocuparam sempre 7,1 MB, e excluir devolveu o espaço.
- **A TV encerrou o app durante a importação em segundo plano.** Ao reabrir, a lista estava inteira, a sobra foi apagada e a primeira tela apareceu em 2,5 s, dentro da meta de 4 s. O app real terá mais o que abrir.

## Fase 1 repetida no mesmo dia

O usuário repetiu os testes da Fase 1. O que mudou:

| O quê | Antes | Agora |
|---|---|---|
| Sair do app com um vídeo e voltar | A TV encerrou o app nas duas vezes | Após 20 s fora, a TV manteve o app, e o vídeo voltou em 1,9 s, com `webOSRelaunch`. **Os dois casos acontecem** e precisam ser tratados |
| Teclas do controle | Sem registro | Voltar 461; setas 37 a 40; números 48 a 57; cores 403 a 406; Play 415. A TV manda também 1537 logo antes de uma seta, o que parece ser o aviso de que o cursor sumiu |
| hls.js | Não carregou a lista | Tocou. A causa da falha anterior segue desconhecida |
| MKV com DTS | Imagem sem som | Sem imagem em 20 s, com a rede parando no meio. Continua não suportado |
| MKV com Dolby Digital | Tocou | Tocou, mas começou em 16 s, e o salto falhou. A rede pode ser a causa: medir de novo na Fase 7 |
| Cota | 36 MB | 35 MB |

**Ainda sem registro:** teclas de canal e de pausa, e o efeito de um toque em Voltar na raiz.

# Base do app na TV (Fase 4)

Em 28/12/2026, o usuário abriu o app na 50UN7310PSC (webOS 5.6.2), com o [roteiro da Fase 4](TV_SETUP.md#base-do-app-fase-4), e respondeu: "Tudo certo na TV".

A aprovação é geral. Não há registro por item nem medidas, então continuam sem número:

- tempo para importar e para excluir uma lista real;
- memória ao percorrer capas por vários minutos;
- uso do Magic Remote, que era opcional no roteiro.

# Configuração pelo celular ou computador na TV (Fase 5)

Em 28 e 29/12/2026, o usuário seguiu o [roteiro da Fase 5](TV_SETUP.md#configuração-pelo-celular-ou-computador-fase-5) na 50UN7310PSC, com um Galaxy S26+ e um computador.

| O quê | Resultado relatado |
|---|---|
| Conectar pelo computador | Funcionou |
| Conectar pelo celular | Só com todos os aparelhos no Wi-Fi de 2,4 GHz. No de 5 GHz, conectou uma vez e depois falhou |
| Primeira lista em até 2 minutos, pelo celular (PAR-6) | Cumprida |
| Importar uma conta Xtream real, com 58.184 canais, 138.967 filmes e 30.918 séries | De 2 a 4 minutos, sem falha. É uma estimativa do usuário |
| Cinco minutos sem tocar no controle | A proteção de tela não apareceu |
| Sair da tela e voltar | Apareceu um PIN novo |

**A falha no 5 GHz foi da rede.** O Chrome do celular mostrou `ERR_ADDRESS_UNREACHABLE`, enquanto a página respondia ao computador 20 de 20 vezes. Tempo de resposta visto do computador, em 160 tentativas por rede, sem perda:

| Rede | TV, mediana | TV, pior | Roteador, mediana | Roteador, pior |
|---|---|---|---|---|
| 5 GHz | 191 ms | 1,9 s | 83 ms | 1,1 s |
| 2,4 GHz | 9 ms | 1,1 s | 13 ms | 1,2 s |

Os picos também aparecem até o roteador, então não vêm da TV. A causa não foi identificada. Levar em conta na Fase 6, ao avaliar travamentos.

**Ainda sem registro:** envio de arquivo M3U pela página e velocidade da decifragem, proteção de tela em esperas maiores que 5 minutos, lista com User-Agent e formato do `sender`.

# TV ao vivo no computador (Fase 6)

Ensaio de 29/12/2026, com `npm run smoke` e `npm run live:rehearse`. **Esta parte é só do computador.** O que o usuário viu na TV está [mais abaixo](#filmes-séries-início-e-busca-na-tv-fase-7). O Chromium 68 do computador não toca H.264, então o vídeo real foi ensaiado no Chrome atual, que por sua vez não abre MPEG-TS sozinho. Os tempos só servem para comparar versões.

| O quê | HLS | MPEG-TS, pela reserva | Com User-Agent, pelo proxy |
|---|---|---|---|
| Prévia até a primeira imagem | 2,9 s | 4,9 s | 4,0 s |
| Da prévia para a tela cheia | Sem recomeçar | Sem recomeçar | Não medido |
| Troca de canal | 1,3 s, após troca rápida de 3 | 3,3 s | 3,3 s |
| Queda do servidor percebida em | 24 s, com o vídeo já baixado | 0,1 s | 0,1 s |
| Imagem de volta depois de o servidor voltar | 2,2 s | 2,6 s | 4,7 s |

Também conferidos: canal com dois áudios no HLS, aviso de conta em uso, todos os pedidos de canal pelo proxy e telas em inglês e português no Chromium 68.

O MPEG-TS leva mais tempo aqui porque o app insiste uma vez no player nativo antes da reserva. Na TV, o nativo toca esse formato.

# TV ao vivo na TV (Fase 6)

Em 29/12/2026, o usuário testou o [roteiro da Fase 6](TV_SETUP.md#tv-ao-vivo-fase-6) na 50UN7310PSC, com a própria lista.

| O quê | Resultado relatado |
|---|---|
| Imagem e som no lugar certo, na prévia e em tela cheia | Sim |
| Queda da rede por 30 s e por 3 min | A imagem volta sozinha |
| Sair com Home e voltar | Abre no canal que estava tocando |
| Desligar e ligar a TV | Abre no canal que estava tocando |
| Troca de canal | Menos de 3 s "aparentemente", mas de 4 a 6 s até terminar de sintonizar. São estimativas do usuário |

**A troca ficou no limite da meta de 3 s**, pela estimativa do usuário, depois da mudança descrita abaixo. O que se sabe da espera:

- **O player da TV.** Na Fase 1, com HLS ao vivo na rede local, ele avisou que tocava aos 2,4 s, parou para carregar e só voltou aos 7,6 s.
- **O app.** São 0,5 s para a TV soltar o decodificador. Funciona, mas nunca se testou menos do que isso. Ele também mantinha o "Sintonizando" até o relógio do vídeo avançar duas vezes. Depois deste teste, passou a bastar 0,2 s de vídeo. Com essa mudança, no mesmo dia, o usuário viu a imagem andar em 3 a 4 s, e o aviso sumir quase junto. Comparou HLS com MPEG-TS nos canais dele: a mesma duração, cerca de 3 s, sem chegar a 4 s.
- **A rede e o servidor.** Não medidos.

**Ainda sem registro:** troca de áudio, Magic Remote, canais de teste com defeito, proteção de tela com a prévia parada e uso por várias horas.

# Filmes, séries, Início e busca no computador (Fase 7)

Ensaio de 29/12/2026, com `npm run smoke` e `npm run live:rehearse`. **Esta parte é só do computador.** O que o usuário viu na TV está [mais abaixo](#filmes-séries-início-e-busca-na-tv-fase-7). O vídeo H.264 foi ensaiado no Chrome atual, com um filme de 10 minutos. Os tempos só servem para comparar versões.

| O quê | MP4 | MKV, com dois áudios |
|---|---|---|
| Assistir até a primeira imagem | 0,5 s | 0,5 s |
| Avanço de 5 minutos | Parou em 300,3 s | Parou em 300,3 s |
| Queda do servidor aos 7 minutos | Voltou sozinho em 420,3 s | Voltou sozinho em 420,3 s |
| Sair e continuar | Do mesmo ponto, com imagem em 0,4 s | Do mesmo ponto, com imagem em 0,4 s |
| Pausa | Não andou | Não andou |

Também conferidos no Chromium 68, em inglês e português: páginas, temporadas, favoritos, Início, busca, filme fora do ar, formato inválido e volta ao mesmo lugar depois de a TV fechar o app.

# Filmes, séries, Início e busca na TV (Fase 7)

Em 29/12/2026, o usuário seguiu o [roteiro da Fase 7](TV_SETUP.md#filmes-séries-início-e-busca-fase-7) na 50UN7310PSC (webOS 5.6.2) e aprovou: "tudo certo". Os tempos são estimativas dele, sem cronômetro.

| O quê | Com a lista dele | Com os filmes de teste, na rede local |
|---|---|---|
| Abrir um filme | **De 10 a 15 s** | **De 1 a 2 s** |
| Avançar | De 4 a 5 s, às vezes menos | Certo em MP4 e MKV, sem tempo anotado |
| Continuar de onde parou | Sem registro | Certo em MP4 e MKV |
| Trocar o áudio | Sem registro | Certo no MKV |
| Primeiro resultado da busca | Menos de 1 s, com 228 mil itens | |
| Início | Mostrou o que estava em andamento e os favoritos | |
| Instalar uma versão nova por cima | A lista continuou lá. As duas versões tinham o mesmo formato de banco | |

**A demora para abrir não é do app nem da TV em si**, que abrem um filme local em 1 a 2 s. Sobram o provedor, a internet e os arquivos dele, que são maiores e podem exigir mais leituras. Não se sabe quanto cabe a cada um.

- **Uma série, e só ela, não abriu:** "Esta TV não reproduz este vídeo". A rede e a conta responderam, o servidor mandou dados que não são texto, e a TV recusou o arquivo duas vezes. Não se sabe se é um formato não aceito ou um arquivo com defeito, então o texto passou a citar os dois.
- **Faltava recolher a barra com Voltar.** Ela só sumia sozinha, em 6 s. Agora a primeira pressão a recolhe, e a seguinte sai. Conferido na TV.
- **O Developer Mode saiu da conta sozinho**, e a TV removeu o app com os dados. Por isso, a abertura de um banco da Fase 6 pela versão nova só foi testada no computador, com um banco simplificado.

**Ainda sem registro:** conta com uma só conexão, pausa longa, arquivo só com áudio DTS, Magic Remote, queda do servidor no meio de um filme e volta depois de segurar Voltar. A pausa longa e a volta depois de segurar Voltar foram conferidas na [Fase 9](#medidas-na-tv-fase-9).

# Legendas no computador (Fase 8)

Ensaio de 29/12/2026, com testes e `npm run smoke`, contra um provedor simulado. **Esta parte é só do computador**, e nenhum download real foi feito.

- **Conferido no Chromium 68, em inglês e português:** configurações, conta recusada e aceita, busca, download, texto com acentos sobre o vídeo, sincronia, aparência, lista longa com nomes reais, volta depois de desligada e legenda sem os controles.
- **Conferido na API real, sem chave:** ela responde a páginas web (CORS) e recusa quem não tem chave com HTTP 403.
- **Só a TV comprova:** a API aceitando a chave e o app, a legenda sobre o vídeo H.264 do player da TV, a sincronia com arquivos reais, se a TV liga sozinha a legenda do vídeo, e se a conexão extra do hash incomoda o provedor do usuário.

# OpenSubtitles na TV (Fase 8)

Roteiro executado pelo usuário em 30/12/2026: **tudo certo**. O provedor aceita o app a partir da TV. O usuário não informou tempos.

# SubDL no computador (Fase 8)

Ensaio de 30/12/2026, contra um provedor simulado. **Nenhuma chave real foi usada.**

- **Conferido no Chromium 68, em inglês e português:** chave recusada e aceita, enviada por um celular simulado, e os resultados dos dois provedores juntos.
- **Conferido na API real, sem chave válida:** ela responde a páginas web (CORS) e recusa a chave com HTTP 403. Baixar sem chave aceita também é recusado, embora a documentação cite 300 downloads anônimos por dia.
- **Só a TV comprova, com uma chave real:** se a chave gratuita baixa arquivos, o formato exato das respostas e se as legendas de séries vêm do episódio certo.

# SubDL na TV (Fase 8)

Roteiro executado pelo usuário em 30/12/2026, com uma chave dele: **tudo certo**. O roteiro inclui salvar a chave, baixar a legenda de um filme e conferir a de um episódio. O usuário não deu detalhes de cada parte.

Não verificado: se o download do SubDL redireciona para outro servidor, e como o app reage na TV a um arquivo RAR ou ao fim do limite diário.

# Desempenho e uso prolongado no computador (Fase 9)

Ensaio de 30/12/2026, no Chromium 68, com `npm run endurance`. **Esta parte é só do computador**: os tempos não valem para a TV. O ensaio repete canais, filmes, séries e páginas, com o processador 4 vezes mais lento.

| O quê | Resultado |
|---|---|
| 15 voltas em 5 minutos | Elementos e ouvintes da página iguais em todas. Memória da página de 8,2 para 9,0 MB, cada vez mais devagar |
| Memória do processo inteiro, com capas de 342x513 | Sobe até 595 MB na 7ª volta e fica entre 593 e 598 MB até a última |
| O mesmo, com capas de 16x24 | Fica perto de 160 MB. **A diferença é o cache de imagens do navegador**, que tem limite |
| Resposta às teclas | 37 ms em 9 de 10, pior 84 ms, em 384 teclas |
| Troca de canal, da tecla à imagem que anda | 0,9 s, com servidor no próprio computador. Desse tempo, 0,5 s é a espera para a TV soltar o decodificador |
| Maior pausa da tela | 60 ms |
| Lista de 228 mil itens | Busca em 0,9 s. A página cresceu 1 MB, e o processo, cerca de 50 MB, com capas pequenas |

- **O teto do cache de imagens na TV é outro** e não se conhece. `npm run tv:measure` lê a memória do processo lá.
- **O medidor da TV** foi ensaiado só contra o Chromium 68 do computador, inclusive com uma conexão que cai sem avisar. Falta saber se o inspetor e o monitor da LG respondem na TV do usuário.
- **Limite do medidor:** outra tecla apertada durante a troca, ou logo antes de uma queda sozinha, confunde a conta. Por isso, o roteiro pede para esperar cada imagem.
- **Ele conta a imagem quando o vídeo anda**, e não pelo aviso do player, que na TV chega segundos antes.
- `will-change` foi retirado do único lugar que o usava: a animação já ganha camada própria enquanto roda. Não há mais o que medir.
- **Relógio uma hora adiantado, corrigido:** o Chromium 68 ainda aplica o horário de verão do Brasil, que acabou em 2019. Afetava também os horários da programação, de novembro a fevereiro. Não se sabe se a TV tinha o mesmo erro.
- **Cancelar uma importação, corrigido:** quem cancelasse no instante em que a tela aparecia não cancelava nada. E o celular só era avisado depois da limpeza, que pode levar segundos.
- **Voltar no instante da troca de tela, corrigido:** por um momento, a tecla ainda ia para a tela que tinha saído, e nada acontecia. Era raro, e só o computador ocupado o mostrou.
- **Filme que demora de 10 a 15 s:** nada foi mudado no app. Um filme local abre em 1 a 2 s na mesma TV.

- **Próximo episódio perdido, corrigido:** se a lista terminasse de atualizar enquanto o app buscava o episódio seguinte, a série sumia de "Continuar assistindo".

# Medidas na TV (Fase 9)

Em 31/12/2026, o usuário usou o app na 50UN7310PSC por 14 minutos, com a própria lista, e `npm run tv:measure` mediu.

| Medida | Resultado | Meta |
|---|---|---|
| Abertura | 3,4 s, sem contar o que a TV leva antes de abrir a página | 4 s: cumprida |
| Resposta às teclas, 290 vezes | 63 ms na metade, 183 ms em 9 de 10, pior 1,3 s. 74% dentro da meta | 100 ms: **não cumprida** |
| Troca de canal em tela cheia, 15 vezes | De 3,2 a 5,6 s, 4,5 s na metade. Nenhuma dentro da meta | 3 s: **não cumprida** |
| Abrir filme ou episódio, 2 vezes | 4,6 s e 7,9 s | Sem meta |
| Memória da página | De 8,2 a 8,5 MB nas leituras depois da limpeza | Faltam as 4 horas |
| Memória do processo | De 46 a 126 MB, 50 MB no fim | Faltam as 4 horas |

Nenhum erro de vídeo e nenhuma queda de imagem.

**Teclas lentas: causa provável corrigida, falta medir de novo na TV.** Elas se juntaram em dois momentos: logo depois de abrir o app e na grade de filmes, ao sair do canal. São os momentos em que a atualização da lista e da programação costuma rodar, mas a medição não registra se ela rodava. No Chromium 68 do computador, 4 vezes mais lento e preso a um só núcleo, a mesma grade deu:

| Grade de filmes, uma tecla a cada 0,25 s | Na metade | 9 de 10 | Acima de 100 ms |
|---|---|---|---|
| Sem atualização | 25 a 27 ms | 33 a 47 ms | 0 de 30 |
| Com a lista atualizando, antes | 123 ms | 179 ms | 43 de 60 |
| Com a lista atualizando, agora (duas rodadas) | 29 e 42 ms | 41 e 69 ms | 0 e 1 de 60 |

A atualização agora cede a vez enquanto alguém usa o controle. Em troca, demora até 5 minutos a mais para terminar. O medidor passou a separar as teclas apertadas durante uma atualização, para a TV confirmar ou não a causa. As pausas de mais de 1 s na página podem ter também outra origem.

**Segunda rodada, no mesmo dia, com a correção.** O usuário informou o formato de cada uma.

| | HLS, 10h57 | HLS, 11h07 | MPEG-TS, 11h18 |
|---|---|---|---|
| Lista atualizando durante as trocas | Sim | Não | Não |
| Trocas em tela cheia | 18 | 16 | 14 |
| Da tecla à imagem, na metade | 5,5 s | 6,7 s | 4,8 s |
| Até o app pedir o canal | 0,6 s | 0,6 s | 0,6 s |
| Até a TV abrir o vídeo | 3,5 s | 3,6 s | 2,6 s |
| Até a imagem andar | 1,0 s | 2,3 s | 1,7 s |
| Troca mais rápida | 3,4 s | 5,3 s | 3,6 s |
| Teclas sem atualização, dentro da meta | 85% | 82% | 92% |
| Teclas durante a atualização, dentro da meta | 38% de 170 | Nenhuma tecla | Uma só, de 22 s, sem explicação |
| Abertura | 3,4 s | **4,5 s** | 2,9 s |

- **A troca não chega à meta de 3 s em nenhum formato.** O app responde por 0,6 s. O resto se passa depois que ele pede o canal: provedor, rede e player da TV. A medição não separa os três.
- **MPEG-TS foi cerca de 2 s mais rápido** que o HLS medido dez minutos antes, mas só 0,7 s mais rápido que o HLS das 10h57. O próprio HLS variou mais de 1 s entre as rodadas, então a diferença é um indício, não uma prova.
- **As teclas durante a atualização continuaram lentas, e a causa foi a própria correção.** O descanso tinha um limite de 2 minutos ao todo, e as trocas de canal pediam 6 s cada uma. Pelos horários, o limite acabou perto das 11h01, e a grade de filmes, um minuto depois, não teve descanso nenhum: 132 teclas, a maioria acima de 100 ms. Agora só o controle pede descanso, e o limite é de 5 minutos. Falta medir na TV.

**Terceira rodada, às 11h35, só na grade de filmes, com o descanso corrigido.**

| Teclas | Com a lista atualizando (846) | Sem atualização (133) |
|---|---|---|
| Na metade | 62 ms | 49 ms |
| Dentro da meta de 100 ms | 79% | 92% |
| Acima de 0,5 s | 20, a pior de 6,8 s | Nenhuma |

- **A atualização é a principal causa das travadas:** sem ela, nenhuma nesta rodada. Em outras, sem ela, já houve teclas de 1,2 e 1,3 s.
- **O descanso melhora a média, mas não evita as travadas.** Elas aconteceram enquanto ele agia e sumiram perto da hora em que o limite de 5 minutos acabou. Não se sabe por quê. O que prende a página não foi achado: salvar a posição a cada tecla foi testado no Chromium 68 e descartado.
- **O que mudou:** a atualização começava ao sair do canal, justo quando o usuário ia navegar. Agora começa após 30 s sem tecla ou com um canal tocando há 1 minuto. Na segunda rodada, ela correu junto com 18 trocas de canal, sem erro nem queda da imagem.

**Quarta rodada, às 11h54, com a nova hora da atualização.** Seis minutos: grade de filmes e depois um canal em tela cheia.

- **A hora está certa:** nenhuma atualização durante a navegação. Ela começou com um canal tocando em tela cheia.
- **Imagem durante a atualização:** nenhum erro nem volta da imagem. A atualização inteira coube em cerca de 3 minutos de canal. O medidor não vê engasgos curtos: falta a resposta de quem assistiu.
- **Teclas, sem atualização (76):** 53 ms na metade e 74% na meta, menos que os 92% da rodada anterior. São poucas teclas, e incluem abrir telas e o canal.
- **Uma tecla de 12,4 s, sem atualização.** A pior tarefa da página naquele minuto durou 0,4 s. O mesmo houve às 11h19 (22,4 s). Hipótese, não provada: a TV cobriu o app, por exemplo com Voltar na primeira tela. O medidor agora mostra, para teclas acima de 1 s, onde elas esperaram, se era Voltar e se o app perdeu o foco.

**Quinta rodada, às 12h11, com os canais do computador.** 12 trocas em tela cheia. O roteiro pedia a lista de testes em MPEG-TS; o medidor não registra a lista nem o formato.

| | Canais do computador | Provedor, MPEG-TS, 11h18 |
|---|---|---|
| Da tecla à imagem, na metade | 4,5 s | 4,8 s |
| Até o app pedir o canal | 0,6 s | 0,6 s |
| Até a TV abrir o vídeo | 1,0 s | 2,6 s |
| Até a imagem andar | 2,8 s | 1,7 s |
| Troca mais rápida | 3,5 s | 3,6 s |

- **Sem internet nem provedor, a troca quase não melhora.** A maior parte da espera se passa na TV: 3,8 s dos 4,5 s vêm depois que o app pede o canal. A rede da casa está nessa conta.
- **Não é um piso exato.** O servidor de testes manda 2 s de vídeo de uma vez e o resto em tempo real. Um provedor que adianta mais pode encurtar a última etapa, como a coluna da direita sugere.
- **Nenhuma troca ficou em 3 s**, nem aqui nem na rodada das 11h18. Por isso, o usuário mudou a meta para 5 s em metade das trocas.
- **Com a nova meta:** cumprida em MPEG-TS (4,8 s no provedor). Em HLS, uma rodada ficou dentro (4,5 s) e duas fora (5,5 e 6,7 s).
- **Teclas:** 28, com 68% na meta. Quase todas trocam de canal ou abrem telas.
- **Teclas acima de 1 s:** nenhuma. A hipótese do Voltar segue sem prova.

**Conferência rápida (parte 3 do roteiro).** O usuário fez os cinco testes e disse que estão corretos: relógio e programação, idioma, retomada de um filme depois de fechar o app, pausa de 10 minutos e "Tirar títulos".

**Depois da validação, só com testes no computador.** A última revisão achou que o tempo de um filme contava como navegação: ao sair dele, a atualização podia começar com o usuário na grade. Corrigido, junto com a atualização esquecida enquanto outra lista chegava, o aviso de rede de volta perdido e a atualização com o app escondido. A TV ainda não rodou esta versão.

**Troca de canal: onde está a demora, antes da segunda rodada.** O app gasta 0,5 s para a TV soltar o decodificador. O resto se divide entre provedor, rede e player da TV, e esta medição não separava as partes. O medidor agora mostra três: até o app pedir o canal, até a TV abrir o vídeo e até a imagem andar. Em duas trocas de 4,7 e 4,8 s, a página não teve nenhuma pausa longa: ali, a espera foi da TV, da rede ou do provedor.

# Simulators da LG (Fase 9)

Rodada de 31/12/2026, no Ubuntu 24.04, com `npm run simulators`: as telas do app, filmes e séries, e TV ao vivo, só com teclas de controle remoto. **Todas as partes passaram nas seis versões**, cada parte em um dos dois idiomas. A LG só garante o 26 neste Ubuntu, mas os outros também abriram.

| Simulator | Motor que ele usa de fato |
|---|---|
| webOS TV 26 e 25 | Chrome 120. O 26 se apresenta ao app como 132 |
| webOS TV 24 | Chrome 108 |
| webOS TV 23 | Chrome 94 |
| webOS TV 22 | Chrome 87 |
| webOS TV 6.0 | Chrome 79 |

**O que os Simulators não provam:**

- Vídeo de verdade: o teste usa um WebM pequeno. HLS nativo, TS, MKV e troca de áudio dependem da TV.
- O serviço do app: a configuração pelo celular e as listas com User-Agent próprio não foram testadas neles.
- A rede: eles sempre dizem que a TV está desconectada, e o teste troca essa resposta.
- Voltar com o teclado na tela: ele vai para o teclado do Simulator, que o teste não alcança. O campo é deixado com OK.
- Voltar na primeira tela, que sai do app, e o Magic Remote de verdade.
- O webOS 5, que não tem Simulator. O Chromium 68 e a TV do usuário cobrem essa versão.

# Critérios de aceite (SPEC, seção 10)

Situação em 31/12/2026.

| # | Critério | Situação |
|---|---|---|
| 1 | Telas em inglês e pt-BR, sem texto fixo nem cortado | Cumprido: conferido no Chromium 68, nos Simulators e, pelo usuário, na TV |
| 2 | `ux-reviewer` sem pendência crítica ou importante | Cumprido na revisão final, depois de tirar das Configurações a tela interna "Avaliação do app". A opção "Tirar títulos" foi revista depois, e os 4 achados importantes foram corrigidos |
| 3 | Instala e roda na UN7310PSC sem travar | Validado fase a fase. **Faltam as 4 horas**, que o usuário não pôde fazer ainda |
| 4 | Simulators, com registro do que não pôde ser validado | Cumprido nas seis versões, de 6.0 a 26. [O que eles não provam](#simulators-da-lg-fase-9) |
| 5 | PAR-6 (primeira lista em 2 minutos) e ESC-4 | PAR-6 validado na TV. ESC-4 conferido pelos testes |
| 6 | Metas medidas na TV | Importação medida e abertura cumprida. Troca de canal na meta, revista para 5 s, em [MPEG-TS](#medidas-na-tv-fase-9), e em HLS só em uma de três rodadas. **Teclas fora da meta em parte das vezes.** Sem atualização, de 74% a 92% das teclas na meta, conforme a rodada. A nova hora da atualização foi medida e não atrapalha a navegação. Faltam explicar as teclas acima de 10 s e medir as 4 horas. O usuário fechou a fase com isso em aberto |
| 7 | Testes automatizados | `npm run verify` |
