# Arquitetura

## Visão geral

```
App web (React, Chromium 68)                 Serviço JS (Node 8.12)
 ui → state → domain → data ── Luna ──▶ pareamento LAN | requisições com User-Agent
                  │                                 ▲ HTTP, só com a tela aberta
                  ├─ Worker: M3U, XMLTV             └── navegador do computador/celular
                  ├─ IndexedDB: catálogo, histórico, legendas
                  └─ PlayerEngine: nativo → mpegts.js (TS) → hls.js (alternativa)
```

O serviço JS, o Worker e as alternativas do player dependem dos resultados da Fase 1.

## Pastas

| Pasta | Papel | Entra na fase |
|---|---|---|
| `app/src/platform` | Teclas, Voltar, idioma, Luna. Única camada que conhece o webOS | 0 |
| `app/src/i18n` | Traduções e configuração | 0 |
| `app/src/domain` | Regras puras, sem React nem webOS | 3 |
| `app/src/data`, `app/src/workers` | Provedores, cache e parsing | 3 |
| `app/src/state`, `app/src/ui` | Estado, componentes e telas | 2 a 4 |
| `app/src/player`, `app/src/subtitles` | Reprodução e legendas | 6 e 8 |
| `service/`, `shared/` | Serviço da TV e contratos comuns | 1 e 5 |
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
| D6 | Configuração por servidor na própria TV | Sem nuvem. **Depende da Fase 1.** Alternativa: página hospedada com dados cifrados no navegador |
| D7 | Chave do OpenSubtitles embutida no build | Exigência dos termos. Pode ser extraída do .ipk público, então deve ser dedicada e revogável. Trocá-la exige um novo .ipk, e versões antigas ficam sem legendas. Um administrador do serviço [confirma esse modelo](https://forum.opensubtitles.com/t/proper-flow-and-quotas-for-integration-into-free-app/8038) |

## Barreiras contra regressão

| Barreira | O que pega |
|---|---|
| ESLint | API web ausente no Chrome 68, opções de `Intl` que falham sem erro e texto fixo, no nosso código. O `eslint-plugin-compat` não conhece tudo: as lacunas achadas ficam em `eslint.config.js` |
| `stylelint` | CSS não suportado, inclusive `gap` em flex |
| `scripts/check-bundle.mjs` | Sintaxe posterior ao ES2019 e CSS proibido no bundle final, inclusive das dependências |
| `scripts/smoke-chromium68.mjs` | Erros ao abrir o bundle por `file://` em um Chromium 68 real |
| `scripts/check-secrets.mjs` | Formatos comuns de credencial, no disco e no que será commitado. Roda também no hook de pre-commit |

**Limites conhecidos:** as listas não são completas. Uma API web nova usada por uma dependência só é pega se o teste de fumaça passar por ela. O Chromium 68 de desktop também não reproduz mídia, memória nem Luna da TV.

## Fatos da plataforma

| Fato | Fonte |
|---|---|
| webOS 5.x = Chromium 68; 6.x = 79; 22 = 87; 23 = 94; 24 = 108; 25 = 120; 26 = 132 | [LG](https://webostv.developer.lge.com/develop/specifications/web-api-and-web-engine) |
| Serviços JS no 5.0 e no 6.0 usam Node 8.12.0 e encerram após 5 s ociosos, salvo atividade mantida | [LG](https://webostv.developer.lge.com/develop/guides/js-service-basics), [FAQ](https://webostv.developer.lge.com/develop/guides/js-service-faq) |
| Voltar = tecla 461. Com `disableBackHistoryAPI`, o app a recebe. Na raiz, o 5.0 abre a Home e o 6.0+ pergunta se quer sair | [LG](https://webostv.developer.lge.com/develop/guides/back-button) |
| Cookies não funcionam em app empacotado | [LG](https://webostv.developer.lge.com/develop/specifications/web-api-and-web-engine) |
| Só um `<video>` ou `<audio>` por vez | [LG](https://webostv.developer.lge.com/faq) |
| Formatos do 5.0: TS, MP4 e MKV com H.264/HEVC | [LG](https://webostv.developer.lge.com/develop/specifications/video-audio-50) |

## Riscos a resolver na Fase 1

| Risco | Se falhar |
|---|---|
| A TV recusa conexões da rede. No fórum da LG, uma resposta diz que a TV [não pode ser usada como servidor](https://forum.webostv.developer.lge.com/t/open-http-server/9585), sem explicar o motivo | Página hospedada |
| TS ao vivo não toca no player nativo | mpegts.js; senão, preferir HLS e avisar |
| Leitura de respostas sem CORS | Requisições pelo serviço JS |
| User-Agent próprio no vídeo | Proxy local ou limitação documentada |
| Worker em `file://`. No Chromium 68 de desktop, o Worker por arquivo falhou e o criado por Blob abriu | Parsing em fatias |
| `navigator.language` pode não refletir o idioma da TV | Ler o idioma do sistema via Luna |
| `platformBack` e tecla Voltar repetida no 5.6.2 | Ajustar em `platform/back.ts` |
| Pouca cota ou memória | Carregar por categoria |

## Segurança

- As credenciais ficam no armazenamento do app, que não é um cofre criptografado. Quem tiver acesso de desenvolvedor à TV pode lê-las.
- URLs de stream são segredos. Em Xtream, o catálogo guarda só o identificador, e a URL é montada na hora. Uma função única mascara todo log e erro.
- O pareamento usa HTTP na rede local. Os dados serão cifrados para uma chave temporária da TV, com o PIN **dentro** do conteúdo cifrado e um identificador de sessão de uso único. Isso protege contra escuta passiva, mas não contra quem altere a página na rede.
- `crypto.subtle` não existe em página HTTP comum. A cifragem usa uma biblioteca JavaScript pequena, candidata: tweetnacl, a provar na Fase 1 no Node 8.12.
- O serviço JS atende só o próprio app e só acessa `http` e `https`, com limites de tamanho, tempo e redirecionamento.
- A alternativa de página hospedada exigiria um intermediário na nuvem. Se for necessária, terá desenho próprio e sua aprovação antes.

## Fases

| Fase | Entrega | Estado |
|---|---|---|
| 0 | Fundação | Concluída |
| 1 | Prova de conceito na TV | Aguardando ok |
| 2 | Design system e mockups | |
| 3 | Dados: M3U, Xtream, XMLTV, armazenamento, mocks | |
| 4 | Base do app: foco, i18n, onboarding, perfis | |
| 5 | Configuração pelo computador | |
| 6 | TV ao vivo | |
| 7 | Filmes, séries, início e busca | |
| 8 | Legendas | |
| 9 | Fechamento: desempenho, Simulators, guia e aceitação | |
