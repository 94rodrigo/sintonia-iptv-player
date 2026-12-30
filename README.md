# Sintonia

Player de IPTV para TVs LG com webOS 5.6.2 ou posterior. Reproduz listas Xtream e M3U **do próprio usuário**. Não inclui, distribui nem sugere conteúdo, listas ou provedores.

**Estado: Fase 7 (filmes, séries, Início e busca) concluída e validada na TV.** Já dá para adicionar listas Xtream e M3U pelo celular, pelo computador ou pelo controle remoto; assistir a canais, filmes e séries; continuar de onde parou; guardar favoritos e buscar na lista inteira. **As legendas ainda não funcionam:** aparecem só como mockup, em Configurações. Veja as fases em [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Começar (Ubuntu)

Requer Node 22.12 ou posterior e `unzip`.

```bash
npm install
```

```bash
npm run tools
```

O segundo comando baixa cerca de 115 MB para os testes: o Chromium 68 e o Node 8.12, as versões da TV.

| Tarefa | Comando |
|---|---|
| Rodar no navegador, com recarga automática | `npm run dev` |
| Verificar tudo | `npm run verify` |
| Gerar o `.ipk` em `build/` | `npm run package` |
| Ligar um provedor de testes para a TV, com canais e filmes fictícios | `npm run provider` |
| Ensaiar canais e filmes com vídeo H.264, com Chrome instalado | `npm run build && npm run live:rehearse` |
| Gerar o diagnóstico e ligar o servidor de testes | `npm run poc` |
| Ensaiar o diagnóstico no computador, com Chrome instalado | `npm run poc -- --build-only && npm run poc:rehearse` |
| Ensaiar só as importações grandes, no Chromium 68 | `npm run poc -- --build-only && npm run poc:rehearse -- --data` |

O relatório de cobertura fica em `coverage/index.html`, e as telas capturadas no Chromium 68, em `build/smoke/`.

### Problemas comuns

- **`Cannot find module '../rolldown-binding...'`**: o npm pulou um pacote opcional. Rode `npm install` de novo.
- **Alertas do `npm audit`**: hoje vêm todos da CLI da LG (`@webos-tools/cli`), ferramenta de desenvolvimento que não entra no app.

## Na TV

O passo a passo, da conta LG ao roteiro de testes, está em [docs/TV_SETUP.md](docs/TV_SETUP.md). O guia de emulador e Simulators entra na Fase 9.

## Segurança

Nunca grave no repositório credenciais, URLs reais de listas ou chaves. Chaves locais ficam em `app/.env.local` (modelo em `app/.env.example`). Quem compila o próprio pacote usa a própria chave de desenvolvedor do OpenSubtitles.

O `npm install` ativa um hook que procura credenciais antes de cada commit. Ele pega os formatos mais comuns, não todos. Ao publicar no GitHub, ative também *secret scanning* e *push protection*.

## Licença

[MIT](LICENSE). A fonte Barlow segue a licença [OFL-1.1](app/public/barlow-license.txt). Projeto independente, sem vínculo com a LG.
