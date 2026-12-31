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
- **O app.** São 0,5 s para soltar o decodificador, que a TV exige. Ele também mantinha o "Sintonizando" até o relógio do vídeo avançar duas vezes. Depois deste teste, passou a bastar 0,2 s de vídeo. Com essa mudança, no mesmo dia, o usuário viu a imagem andar em 3 a 4 s, e o aviso sumir quase junto. Comparou HLS com MPEG-TS nos canais dele: a mesma duração, cerca de 3 s, sem chegar a 4 s.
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

**Ainda sem registro:** conta com uma só conexão, pausa longa, arquivo só com áudio DTS, Magic Remote, queda do servidor no meio de um filme e volta depois de segurar Voltar.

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
