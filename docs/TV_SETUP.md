# Instalar na TV

Baseado no [guia da LG](https://webostv.developer.lge.com/develop/getting-started/developer-mode-app). TV, computador e celular precisam estar na mesma rede.

**Rode todos os comandos dentro da pasta do projeto**, em cada terminal que abrir. As ferramentas da LG estão instaladas só nela. Fora dela, aparece `404 Not Found ... ares-setup-device`.

Os passos 1 e 2 valem para todas as fases. Depois deles, vá ao roteiro da fase. O mais recente é o da [configuração pelo celular ou computador (Fase 5)](#configuração-pelo-celular-ou-computador-fase-5).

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

## Configuração pelo celular ou computador (Fase 5)

O celular precisa estar no **mesmo Wi-Fi** da TV, sem dados móveis nem VPN. Não usa o servidor de testes nem o firewall do computador. Leva cerca de 15 minutos.

```bash
npm run package
```

```bash
npx ares-install --device tv build/com.sintonia.tv_0.0.1_all.ipk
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

O app agora usa a **sua** lista, mas ainda não reproduz. Não usa o servidor de testes nem o firewall. Leva cerca de 15 minutos.

```bash
npm run package
```

```bash
npx ares-install --device tv build/com.sintonia.tv_0.0.1_all.ipk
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
| | Aperte OK em um canal e depois Voltar | Avisa que ainda não reproduz e volta ao mesmo canal? |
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
npx ares-install --device tv build/com.sintonia.tv_0.0.1_all.ipk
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
| **3. Player ao vivo** | Abra um canal, troque com ↑ e ↓, espere os controles sumirem e aperte OK | O dial ajuda? O canal 5 falha de propósito |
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

A TV busca os vídeos no computador, pela porta 8090. Se o `ufw` estiver ativo, libere só a TV:

```bash
sudo ufw allow from IP_DA_TV to any port 8090 proto tcp
```

Ao terminar a Fase 1, remova a regra:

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

## Investigar um problema

```bash
npx ares-inspect --device tv --app com.sintonia.poc --open
```

Abre o Web Inspector do app da TV. Como o motor é de 2018, ele pode não funcionar bem em um Chrome atual. Nesse caso, abra o endereço que o comando mostra no Chromium 68 de `.cache/chromium68/`.

## Depois

- **Sessão do Developer Mode:** tem prazo, mostrado em **Remain Session**. Renove com **EXTEND** antes de acabar. Quando acaba, os apps instalados por ele são removidos.
- **Remover o diagnóstico:** `npx ares-install --device tv --remove com.sintonia.poc`
- **Desfazer o pareamento**, quando não for mais usar: `npx ares-setup-device -r tv`, e apague a chave da TV em `~/.ssh`.
