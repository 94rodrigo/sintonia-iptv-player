# Sintonia

Player de IPTV para TVs LG com webOS 5.6.2 ou posterior. Reproduz listas Xtream e M3U **do próprio usuário**. Não inclui, distribui nem sugere conteúdo, listas ou provedores.

**Estado: versão 1.0.0, com as nove fases concluídas.** Falta o teste de 4 horas seguidas na TV, e parte das teclas ainda responde acima da meta: veja os [critérios de aceite](docs/POC_RESULTS.md#critérios-de-aceite-spec-seção-10). Já dá para adicionar listas Xtream e M3U pelo celular, pelo computador ou pelo controle remoto; assistir a canais, filmes e séries; continuar de onde parou, e tirar do Início o que não interessa mais; guardar favoritos e buscar na lista inteira. Em filmes e séries, dá para buscar legendas no OpenSubtitles.com, ajustar a sincronia e escolher a aparência. Veja as fases em [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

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
| Percorrer o app nos Simulators da LG, depois de [baixá-los](docs/TV_SETUP.md#simulators-e-emulador) | `npm run build && npm run simulators` |
| Repetir o uso do app e procurar vazamento de memória, no Chromium 68 | `npm run build && npm run endurance` |
| Medir o app enquanto alguém usa a TV | `npm run tv:measure` |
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

**Antes de publicar o app:** leia os termos do SubDL, desmarque **Under dev** no consumidor do OpenSubtitles.com, se marcou para testar, e avise o suporte deles do nome do app (`Sintonia`).

**O que sai da TV:** ao abrir as legendas de um filme ou episódio, o app envia o título, o ano, o número do TMDB e, às vezes, um código do arquivo ao OpenSubtitles.com. Com uma chave salva, o SubDL recebe o título, o ano e o número do TMDB. A lista e a conta dela nunca são enviadas.

**Limitações:** legendas embutidas em MKV não aparecem, porque a TV não as entrega ao app. O app mostra o texto, mas ignora cores e posições do arquivo.

## Na TV

O passo a passo, da conta LG ao roteiro de testes, está em [docs/TV_SETUP.md](docs/TV_SETUP.md). Sem TV, veja a parte de [Simulators e emulador](docs/TV_SETUP.md#simulators-e-emulador).

Com a TV já pareada, instalar é isto:

```bash
npm run package
```

```bash
npx ares-install --device tv build/com.sintonia.tv_1.0.0_all.ipk
```

A sessão do Developer Mode tem prazo. Quando acaba, a TV remove o app **com as listas e os dados**. Renove antes.

## Limitações conhecidas

- Arquivos só com áudio DTS tocam sem som ou não abrem na TV testada.
- Uma lista pode definir o próprio User-Agent, mas aí o vídeo passa pelo serviço do app na TV.
- As senhas ficam no armazenamento do app, que não é um cofre criptografado. Quem tiver acesso de desenvolvedor à TV pode lê-las.
- Em uma lista com endereço `http://`, a conta trafega sem proteção. O app avisa.
- As imagens vêm dos servidores que a lista indica, e quem os mantém vê o que foi pedido.
- O pareamento usa HTTP, com o conteúdo cifrado. Isso protege contra quem só escuta a rede, não contra quem consiga alterar a página: use só em uma rede de confiança. Celular e TV precisam estar nela.
- A TV pode encerrar o app em segundo plano. Ele reabre onde estava.

## Segurança

Nunca grave no repositório credenciais, URLs reais de listas ou chaves. Chaves locais ficam em `app/.env.local` (modelo em `app/.env.example`). Quem compila o próprio pacote usa a própria chave de desenvolvedor do OpenSubtitles.

O `npm install` ativa um hook que procura credenciais antes de cada commit. Ele pega os formatos mais comuns, não todos. Ao publicar no GitHub, ative também *secret scanning*, *push protection* e *private vulnerability reporting*.

Os riscos conhecidos estão em [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#segurança). Achou uma falha? Relate em particular, pela aba **Security** do repositório, e não em uma issue pública.

## Licença

[MIT](LICENSE). A fonte Barlow segue a licença [OFL-1.1](app/public/barlow-license.txt). Projeto independente, sem vínculo com a LG.
