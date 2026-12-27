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
| Quais teclas chegam? Um toque em Voltar no menu abre a Home? | Sem registro: o app fechou antes de gravar | Conferir na Fase 4, com a navegação real |

## Observações

- **Demora para começar:** de 2 a 20 s. A causa provável é o Wi-Fi: cada segmento de 4 s levou cerca de 4 s para chegar, perto de 3 Mbit/s, a mesma taxa do vídeo. O ping até a TV variou de 3 a 326 ms. Estes tempos não medem o player. Medir de novo na Fase 6, com rede melhor ou vídeo mais leve.
- **Serviço parado leva cerca de 4 s para responder** à primeira chamada. Em perfis com User-Agent, iniciar o serviço ao abrir o app.
- **`Range` em listas HLS:** a TV sempre pede com `bytes=0-`. A correção do proxy era necessária.
- **hls.js:** falhou ao carregar a lista, sem que o pedido chegasse ao servidor. No Chromium 68 de computador ele carrega a lista. Causa desconhecida.

## Não coberto por esta fase

Uso prolongado, troca rápida de canais, queda de rede durante a reprodução, servidores reais e retomada do vídeo sem que a TV encerre o app.
