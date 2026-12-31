# Sintonia: player de IPTV para LG webOS

App web empacotado (.ipk) que reproduz listas do próprio usuário. Não inclui, distribui nem sugere conteúdo, listas ou provedores.

**As nove fases estão concluídas. Falta o teste de 4 horas na TV (`docs/TV_SETUP.md`, parte 2), adiado pelo usuário. Situação de cada critério em `docs/POC_RESULTS.md`.** Fases e estado em `docs/ARCHITECTURE.md`.

## Comandos

| Tarefa | Comando |
|---|---|
| Rodar no navegador | `npm run dev` |
| Tudo (obrigatório antes de commit) | `npm run verify` |
| Testes / lint / CSS / tipos | `npm test`, `npm run lint`, `npm run lint:css`, `npm run typecheck` |
| Baixar Chromium 68 e Node 8.12 (uma vez) | `npm run tools` |
| Teste de fumaça no Chromium 68 (só uma parte: `-- pair`) | `npm run build && npm run smoke` |
| Ensaiar canais e filmes com H.264 no Chrome (só uma parte: `-- hls`) | `npm run live:rehearse` |
| Percorrer o app nos Simulators da LG (só um: `-- 26 films`) | `npm run build && npm run simulators` |
| Procurar vazamento de memória no Chromium 68 (lista gigante: `-- large`; minutos: `-- 5`) | `npm run build && npm run endurance` |
| Medir o app enquanto o usuário usa a TV | `npm run tv:measure` |
| Servidor de canais de teste para a TV | `npm run provider` |
| Gerar o .ipk em `build/` | `npm run package` |
| Gerar o .ipk público, sem chave, em `build/release/` | `npm run release` |
| Diagnóstico na TV e servidor de testes | `npm run poc` |
| Ensaiar o diagnóstico no computador (só importações: `-- --data` no fim) | `npm run poc -- --build-only && npm run poc:rehearse` |
| Instalar na TV | `npx ares-install --device <tv> build/<arquivo>.ipk` |
| Abrir na TV | `npx ares-launch --device <tv> com.sintonia.tv` |

## Restrições do webOS 5 / Chromium 68

- Alvo: webOS TV 5.6.2 e posteriores. Base: Chromium 68; serviços JS em Node 8.12.
- O app abre por `file://`: bundle clássico único, sem `type="module"`, `import()` ou code splitting.
- O core-js cobre os recursos novos da linguagem (`es.*`). **Não** cobre APIs web, `Intl`, `WeakRef` nem flags novas de RegExp: detecte e ofereça alternativa.
- Datas: use `hour`, `minute`, `day`, `month`. `dateStyle` e `timeStyle` falham sem erro. No i18next, não use os formatos `relativetime` e `list`.
- CSS proibido: `gap` em flex, `inset`, `aspect-ratio`, `clamp()/min()/max()`, `:focus-visible`, `:is()`, `backdrop-filter`, propriedades lógicas. O lint barra.
- `TextDecoder.decode(undefined)` falha: chame `decode()` sem argumento.
- Não declare o tipo de MKV no `<source>`: a TV recusa o arquivo. Legenda embutida em MKV não chega ao app.
- A TV encerra o app em segundo plano e ao segurar Voltar: salve o estado a cada mudança. Cota medida: 36 MB. Para liberar espaço no IndexedDB, apague o banco, não as linhas.
- Um só elemento de mídia ativo por vez. Evite `transform`, `opacity` e `border` no `<video>`.
- Não presuma que algo funciona no webOS 5. Separe o que foi testado do que só a TV comprova. **Nunca afirme ter testado na TV.**

## Código

- TypeScript estrito, sem `any`. `domain/` não importa React nem webOS; plataforma só em `platform/`. Só `state/lists.ts` fala com a `Library`, e só `state/subtitles.ts` com os provedores de legendas.
- `app/src/page` abre em celulares e computadores, não na TV: sem React, com `domain/` e i18n do app. O protocolo tem dois lados: `page/tv.ts` e `service/src/pairing.js`.
- `player/` não importa React nem conhece listas: recebe um `Target`. Só `player/screen.ts` cria o `<video>`; as telas usam `VideoSlot`.
- Foco, Voltar e rolagem: use as marcas de `docs/DESIGN_SYSTEM.md`; não trate setas em cada tela.
- Todo texto visível vem de `app/src/i18n/{en,pt-BR}.json`. Inglês é o fallback.
- Código completo: sem TODO nem trechos omitidos. Código e `README.md` em inglês; `docs/` e commits em português.

## Credenciais

- Nunca versionar credenciais, URLs reais de listas, chaves de API ou chave/passphrase do Developer Mode.
- A chave do OpenSubtitles fica em `app/.env.local` e entra só no build local. A Release do GitHub sai sem ela, por decisão do usuário: publique só o que `npm run release` gera. Nunca crie campo para o usuário digitá-la: os termos proíbem.
- Senhas e URLs com credenciais nunca aparecem em logs ou telas. Erros de dados usam `Failure`, só com código; todo outro texto passa por `maskSecrets`.

## Fechamento de fase

`npm run verify` passa, revisores pertinentes sem pendência crítica, docs atualizadas e o usuário validou na TV o que depende dela. Só então commit, e aguardar o ok para a próxima fase.

## Subagentes

`webos-reviewer`, `ux-reviewer`, `qa`, `security-reviewer`. Eles não veem a conversa: informe objetivo, arquivos, fase atual e os `docs/` relevantes.

## Documentos

- `docs/SPEC.md`: regras de negócio e critérios de aceite
- `docs/ARCHITECTURE.md`: arquitetura, decisões, riscos e fases
- `docs/DESIGN_SYSTEM.md`: tokens, foco e padrões de tela
- `docs/TV_SETUP.md`: instalação na TV e roteiros de avaliação
- `docs/POC_RESULTS.md`: o que foi provado e o que falta decidir
- `docs/ROADMAP.md`: melhorias, só com aprovação
