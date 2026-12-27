# Instalar na TV

Baseado no [guia da LG](https://webostv.developer.lge.com/develop/getting-started/developer-mode-app). TV, computador e celular precisam estar na mesma rede.

**Rode todos os comandos dentro da pasta do projeto**, em cada terminal que abrir. As ferramentas da LG estão instaladas só nela. Fora dela, aparece `404 Not Found ... ares-setup-device`.

Os passos 1 e 2 valem para todas as fases. Depois deles, vá ao roteiro da fase atual: [avaliar o mockup (Fase 2)](#avaliar-o-mockup-fase-2).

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

## Avaliar o mockup (Fase 2)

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

## Diagnóstico (Fase 1, concluída)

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
| **3. Conexão pelo celular** | Com o celular no mesmo Wi-Fi e sem dados móveis, abra o endereço mostrado e digite o código | A TV mostra a mensagem enviada, com acentos. Se não der, após 45 s aparecem as opções de motivo |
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
