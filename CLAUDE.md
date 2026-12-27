# Sintonia: player de IPTV para LG webOS

App web empacotado (.ipk) que reproduz listas do próprio usuário. Não inclui, distribui nem sugere conteúdo, listas ou provedores.

**Fase atual: 0 (fundação), concluída. A Fase 1 aguarda o ok do usuário.** Fases e estado em `docs/ARCHITECTURE.md`.

## Comandos

| Tarefa | Comando |
|---|---|
| Rodar no navegador | `npm run dev` |
| Tudo (obrigatório antes de commit) | `npm run verify` |
| Testes / lint / CSS / tipos | `npm test`, `npm run lint`, `npm run lint:css`, `npm run typecheck` |
| Baixar o Chromium 68 (uma vez) | `npm run chromium68` |
| Teste de fumaça no Chromium 68 | `npm run build && npm run smoke` |
| Gerar o .ipk em `build/` | `npm run package` |
| Instalar na TV | `npx ares-install --device <tv> build/<arquivo>.ipk` |
| Abrir na TV | `npx ares-launch --device <tv> com.sintonia.tv` |

## Restrições do webOS 5 / Chromium 68

- Alvo: webOS TV 5.6.2 e posteriores. Base: Chromium 68; serviços JS em Node 8.12.
- O app abre por `file://`: bundle clássico único, sem `type="module"`, `import()` ou code splitting.
- O core-js cobre os recursos novos da linguagem (`es.*`). **Não** cobre APIs web, `Intl`, `WeakRef` nem flags novas de RegExp: detecte e ofereça alternativa.
- Datas: use `hour`, `minute`, `day`, `month`. `dateStyle` e `timeStyle` falham sem erro. No i18next, não use os formatos `relativetime` e `list`.
- CSS proibido: `gap` em flex, `inset`, `aspect-ratio`, `clamp()/min()/max()`, `:focus-visible`, `:is()`, `backdrop-filter`, propriedades lógicas. O lint barra.
- Um só elemento de mídia ativo por vez. Evite `transform`, `opacity` e `border` no `<video>`.
- Não presuma que algo funciona no webOS 5. Separe o que foi testado do que só a TV comprova. **Nunca afirme ter testado na TV.**

## Código

- TypeScript estrito, sem `any`. `domain/` não importa React nem webOS; plataforma só em `platform/`.
- Todo texto visível vem de `app/src/i18n/{en,pt-BR}.json`. Inglês é o fallback.
- Código completo: sem TODO nem trechos omitidos. Código em inglês; docs e commits em português.

## Credenciais

- Nunca versionar credenciais, URLs reais de listas, chaves de API ou chave/passphrase do Developer Mode.
- A chave do OpenSubtitles fica em `app/.env.local` e entra só no build. Nunca crie campo para o usuário digitá-la: os termos proíbem.
- Senhas e URLs com credenciais nunca aparecem em logs ou telas.

## Fechamento de fase

`npm run verify` passa, revisores pertinentes sem pendência crítica, docs atualizadas e o usuário validou na TV o que depende dela. Só então commit, e aguardar o ok para a próxima fase.

## Subagentes

`webos-reviewer`, `ux-reviewer`, `qa`, `security-reviewer`. Eles não veem a conversa: informe objetivo, arquivos, fase atual e os `docs/` relevantes.

## Documentos

- `docs/SPEC.md`: regras de negócio e critérios de aceite
- `docs/ARCHITECTURE.md`: arquitetura, decisões, riscos e fases
- `docs/DESIGN_SYSTEM.md`: tokens, foco e padrões de tela
- `docs/ROADMAP.md`: melhorias, só com aprovação
