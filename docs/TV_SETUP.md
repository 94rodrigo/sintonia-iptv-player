# Instalar na TV

Baseado no [guia da LG](https://webostv.developer.lge.com/develop/getting-started/developer-mode-app). TV, computador e celular precisam estar na mesma rede.

**Rode todos os comandos dentro da pasta do projeto**, em cada terminal que abrir. As ferramentas da LG estão instaladas só nela. Fora dela, aparece `404 Not Found ... ares-setup-device`.

Os passos 1 e 2 valem para todas as fases. Depois deles, vá ao [roteiro de fechamento (Fase 9)](#fechamento-fase-9). Os das fases anteriores ficam como registro. Sem TV, veja [Simulators](#simulators-e-emulador).

## 1. Preparar a TV (uma vez)

1. Crie uma conta em [webostv.developer.lge.com](https://webostv.developer.lge.com) (**SIGN IN**).
2. Na TV, abra a loja **LG Apps**, procure **Developer Mode** e instale.
3. Abra o app e entre com essa conta.
4. Ligue **Dev Mode Status**. A TV reinicia.
5. Abra o app de novo e ligue **Key Server**. Deixe essa tela aberta: ela mostra o IP e a **Passphrase**.

## 2. Parear o computador (uma vez)

Troque `IP_DA_TV` pelo IP mostrado na TV:

```bash
npx ares-setup-device -a tv -i "username=prisoner" -i "host=IP_DA_TV" -i "port=9922"
```

```bash
npx ares-novacom --device tv --getkey
```

Digite a Passphrase, respeitando maiúsculas e minúsculas. A chave fica em `~/.ssh`, fora do projeto. **Desligue o Key Server** na TV: enquanto ligado, qualquer aparelho da rede pode baixar essa chave. Depois confira a conexão:

```bash
npx ares-device --system-info --device tv
```

Se o IP da TV mudar, corrija com `npx ares-setup-device -m tv -i "host=NOVO_IP"`.

## Fechamento (Fase 9)

Roteiro único: mede as metas e cobre o que ficou pendente das fases anteriores. Pare quando quiser e continue depois. Só as partes 1 a 3 são necessárias para fechar.

```bash
npm run package
```

```bash
npx ares-install --device tv build/com.sintonia.tv_1.0.0_all.ipk
```

**Parte 1: medidas (cerca de 20 minutos).** Antes, em **Configurações**, edite a sua lista: anote o **Formato da TV ao vivo**, mude a **Atualização da lista** para **Sempre que o app abrir** e salve. Sem isso, a lista só se atualiza uma vez por dia, e a medição não veria a atualização. Depois feche o app na TV.

Com o app fechado na TV, rode o comando abaixo e deixe o terminal aberto. Ele abre o app e só observa: não aperta teclas nem altera nada, e registra apenas números, sem endereços nem nomes.

```bash
npm run tv:measure
```

Quando aparecer "Medindo", use a TV:

1. Troque de canal umas 15 vezes **em tela cheia**, esperando a imagem a cada vez.
2. Volte e vá direto para **Filmes**. Desça pela grade por uns 3 minutos, sem parar por mais de 20 segundos. O terminal **não** deve dizer "atualizando a lista".
3. Abra um canal em tela cheia e deixe tocar por 3 minutos, sem mexer no controle. Agora o terminal deve dizer "atualizando a lista". A imagem travou ou engasgou?

Espere a próxima linha aparecer (uma por minuto), aperte **Ctrl+C** no terminal e guarde o resumo.

**Comparar os formatos (5 minutos).** Edite a lista de novo e escolha o outro **Formato da TV ao vivo**. Rode `npm run tv:measure` outra vez, faça só as 15 trocas, nos mesmos canais, e aperte **Ctrl+C**. No fim, volte a lista ao formato que preferir e a atualização para **Uma vez por dia**.

Mande os dois resumos, dizendo qual é de cada formato. Se der erro, mande a mensagem.

**Parte 2: 4 horas de uso.** Rode `npm run tv:measure` de novo, deixe um canal em tela cheia e o computador ligado, sem suspender. Antes, veja nas configurações da TV se há desligamento automático por tempo, comum em 4 horas sem uso, e desative durante o teste. Se puder, troque de canal de vez em quando. No fim, aperte **Ctrl+C** e mande o resumo. Travou, fechou ou perdeu o som?

**Parte 3: conferência rápida, com a sua lista**

| O que fazer | O que observar |
|---|---|
| Compare o relógio do app com o da TV ou do celular | A hora é a mesma? E a programação dos canais? |
| Troque o idioma para inglês, percorra as telas e volte | Algum texto cortado ou na língua errada? |
| Feche o app com um filme no meio, segurando **Voltar**, e abra de novo | Dá para retomar do ponto certo? |
| Pause um filme por 10 minutos e continue | Volta do mesmo ponto? |
| No Início, abra **Tirar títulos**, no fim de "Continuar assistindo", e tire um filme ou série | Ele sai da fileira? Continua fora depois de fechar e abrir o app? |

**Parte 4: pendências, se houver como testar**

| O que fazer | O que observar |
|---|---|
| Envie um arquivo M3U pela página do celular ou do computador | Entra? Quanto demora? |
| Deixe a prévia de um canal tocando por 15 minutos, sem tocar no controle | Aparece a proteção de tela? |
| Se o controle tiver a tecla de **pausa**, aperte em um canal e em um filme | Faz alguma coisa? |
| Com o Magic Remote, use o menu, a lista de canais, as setas das fileiras e a barra do filme | Algo não responde ou some na hora errada? |
| Abra um filme e troque de título várias vezes, em uma conta de **uma só conexão** | O provedor recusa algum? |

**Parte 5: servidor de testes (cerca de 10 minutos).** Se o `ufw` estiver ativo, [libere a porta](#1-liberar-o-servidor-de-testes-no-firewall) antes.

```bash
npm run provider
```

| O que fazer com a lista de testes | O que esperar |
|---|---|
| Canal **Dois áudios**, botão **Áudio** | Português tem bipes, e inglês, som contínuo |
| Canais **Fora do ar**, **Sem resposta** e **Formato inválido** | Uma mensagem que explica e oferece um caminho |
| No meio de um filme, **Enter no terminal**, espere 10 segundos e aperte de novo | O filme volta sozinho, perto de onde estava |

No fim, se tiver liberado a porta no `ufw`, [remova a regra](#1-liberar-o-servidor-de-testes-no-firewall).

## Legendas (Fase 8)

Usa a sua lista e a cota real do OpenSubtitles.com: **5 downloads por dia sem conta**. O roteiro gasta 3. Leva cerca de 15 minutos. Antes, guarde a chave do app como explica o [README](../README.md#subtitles).

```bash
npm run package
```

```bash
npx ares-install --device tv build/com.sintonia.tv_1.0.0_all.ipk
```

```bash
npx ares-launch --device tv com.sintonia.tv
```

| Parte | O que fazer | O que observar |
|---|---|---|
| **1. Busca** | Abra um filme conhecido e, com ele tocando, abra **Legendas** | A lista aparece? Em quantos segundos? As legendas são desse filme? **O filme continua tocando?** |
| **2. Acentos** | Escolha uma em português | Aparece sobre a imagem? "ã", "ç" e "é" estão certos? O painel diz quantos downloads restam? |
| **3. Sincronia** | Compare com a fala e use **Adiantar 0,5 s** e **Atrasar 0,5 s** | O texto muda na hora? Dá para acertar? |
| | Avance e volte no filme, e pause | O texto acompanha? |
| **4. Aparência** | Mude tamanho, cor e fundo, e feche o painel | Dá para ler do sofá, em cena clara e escura? |
| **5. Retomada** | Saia do filme, abra outra coisa e continue o filme | A legenda e o ajuste voltam sozinhos? |
| | Escolha **Sem legenda** e depois a mesma legenda de novo | Some e volta? O número de downloads fica igual? |
| | Pause, aperte Home, espere um pouco e volte | A mesma fala continua na tela? |
| **6. Série** | Abra um episódio e busque a legenda | É do episódio certo? |
| **7. Conta** (opcional) | Em **Configurações → Legendas**, entre com uma conta sua do OpenSubtitles.com | Entra? O limite aumenta? Digitar com o controle é aceitável? |

**Comece pela parte 1:** só a TV mostra se o OpenSubtitles.com aceita o app. Se a lista não aparecer, copie a mensagem e pare ali. Me diga o que não funcionou e o tempo da parte 1.

**Resultado em 30/12/2026:** tudo certo na TV.

### SubDL

Leva cerca de 5 minutos. Antes, crie uma chave gratuita em [subdl.com/panel/api](https://subdl.com/panel/api). Não a cole nesta conversa.

| Parte | O que fazer | O que observar |
|---|---|---|
| **1. Chave** | Em **Configurações → Legendas**, escolha **Enviar a chave pelo celular ou computador** e envie a chave | A TV mostra só o final dela? Depois de **Salvar**, aparece "Chave salva"? |
| **2. Filme** | Abra um filme conhecido e **Legendas**. Escolha uma linha marcada "SubDL" | **Ela baixa e aparece na tela?** Se não, copie a mensagem |
| **3. Série** | Faça o mesmo em um episódio | É do episódio certo? |
| **4. Remover** (opcional) | **Remover a chave** e volte ao filme da parte 2 | A legenda já baixada continua funcionando? |

**Resultado em 30/12/2026:** tudo certo na TV.

## Filmes, séries, Início e busca (Fase 7)

O app agora reproduz filmes e séries, lembra onde você parou, guarda favoritos e busca na lista inteira. As partes 1 a 5 usam a sua lista e levam cerca de 20 minutos. A 6 usa o servidor de testes e leva mais 5.

```bash
npm run package
```

```bash
npx ares-install --device tv build/com.sintonia.tv_1.0.0_all.ipk
```

```bash
npx ares-launch --device tv com.sintonia.tv
```

| Parte | O que fazer | O que observar |
|---|---|---|
| **1. Atualização** | Se já havia uma versão instalada com a sua lista, abra o app depois de instalar | Sua lista e seus dados continuam lá, sem importar de novo? |
| **2. Filmes** | Em **Filmes**, abra um título e aperte **Assistir** | Imagem e som aparecem? Em quantos segundos? |
| | Aperte → algumas vezes, e depois segure | O tempo na linha muda na hora? Quantos segundos até a imagem do novo ponto? É o ponto certo? |
| | Aperte OK para pausar, espere um minuto e aperte OK | Continua do mesmo ponto? |
| | Com a barra na tela, aperte **Voltar** uma vez, também em pausa e com o Magic Remote na mão | Só a barra some? O segundo Voltar sai? |
| | Pare o filme com **Voltar** depois do minuto 5 e escolha **Continuar** | Volta ao mesmo ponto? |
| | Repita com alguns filmes diferentes | Algum abre sem som, não abre ou recomeça do início? Se souber, diga se é MP4 ou MKV |
| | Se houver o botão **Áudio**, troque | O som muda? |
| | Avance até perto do fim e deixe acabar | Volta à página do filme sozinho? |
| **3. Séries** | Abra uma série, escolha outra temporada e um episódio | Os episódios aparecem? Em quanto tempo? |
| | Se a sinopse estiver cortada, abra **Sobre a série** | O texto inteiro aparece? |
| | Volte no meio do episódio | O episódio mostra o quanto foi visto, e o destaque continua nele? |
| **4. Início e favoritos** | Favorite um canal (em **TV ao vivo**, à direita do canal), um filme e uma série | Aparecem no **Início** e na categoria **Favoritos**? |
| | Assista a um pouco de um filme, segure **Voltar** até fechar e abra o app de novo | Do Início, dá para retomar em até 2 cliques, do ponto certo? |
| **5. Busca** | Abra **Busca** e digite o nome de um canal, de um filme e de uma série | Quantos segundos até o primeiro resultado? E nas letras seguintes? O teclado da TV cobre os resultados? |
| | Abra um resultado e volte | A busca continua como estava? |
| | Se usar o Magic Remote, clique no › ao fim de uma fileira | Os outros cartões aparecem? |

**Parte 6: servidor de testes.** Funciona como na [Fase 6](#tv-ao-vivo-fase-6): se o `ufw` estiver ativo, [libere a porta](#1-liberar-o-servidor-de-testes-no-firewall). Na primeira vez, gerar os vídeos leva cerca de 1 minuto.

```bash
npm run provider
```

Adicione a lista que ele mostra. Os primeiros filmes têm 10 minutos, com o tempo escrito na imagem, no canto de cima:

| Filme | O que fazer e esperar |
|---|---|
| **Filme em MKV, com dois áudios** | Avance até uns 5 minutos. O tempo da imagem bate com o da linha? Troque o áudio: bipes ou som contínuo. Volte e continue: retoma no mesmo ponto? |
| **Filme em MP4** | O mesmo, sem o segundo áudio |
| **Filme fora do ar** | Mensagem em poucos segundos, com **Tentar de novo** |
| **Filme em formato inválido** | Avisa que a TV não reproduz |

No meio de um filme, aperte **Enter no terminal** para derrubar o servidor, espere 10 segundos e aperte de novo. O filme deve voltar sozinho, perto de onde estava.

O MKV importa mais: no diagnóstico da Fase 1, o teste de salto falhou nesse formato, talvez só por demora. Se a TV não chegar ao ponto, o app tenta de novo e, se não der, começa do início com um aviso. Nesse caso, o ponto onde você estava continua salvo.

Me diga o que não funcionou, os tempos das partes 2 e 5, e o que aconteceu com o MKV.

## TV ao vivo (Fase 6)

O app agora reproduz canais. As partes 1 a 5 usam a sua lista e levam cerca de 15 minutos. A parte 6 usa um servidor de testes no computador e leva mais 10. A 7 é só deixar ligado.

Se puder, ligue a TV ao roteador **por cabo**: na Fase 5, o Wi-Fi teve pausas de mais de 1 segundo, que apareceriam aqui como travamento.

```bash
npm run package
```

```bash
npx ares-install --device tv build/com.sintonia.tv_1.0.0_all.ipk
```

```bash
npx ares-launch --device tv com.sintonia.tv
```

Se for mandar fotos, evite as telas de lista e de formulário com dados da sua conta.

| Parte | O que fazer | O que observar |
|---|---|---|
| **1. Canais** | Em **TV ao vivo**, pare em um canal por uns segundos | A imagem aparece no quadro ao lado, com som, no lugar certo? |
| | Aperte OK e depois Voltar (dois toques, se a barra estiver na tela), umas 5 vezes | A imagem passa para a tela cheia e volta **sem recomeçar**, no lugar certo e sem piscar? |
| | Em tela cheia, troque de canal com ↑ e ↓ e com Canal + e − | Quantos segundos até a imagem? A meta é até 5 em metade das trocas |
| | Troque uns 10 canais bem rápido e pare | Abre só o último? A TV trava ou fecha o app? |
| | Espere os controles sumirem e aperte **OK**. Se o controle tiver **pausa**, aperte também | Os controles voltam? A pausa faz alguma coisa? |
| | Se algum canal tiver mais de um áudio, use **Áudio** | O som muda? |
| **2. Guia** | Deixe o app aberto alguns minutos em **TV ao vivo** e navegue | Aparece a programação? Em algum momento a lista ou o vídeo engasga? |
| | Deixe a prévia tocando por 15 minutos, sem tocar no controle | Aparece a proteção de tela? |
| **3. Queda de rede** | Com um canal em tela cheia, desligue o Wi-Fi do roteador ou tire o cabo da TV. Espere uns 30 segundos e religue | Aparece **Reconectando**? Depois a imagem volta sozinha? Quanto demorou? |
| | Repita, mas deixe desligado por uns 3 minutos | Aparece uma mensagem que explica o problema? Ao religar, volta sozinha? |
| **4. Sair e voltar** | Com um canal em tela cheia, aperte **Home**, abra outro app, espere 15 segundos e volte | O som para ao sair? Na volta, abre no mesmo canal, ao vivo? |
| | Desligue a TV com um canal tocando e ligue de novo | O que aparece ao abrir o app? |
| | Troque de canal, segure **Voltar** enquanto ele abre e abra o app de novo | Volta ao mesmo canal? |
| **5. Magic Remote**, se tiver | Em tela cheia, mova o ponteiro, clique em **Lista de canais** e escolha outro | Os controles aparecem e somem na hora certa? |
| | Clique em um canal vizinho no dial e gire a roda sobre ele | O canal muda? |
| | Pare de mover até o cursor sumir | Os controles reaparecem sozinhos? |

**Parte 6: servidor de testes.** Só você e a TV usam, com imagens geradas no computador. Se o `ufw` estiver ativo, [libere a porta para a TV](#1-liberar-o-servidor-de-testes-no-firewall). Depois rode, e deixe aberto:

```bash
npm run provider
```

Ele mostra o servidor, o usuário e a senha de uma lista inventada. Adicione-a no app, pelo celular ou pelo controle.

| Canal | O que esperar |
|---|---|
| Qualquer um sem nome especial | Faixas coloridas e bipes |
| **Dois áudios** | O botão **Áudio** oferece português (bipes) e inglês (som contínuo) |
| **Fora do ar** | Mensagem em poucos segundos, com um caminho para outro canal |
| **Sem resposta** | "Sintonizando" por 20 a 30 segundos e depois a mensagem |
| **Formato inválido** | Avisa que a TV não reproduz e oferece mudar o formato |

Repita em **Suas listas → a lista → Editar lista**, com o formato **MPEG-TS**. Nele, o canal **Cai a cada 20 s** deve voltar sozinho.

Com um canal tocando, aperte **Enter no terminal** para derrubar o servidor, espere 10 segundos e aperte de novo. A imagem deve voltar sozinha.

O terminal também mostra a mesma lista em um servidor que exige User-Agent. Se tiver tempo, adicione-a: ela prova o caminho pelo serviço da TV.

**Parte 7: uso longo.** Deixe um canal ligado por algumas horas, de preferência 4. Travou, fechou ou perdeu o som?

Me diga o que não funcionou, os tempos das partes 1 e 3 e o que aconteceu na 4.

## Configuração pelo celular ou computador (Fase 5)

O celular precisa estar no **mesmo Wi-Fi** da TV, sem dados móveis nem VPN. Não usa o servidor de testes nem o firewall do computador. Leva cerca de 15 minutos.

```bash
npm run package
```

```bash
npx ares-install --device tv build/com.sintonia.tv_1.0.0_all.ipk
```

```bash
npx ares-launch --device tv com.sintonia.tv
```

Digite os dados do seu provedor **só no celular ou na TV**. Se for mandar fotos, evite a tela "Está tudo certo?": ela mostra o servidor e o usuário.

| Parte | O que fazer | O que observar |
|---|---|---|
| **1. Primeira lista em 2 minutos** | Marque o tempo. Em **Suas listas**, **Adicionar uma lista**, escolha **Usar o celular ou computador**. Aponte a câmera para o código, preencha e envie | Do começo até **Salvar e importar**, passou de 2 minutos? A página abriu direto no formulário, sem pedir o PIN? |
| | Confira o que aparece na TV e salve | A senha está oculta? A importação começou? A página disse que a TV recebeu? |
| **2. Pelo computador** | Adicione outra lista, abrindo no navegador o endereço que a TV mostra | O PIN é pedido e funciona? |
| | Antes do PIN certo, digite um errado | A página avisa e deixa tentar de novo? |
| | Na TV, escolha **Descartar**. Corrija na página e envie de novo | O que você digitou continua na página? |
| **3. Arquivo M3U** | Escolha **Arquivo M3U** e envie um arquivo do aparelho. De preferência, um grande | Os totais fazem sentido? Quanto demorou, e de que tamanho era o arquivo? |
| | Em **Suas listas**, abra essa lista e escolha **Enviar o arquivo de novo** | A lista é atualizada, sem criar outra? |
| | Envie o arquivo mais uma vez, mas **apague a tela do celular antes de confirmar na TV**. Confirme, espere uns 40 segundos e acenda | A TV avisa que nada chegou? Ao acender, o envio continua sozinho? |
| | Se você usa uma lista com User-Agent, abra-a em **Suas listas** e escolha **Atualizar agora** | Ela ainda é atualizada? |
| **4. Espera longa** | Conecte o celular e fique uns 5 minutos sem enviar nada nem tocar no controle | A TV mostrou a proteção de tela? Depois dela, o envio ainda funciona? |
| | Com o celular conectado, aperte **OK** na TV | Ela pergunta antes de desconectar? |
| **5. Sair da tela** | Com o código na tela, aperte **Voltar** e recarregue a página no celular | A página não abre mais, ou diz que a TV não responde |
| | Abra o código de novo, aperte **Home**, abra outro app e volte ao Sintonia | Aparece um PIN novo? |

Me diga o que não funcionou, o tempo da parte 1 e o que aconteceu na parte 4. Se a página não abrir no celular, diga também se o Wi-Fi dele é o de visitantes: alguns roteadores isolam essa rede.

## Base do app (Fase 4)

O app usa a **sua** lista. Não usa o servidor de testes nem o firewall. Leva cerca de 15 minutos.

```bash
npm run package
```

```bash
npx ares-install --device tv build/com.sintonia.tv_1.0.0_all.ipk
```

```bash
npx ares-launch --device tv com.sintonia.tv
```

Digite os dados do seu provedor **só na TV**. Se for mandar fotos, evite a tela do formulário: ela mostra o endereço e o usuário.

| Parte | O que fazer | O que observar |
|---|---|---|
| **1. Primeira lista** | Escolha o idioma, **Usar o controle remoto** e preencha os campos | O teclado cobre o campo? Enter e Voltar só fecham o teclado? |
| | Antes de salvar, use **Testar conexão** | O resultado é claro? Mostra a validade da conta, se o provedor informar? |
| | Salve e espere a importação | Quanto demorou? Os totais fazem sentido? |
| | Em **Atualizar agora**, aperte Voltar e siga navegando | A atualização continua, com um aviso no topo? Só **Cancelar** deve interromper |
| **2. Navegação** | Em **TV ao vivo**, troque de categoria e segure ↓ na lista | A lista acompanha? Os logos aparecem? Algum engasgo? |
| | Aperte **Canal +** e **Canal −** na lista de canais | Pula uma página? |
| | Abra **Filmes** e role por uns 5 minutos, depois **Séries** | As capas aparecem? A TV fica lenta ou fecha o app? |
| **3. Sair e voltar** | Em **Filmes**, com um item no meio da lista, aperte **Home**, abra outro app, espere 15 s e volte | Volta ao mesmo item, mesmo se o app reabrir do início? |
| | Comece a adicionar outra lista, digite nome e senha, saia e volte do mesmo jeito | O nome continua? Se o app reabriu do início, a senha deve estar vazia, com um aviso |
| | Em **Suas listas → sua lista → Atualizar agora**, saia no meio e volte | A lista anterior continua inteira? |
| **4. Voltar** | Volte de cada tela, com um toque | Cai onde você espera? No Início, a TV abre a Home? |
| **5. Listas** | Edite o nome, adicione uma segunda lista, troque a que está em uso e exclua uma | Tudo muda na hora? Quantos segundos levou para excluir? |
| | Se tiver uma lista M3U, edite e abra o campo do endereço, que começa oculto | O teclado da TV funciona nele? **Mostrar endereço** revela só o endereço? |
| | Desligue o Wi-Fi da TV e use **Atualizar agora** | A mensagem explica o problema? A lista continua disponível? Ao religar, ela se atualiza sozinha em cerca de 1 minuto? |
| **6. Magic Remote**, se tiver | Aponte, clique e role | O destaque segue o ponteiro, sem dois itens acesos? |
| | Abra o menu com o ponteiro, solte o controle até o cursor sumir e aperte ↓ | O menu continua aberto? |
| **7. Idioma** | Troque em **Configurações → Idioma** | Algum texto cortado ou estranho? |

Anote o que incomodar, com o nome da tela. Se algo falhar, diga a mensagem exata.

## Importação grande (Fase 3)

Concluída em 27/12/2026. Resultados em [POC_RESULTS.md](POC_RESULTS.md#importação-na-tv-fase-3).

Usa o app **Sintonia Diagnóstico** e listas geradas no seu computador. Nada do seu provedor é usado. Leva cerca de 10 minutos, quase todos de espera.

**1. Ligue o servidor de testes.** Se `npm run poc` estiver aberto em algum terminal, encerre com Ctrl+C: ele ainda é o da Fase 1. Depois rode, e deixe aberto:

```bash
npm run poc
```

**2. Instale e abra**, em outro terminal:

```bash
npx ares-install --device tv build/com.sintonia.poc_0.0.1_all.ipk
```

```bash
npx ares-launch --device tv com.sintonia.poc
```

Se a TV disser que não alcança o computador, confira a [regra do firewall](#1-liberar-o-servidor-de-testes-no-firewall).

**3. Faça os dois testes.** O foco já começa no primeiro.

| Teste | O que fazer | O que observar |
|---|---|---|
| **7. Importação grande** | Aperte OK e espere. São 11 passos, com progresso na tela | O contador anda? A TV fica lenta ou trava? |
| **8. Fechar no meio da importação** | Quando aparecer "AGORA aperte Home", aperte **Home**, abra outro app, espere 15 segundos, aperte **Home** e volte para Sintonia Diagnóstico | Se o app reabrir do início, a TV o encerrou. Em poucos segundos, a lista de resultados deve dizer que a lista anterior está **inteira** |

O tempo total depende do Wi-Fi: a lista de 50 mil itens tem 11,4 MB, e a rede da TV, na Fase 1, levaria uns 30 segundos só para baixá-la. Por isso o resultado separa a espera pela rede, a leitura e a gravação. A meta de 30 segundos vale para as duas últimas.

Os resultados chegam sozinhos ao computador, em `build/poc/report.json`. Ao terminar, o servidor pode ser encerrado com Ctrl+C.

## Avaliar o mockup (Fase 2)

Concluída em 27/12/2026. O mockup agora abre em **Configurações → Ver o que vem por aí**.

Não usa o servidor de testes nem o firewall.

```bash
npm run package
```

```bash
npx ares-install --device tv build/com.sintonia.tv_1.0.0_all.ipk
```

```bash
npx ares-launch --device tv com.sintonia.tv
```

O app abre como na primeira vez. Para ver o Início já preenchido, ligue **Configurações → Mostrar como se já estivesse em uso**.

O conteúdo é fictício, e fechar o app apaga o que você mudou. Sente onde costuma ver TV e use só o controle.

| Parte | O que fazer | O que observar |
|---|---|---|
| **1. Leitura** | Passe pela configuração inicial, Início e TV ao vivo | Consegue ler tudo do sofá, até o texto pequeno? Algo cansa a vista? |
| **2. Foco** | Navegue rápido, segurando as setas em TV ao vivo → Todos | Sempre sabe onde está? A lista acompanha sem engasgar? |
| **4. Filme e legendas** | Abra um filme, avance com os lados e abra **Legendas** | Tamanho, cor e fundo que você prefere |
| **5. Teclado** | Em **Busca**, passe pelo campo só com as setas. Depois aperte OK, digite "farol" e aperte Voltar | O teclado só abre com OK? O primeiro Voltar só fecha o teclado? |
| | Conte quantos toques em Voltar levam do teclado aberto até sair da Busca | O esperado são dois: um fecha o teclado, outro sai |
| | Digite e termine com o Enter do teclado. Depois aperte OK | O teclado fecha e continua fechado? Abre de novo na primeira vez? |
| | Se o controle tiver microfone, dite uma palavra | O texto entra no campo? |
| | Repita segurando OK por 2 segundos | O teclado abre e continua aberto? |
| | Em **Configurações → Suas listas → Sala → Editar lista**, digite no último campo | O teclado cobre o campo? |
| **6. Voltar** | Volte de cada tela, sem segurar | Cai onde você espera, no mesmo item? No Início, a TV abre a Home? |
| **7. Magic Remote**, se tiver | Aponte, clique e role | O destaque segue o ponteiro, sem dois itens acesos? |
| | Deixe o ponteiro parado sobre a lista de canais e use as setas | A lista anda sem o destaque voltar para o ponteiro? |
| | Abra o menu com o ponteiro, solte o controle até o cursor sumir e aperte ↓ | O menu continua aberto? |
| | Pause um filme e clique na imagem | As setas continuam funcionando? |
| **8. Português e inglês** | Troque em **Configurações → Idioma** | Algum texto cortado ou estranho? |

Anote só o que incomodar, com o nome da tela. Uma foto ajuda.

## Diagnóstico da Fase 1 (concluída)

Guardado para repetir os testes, se for preciso.

### 1. Liberar o servidor de testes no firewall

A TV busca os vídeos no computador, pela porta 8090. Se o `ufw` estiver ativo, ele a bloqueia, e o app diz "O servidor não enviou a lista". Libere só a TV:

```bash
sudo ufw allow from IP_DA_TV to any port 8090 proto tcp
```

Quando terminar os testes, remova a regra:

```bash
sudo ufw delete allow from IP_DA_TV to any port 8090 proto tcp
```

### 2. Gerar, instalar e abrir

Gera o pacote e liga o servidor. **Deixe este terminal aberto:**

```bash
npm run poc
```

Em outro terminal:

```bash
npx ares-install --device tv build/com.sintonia.poc_0.0.1_all.ipk
```

```bash
npx ares-launch --device tv com.sintonia.poc
```

O pacote guarda o IP do computador. Se ele mudar, repita este passo. Se houver mais de uma rede, o comando avisa e pede que você escolha com `HOST=`.

**Não publique este pacote:** ele contém o endereço do seu computador.

### 3. Roteiro de testes

Aumente o volume e faça na ordem. "FALHOU" não é erro seu: descobrir o que falha é o objetivo.

| Teste | O que fazer | O que observar |
|---|---|---|
| **1. Testes automáticos** | Aperte OK e espere. Alguns itens podem levar 3 minutos | O topo deve dizer "Resultados salvos no computador" |
| **2. Vídeos** | São 15 vídeos com faixas coloridas e bipes. Escolha a resposta com as setas, **com o vídeo tocando** | Imagem, som e legendas. Os que não tocam passam sozinhos |
| **3. Conexão pelo celular** | Com o celular no mesmo Wi-Fi e sem dados móveis, abra o endereço mostrado, digite o código e envie uma lista inventada | A TV mostra o nome da lista enviada, com acentos. Se não der, após 45 s aparecem as opções de motivo |
| **4. Sair e voltar** | Com o vídeo tocando, aperte **Home** e abra outro app, como a TV ao vivo. Espere 10 s, aperte **Home** e escolha **Sintonia Diagnóstico** | Se o vídeo volta. Se o app reabrir do início, a TV o encerrou: isso também fica registrado |
| **5. Teclas do controle** | Dê um toque em **Voltar**, sem segurar: segurar fecha o app. Depois aperte setas, números, canal, cores e play. Pule as que não existirem | Os códigos aparecem na tela |

Por fim, com o menu aberto, aperte **Voltar** e anote o que acontece. O esperado é ir para a Home.

- **Repetir ou retomar:** dá para refazer qualquer teste. O resultado novo substitui o antigo, e reabrir o app não perde nada.
- **Cancelar:** aperte **Voltar** duas vezes.
- **Sem acesso ao computador:** confira a regra do firewall e se `npm run poc` continua aberto. Se nada resolver, use **6. Rever resultados** e fotografe cada página.

Os resultados ficam em `build/poc/report.json`, e os pedidos que a TV fez, em `build/poc/requests.log`. Os dois ficam fora do git.

## Simulators e emulador

O Simulator da LG roda o app no computador, com um controle na tela. Serve para conferir telas e foco nas versões mais novas do webOS. **Não substitui a TV:** vídeo e áudio são diferentes, e parte da Luna API não existe.

| Simulator | Ubuntu, segundo a LG |
|---|---|
| webOS TV 26 | 16.04 ou posterior, incluindo 24 |
| webOS TV 25, 24 e 23 | 16.04 a 22.04 |
| webOS TV 22 e 6.0 | 16.04 a 20.04 |

1. Baixe os arquivos do Linux na [página da LG](https://webostv.developer.lge.com/develop/tools/simulator-installation). É preciso aceitar a licença do SDK.
2. Descompacte cada um na pasta da sua versão, como `.cache/simulators/26` ou `.cache/simulators/6.0`. O git ignora essa pasta.
3. Rode o percurso automático em todos, ou só em um e em uma parte (`npm run simulators -- 26 films`):

```bash
npm run build && npm run simulators
```

Uma janela por vez abre na tela. Ela ignora o mouse e o teclado do computador, mas não a feche. Cada versão leva cerca de 2 minutos. As imagens ficam em `build/simulators/`.

O comando extrai o Simulator em vez de abrir o `.AppImage`, que no Ubuntu 24 pede uma biblioteca antiga (FUSE 2). Ele usa `--no-sandbox`, como a LG orienta no Ubuntu 24. Isso desliga uma proteção do navegador, e por isso o comando só abre este app, sem acesso à internet.

**O webOS 5 não tem Simulator, só o emulador**, que a LG marcou como obsoleto e que pede VirtualBox. Ele não foi usado neste projeto: o Chromium 68 do `npm run smoke` faz esse papel, com o motor da mesma versão.

## Investigar um problema

```bash
npm run tv:inspect
```

Abre o Web Inspector do app da TV. Como o motor é de 2018, ele pode não funcionar bem em um Chrome atual. Nesse caso, abra o endereço que o comando mostra no Chromium 68 de `.cache/chromium68/`.

**O inspetor mostra senhas e endereços completos.** Não envie fotos nem arquivos dele, e feche com Ctrl+C ao terminar. Use este comando, e não o `ares-inspect` direto: a ferramenta da LG deixa o acesso à TV aberto, sem senha, para qualquer aparelho da rede, e o nosso comando o limita a este computador.

## Depois

- **Sessão do Developer Mode:** tem prazo, mostrado em **Remain Session**. Renove com **EXTEND** antes de acabar. Quando acaba, os apps instalados por ele são removidos, com os dados. O mesmo ocorre se o app sair da conta LG, o que já aconteceu sozinho na TV do usuário.
- **`ECONNREFUSED` na porta 9922:** o Developer Mode está desligado ou saiu da conta. Entre de novo, ligue **Dev Mode Status**, espere a TV reiniciar e, se o erro passar a ser de chave, repita o `--getkey` do passo 2.
- **Remover o diagnóstico:** `npx ares-install --device tv --remove com.sintonia.poc`
- **Desfazer o pareamento**, quando não for mais usar: `npx ares-setup-device -r tv`, e apague a chave da TV em `~/.ssh`.
