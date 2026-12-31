# Sintonia

Player de IPTV para TVs LG com webOS 5.6.2 ou posterior. Reproduz listas Xtream e M3U **do próprio usuário**. Não inclui, distribui nem sugere conteúdo, listas ou provedores.

**Estado: Fase 8 (legendas) concluída e validada na TV. Falta a Fase 9, de fechamento.** Já dá para adicionar listas Xtream e M3U pelo celular, pelo computador ou pelo controle remoto; assistir a canais, filmes e séries; continuar de onde parou; guardar favoritos e buscar na lista inteira. Em filmes e séries, dá para buscar legendas no OpenSubtitles.com, ajustar a sincronia e escolher a aparência. Veja as fases em [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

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

## Legendas

A busca precisa de uma chave de aplicativo do OpenSubtitles.com, que entra no pacote na hora do build. Sem ela, o app funciona normalmente, e o painel de legendas explica por que a busca não está disponível.

1. Crie uma conta em [opensubtitles.com](https://www.opensubtitles.com) e, no perfil, abra **API consumers** e crie um consumidor.
2. Copie o modelo e cole a chave no arquivo novo, depois do `=`. O git o ignora.

```bash
cp app/.env.example app/.env.local
```

3. Gere o pacote de novo. Quem tem o `.ipk` consegue extrair a chave, então use uma só para isto.

Quem usa o app não digita chave nenhuma. Entrar com a própria conta, em **Configurações → Legendas**, é opcional e aumenta os downloads por dia.

**SubDL (opcional):** um segundo lugar para procurar. Cada pessoa usa a própria chave, gratuita, criada em [subdl.com/panel/api](https://subdl.com/panel/api) e colada em **Configurações → Legendas**, pelo celular ou na TV.

**Antes de publicar o app:** desmarque **Under dev** no consumidor do OpenSubtitles.com, se marcou para testar, e avise o suporte deles do nome do app (`Sintonia`).

**O que sai da TV:** ao abrir as legendas de um filme ou episódio, o app envia o título, o ano, o número do TMDB e, às vezes, um código do arquivo ao OpenSubtitles.com. Com uma chave salva, o SubDL recebe o título, o ano e o número do TMDB. A lista e a conta dela nunca são enviadas.

**Limitações:** legendas embutidas em MKV não aparecem, porque a TV não as entrega ao app. O app mostra o texto, mas ignora cores e posições do arquivo.

## Na TV

O passo a passo, da conta LG ao roteiro de testes, está em [docs/TV_SETUP.md](docs/TV_SETUP.md). O guia de emulador e Simulators entra na Fase 9.

## Segurança

Nunca grave no repositório credenciais, URLs reais de listas ou chaves. Chaves locais ficam em `app/.env.local` (modelo em `app/.env.example`). Quem compila o próprio pacote usa a própria chave de desenvolvedor do OpenSubtitles.

O `npm install` ativa um hook que procura credenciais antes de cada commit. Ele pega os formatos mais comuns, não todos. Ao publicar no GitHub, ative também *secret scanning* e *push protection*.

## Licença

[MIT](LICENSE). A fonte Barlow segue a licença [OFL-1.1](app/public/barlow-license.txt). Projeto independente, sem vínculo com a LG.
