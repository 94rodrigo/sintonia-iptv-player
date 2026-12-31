# Especificação

Regras de negócio do Sintonia. Cada regra tem um código, para que testes e revisões possam citá-la.

## 1. Escopo

- **ESC-1** O app reproduz listas fornecidas pelo usuário, em Xtream Codes API ou M3U/M3U8.
- **ESC-2** O app não inclui, não distribui e não sugere conteúdo, listas ou provedores.
- **ESC-3** Funciona no webOS TV 5.6.2 (LG UN7310PSC) e em todas as versões posteriores. Versões anteriores estão fora do escopo.
- **ESC-4** Toda a interface é utilizável só com o controle remoto.

## 2. Perfis

- **PER-1** Vários perfis: criar, editar, testar conexão, excluir e definir o padrão.
- **PER-2** Excluir pede confirmação e apaga também credenciais, catálogo, histórico e favoritos do perfil.
- **PER-3** Campos comuns: nome (obrigatório), tipo (Xtream, M3U ou arquivo M3U), User-Agent (avançado, opcional), URL de EPG/XMLTV (opcional), intervalo de atualização.
- **PER-4** Campos Xtream: Server URL com protocolo e porta, Username, Password (mostrar/ocultar), saída ao vivo HLS ou MPEG-TS.
- **PER-5** Campos M3U: URL da lista. Um arquivo M3U também pode ser enviado pelo computador ou celular. Como não tem endereço, ele não se atualiza sozinho: é preciso enviar de novo.
- **PER-6** Validação em tempo real, com mensagem junto ao campo.
- **PER-7** URL colada é normalizada, e o usuário é avisado do que mudou.
- **PER-8** URL `get.php` é detectada, e o app oferece preencher um perfil Xtream.
- **PER-9** Senha e URL com credenciais nunca aparecem em logs ou telas. A senha só aparece no próprio campo, a pedido do usuário. Vale também para URLs de stream, que levam usuário e senha no caminho, e para mensagens de erro do player.
- **PER-11** URLs de perfis e de listas aceitam só `http` e `https`.
- **PER-12** Se o servidor usar `http`, o app avisa que a senha trafega sem proteção.
- **PER-10** Se o User-Agent não puder ser aplicado ao vídeo, a tela informa isso.

## 3. Fontes de conteúdo

- **XTR-1** Autenticação, dados da conta, categorias, Live, VOD, Séries, detalhes e EPG.
- **M3U-1** Lê `tvg-id`, `tvg-name`, `tvg-logo`, `group-title` e a URL de EPG do cabeçalho.
- **M3U-2** Entrada malformada é ignorada sem interromper a importação, e o total ignorado é informado.
- **CAT-1** Dezenas de milhares de itens sem travar: importação incremental, lista virtualizada, cache local e imagens sob demanda.
- **CAT-2** A atualização que falha mantém o último catálogo válido.
- **CAT-3** Nomes e sinopses do provedor não são traduzidos.

## 4. Reprodução

- **PLY-1** Usa o player nativo, com prioridade para HLS. Trata MPEG-TS, MP4 e MKV. O que não funciona nesta TV é documentado.
- **PLY-2** Todo erro tem mensagem clara e ação sugerida.

| Código | Situação | Ação sugerida |
|---|---|---|
| ERR-1 | Sem rede | Tentar de novo ao reconectar |
| ERR-2 | Tempo esgotado | Tentar de novo |
| ERR-3 | Stream indisponível | Tentar de novo ou trocar de canal |
| ERR-4 | Credenciais inválidas | Editar perfil |
| ERR-5 | Conta expirada | Falar com o provedor |
| ERR-6 | Limite de conexões | Fechar em outro aparelho e tentar de novo |
| ERR-7 | Formato não suportado | Trocar a saída (HLS/TS), se for ao vivo |

- **PLY-3** Reconexão automática com espera crescente e limite. Depois, mostra o erro.
- **PLY-4** Suspender libera o player. Retomar volta ao vivo ou à posição salva.
- **PLY-5** Sair do player libera o vídeo e a conexão com o provedor.
- **PLY-6** Só um elemento de mídia ativo por vez.
- **PLY-7** Velocidade diferente de 1.0 está fora do escopo: a LG não a suporta em streaming.

## 5. Legendas externas (filmes e séries)

- **LEG-1** Não se aplicam à TV ao vivo.
- **LEG-2** Interface `SubtitleProvider`: OpenSubtitles.com primeiro, SubDL como segundo.
- **LEG-3** Busca por TMDB/IMDb ID quando existir. Senão, título limpo, ano, temporada e episódio. Hash do arquivo, se o servidor aceitar requisições parciais.
- **LEG-4** Idioma preferido configurável. Padrão: pt-BR; alternativa: inglês.
- **LEG-5** No player: buscar, listar (idioma, versão, downloads), aplicar, desligar e ajustar a sincronia. Tamanho, cor e fundo configuráveis.
- **LEG-6** Lista faixas embutidas quando a TV as expuser.
- **LEG-7** Trata SRT em UTF-8 e Windows-1252, e arquivos ZIP.
- **LEG-8** Baixa só quando o usuário escolhe. O arquivo fica em cache; repetir não consome cota.
- **LEG-9** Mostra downloads restantes e horário de renovação. Trata cota esgotada.
- **LEG-10** Sem provedor configurado, o app funciona normalmente e explica como habilitar legendas.

### Regras do OpenSubtitles

Fonte: [termos para integradores](https://opensubtitles.stoplight.io/docs/opensubtitles-api/f43c0749230b3-terms-of-use-for-integrators) (13/10/2026) e [documentação](https://opensubtitles.stoplight.io/docs/opensubtitles-api/e3750fd63a100-getting-started).

- **OSB-1** Uma chave por aplicativo, embutida no build. A Release pública sai sem chave, por decisão do usuário em 31/12/2026: nela, só o SubDL busca legendas. **O usuário nunca digita essa chave:** o provedor bane apps que exigem isso. Esta regra substitui o requisito original de chave configurável.
- **OSB-2** Login opcional do usuário, com a conta dele. Nunca embutir usuário e senha do desenvolvedor.
- **OSB-3** 5 downloads por IP a cada 24 h sem login. Com login, a cota segue a conta (20 na gratuita). Renovação à meia-noite UTC. Os valores exibidos vêm da resposta da API, não do código.
- **OSB-4** Crédito visível onde se busca ou escolhe legenda: "Subtitles provided by OpenSubtitles.com", com o endereço.
- **OSB-5** Limite de 5 requisições por segundo por IP. Login: 1 por segundo; após erro 401, não repetir com as mesmas credenciais.
- **OSB-6** Identifica o app por `User-Agent` ou `X-User-Agent`, com nome e versão.
- **OSB-8** Se o provedor recusar a chave do app, o app mostra legendas como indisponíveis e não repete a chamada.
- **OSB-9** Não baixar em massa nem o que ninguém pediu, não contornar a cota e não embutir legendas. Ao publicar o app, avisar o suporte do provedor do nome usado no User-Agent.
- **OSB-7** Guardar o arquivo no aparelho é permitido; guardar o link temporário, não.

### Regras do SubDL

- **SDL-1** Chave do próprio usuário, preenchida na TV ou no computador. A TV só a salva depois de conferi-la com o SubDL, e só mostra o final dela. Exceção: inteira no campo, enquanto a pessoa digita com o controle.
- **SDL-2** Segue a [documentação oficial](https://subdl.com/api-doc), trazida pelo usuário em 30/12/2026, porque o site recusa leitura automática. **Pendente:** os termos de uso não foram lidos.
- **SDL-3** Chave gratuita: 2.000 pedidos por dia. O SubDL não informa quantos restam, só quando acabam.
- **SDL-4** Sem chave, o SubDL não é chamado. Chave recusada não é usada de novo; uma recusa por outro motivo não a descarta.
- **SDL-5** Nome do provedor visível em cada legenda do SubDL e, com uma chave salva, em todas.
- **SDL-6** Se só um provedor falha, o app mostra o que o outro trouxe e avisa. Depois do primeiro resultado, o mais lento tem 5 segundos.

## 6. Configuração pelo computador

- **PAR-1** Funciona no navegador do computador e, de preferência, do celular.
- **PAR-2** O pareamento só fica ativo com a tela aberta na TV. Sair da tela encerra o servidor.
- **PAR-3** PIN de 6 dígitos, aleatório, de uso único e válido por 5 minutos. Os erros contam **por aparelho**: a espera entre tentativas cresce, e após 5 erros aquele aparelho fica bloqueado até o pareamento ser reaberto na TV. Os outros continuam. Após 50 erros somados, o pareamento encerra. Decisão do usuário em 28/12/2026: antes, um só aparelho podia derrubar o pareamento de todos.
- **PAR-4** A TV mostra o que recebeu, com a senha oculta, e só salva após confirmação.
- **PAR-8** A página só envia. Ela nunca mostra perfis ou senhas já salvos na TV.
- **PAR-9** Uma sessão por vez. O serviço tem prazo próprio para encerrar, mesmo que o app trave.
- **PAR-10** O servidor valida `Host` e `Origin`, aceita só JSON, não habilita CORS e envia CSP. Exceção: os pedaços cifrados de um arquivo vão como `application/octet-stream`, que outro site também não consegue enviar sem CORS.
- **PAR-5** Entradas validadas e com tamanho limitado, nos dois lados.
- **PAR-6** Um leigo configura a primeira lista em menos de 2 minutos.
- **PAR-7** A página segue os idiomas do app.

## 7. Idiomas

- **IDI-1** Inglês (en-US) é o padrão e o fallback. O segundo idioma é pt-BR.
- **IDI-2** Na primeira execução, pt-BR se a TV estiver em português do Brasil; senão, inglês.
- **IDI-3** Troca nas configurações e no onboarding, sem reiniciar.
- **IDI-4** Nenhum texto visível fixo no código. Plurais, datas, horas e números seguem o idioma.
- **IDI-5** Nenhum texto cortado em nenhum dos idiomas.

## 8. Experiência

- **UX-1** Retomar o último canal ou filme em até 2 cliques na tela inicial.
- **UX-2** Voltar é previsível e restaura foco e rolagem.
- **UX-3** Resposta visual imediata a todo comando; skeleton em carregamentos.
- **UX-4** O foco nunca se perde e está sempre visível.
- **UX-5** Contraste mínimo WCAG AA. Cor nunca é o único indicador.
- **UX-6** Telas: onboarding, perfis, início, TV ao vivo, filmes, séries, busca, player e configurações.
- **UX-7** O usuário tira um filme ou série específico de "Continuar assistindo". O ponto em que parou fica guardado, e o título volta à fileira quando é assistido de novo. Pedido do usuário em 31/12/2026.

## 9. Metas de desempenho

Medidas na TV e revistas após a Fase 1. A da troca de canal era de 3 s: o usuário a mudou em 31/12/2026, porque a [medição](POC_RESULTS.md#medidas-na-tv-fase-9) mostrou que a maior parte da espera é da TV.

| Medida | Meta |
|---|---|
| Abertura até o Início utilizável, com cache | até 4 s |
| Resposta visual a uma tecla | até 100 ms |
| Troca de canal em tela cheia até a imagem andar | até 5 s em metade das trocas |
| Importar 50 mil itens, com progresso | até 30 s |
| Reprodução contínua | 4 h sem travar nem crescer a memória continuamente |

## 10. Critérios de aceite

1. Telas completas em inglês e pt-BR, sem texto fixo nem cortado.
2. `ux-reviewer` sem pendência crítica ou importante.
3. Instala e roda na UN7310PSC com 5.6.2-21, sem travamentos.
4. Testado nos Simulators disponíveis, com registro do que não pôde ser validado.
5. PAR-6 e ESC-4 cumpridos.
6. Metas de desempenho medidas na TV.
7. Todos os testes automatizados passam.
