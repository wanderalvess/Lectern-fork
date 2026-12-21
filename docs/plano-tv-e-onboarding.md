# Planos: Lectern na TV e novo onboarding

Situação em 21/12/2026. Nenhuma sessão foi iniciada; cada plano abaixo é o roteiro de uma sessão.

Teste que decide a ordem: abrir `is.gd/lecterntv` (redireciona para `https://lectern-sync-wa.web.app/app/`) no navegador da TV LG e ver se entra e se um vídeo toca.

- Vídeo toca na TV: fazer o plano 3 (modo TV) primeiro, depois o 2 (app webOS, que é o modo TV empacotado).
- Vídeo não toca: o plano 1 (Enviar para a TV) vira o caminho principal.

Os planos 1 e 4 não dependem do teste.

## Plano 1 — Enviar para a TV (DLNA), sem instalar nada na TV

Objetivo: no desktop, botão "Assistir na TV" no player e na lista de episódios; a TV LG toca o vídeo e o desktop vira o controle.

Base que já existe: `src/server.js` tem um segundo servidor na rede local, com token próprio, que serve só vídeo com Range (`lan`, linhas 17–20 e 131).

Passos:
1. `src/cast.js` (novo): descoberta SSDP de `MediaRenderer`, leitura do descritor da TV e comandos UPnP AVTransport (`SetAVTransportURI`, `Play`, `Pause`, `Seek`, `Stop`, `GetPositionInfo`) e RenderingControl (volume).
2. `src/server.js`: no servidor de rede, responder `HEAD` e os cabeçalhos que TVs exigem (`Content-Type` certo, `Accept-Ranges`, `transferMode.dlna.org`, `contentFeatures.dlna.org`).
3. `main.js` / `preload.js`: IPC `castList`, `castPlay(courseId, msgId, deviceId, pos)`, `castControl`, `castStatus`.
4. `renderer/`: botão de TV no player, lista de aparelhos, barra "Tocando na TV" com play/pause/avançar/volume; progresso salvo pelo `GetPositionInfo` para o "continuar assistindo" funcionar.
5. Aviso claro quando a TV recusa o formato (a TV toca o arquivo como ele é; não há conversão).

Pronto quando: um episódio MP4 começa na TV pelo botão, pausa e avança pelo desktop, e o progresso aparece no app.

Riscos: firewall do Windows bloqueando a porta (a busca SSDP daqui não achou nenhum aparelho); MKV/HEVC/áudio que a LG não lê; legendas externas ficam para depois.

Fora desta sessão: enviar do celular (precisa de servidor HTTP nativo no Android).

## Plano 2 — App Lectern para webOS (LG)

Objetivo: Lectern instalado na TV LG, com ícone na tela inicial.

Depende do plano 3 (a interface é o modo TV). Só começa se o teste do navegador passar.

Passos:
1. Conferir modelo/ano da TV e a versão do webOS (define o Chromium disponível e se service worker funciona em app empacotado).
2. Pasta `tv/webos/` com `appinfo.json`, ícones e a build web (mesma do `mobile/`, com `base` relativo).
3. Streaming: se o service worker não rodar em app empacotado, trocar por Media Source no player da TV (ler os pedaços via `tg.streamRange`).
4. Teclas do controle: voltar (461), play/pause, setas; sair do app com voltar na tela inicial.
5. Empacotar com `ares-package` e instalar pelo Modo Desenvolvedor (você ativa na TV com conta LG; a sessão expira e precisa renovar).
6. Roteiro de instalação em `docs/`.

Pronto quando: o app abre na TV pelo ícone, faz login e toca um vídeo com o controle remoto.

Riscos: TV antiga (webOS 3–5) com navegador velho demais; memória da TV em vídeos grandes; loja da LG fica fora (só instalação por Modo Desenvolvedor).

## Plano 3 — Modo TV na versão web

Objetivo: a mesma página `/app/` vira uma interface de TV quando aberta numa TV (ou com `?tv=1`).

Passos:
1. Detecção: user agent de webOS/Tizen/Android TV ou `?tv=1`; classe `tv` no `body`.
2. Navegação por setas: módulo de foco espacial (cima/baixo/esquerda/direita, OK, voltar), com anel de foco visível e rolagem automática até o item focado.
3. Layout 10 pés: Início com destaque grande e prateleiras horizontais, fontes e cartões maiores, sem gestos de toque; só Início, Vídeos, busca e Conta no primeiro corte (leitura fica fora).
4. Player de TV: OK = play/pause, esquerda/direita = 10 s, segurar = avanço rápido, cima/baixo = próximo episódio e faixas; controles somem sozinhos.
5. Login com um QR só. Obrigatório é apenas o Telegram; a conta Lectern é opcional (progresso, chave do TMDB).
   - A TV pede um token de login por QR ao Telegram (`signInUserWithQrCode` do gramjs em `core/telegram.js`) e gera um par de chaves; o QR leva o token do Telegram e a chave pública da TV. Renova quando expira e trata senha de duas etapas.
   - Lido pelo app Lectern do celular (Conta > "Conectar uma TV"): o celular aprova o login do Telegram ele mesmo (`auth.acceptLoginToken`, o mesmo que o app do Telegram faz) e, se estiver na conta Lectern, manda a sessão da conta cifrada com a chave da TV por um documento temporário no Firestore (`pairings/{código}`, poucos minutos, uso único). Um scan, os dois logins, sem Cloud Function.
   - Lido pelo app do Telegram (Ajustes > Dispositivos): entra só no Telegram, o que já basta para usar; a conta Lectern fica para depois em Conta.
   - Sem câmera: código curto na tela para digitar no celular; login por número continua como última alternativa.
   - A TV aparece em Conta > aparelhos conectados, com "Desconectar"; conferir `firestore.rules` para o documento de pareamento.
6. Teclado na tela para a busca (o do webOS cobre a página).
7. Publicar em `/app/` e, se quiser, um atalho `/tv`.

Pronto quando: dá para abrir a página na TV, entrar com um único QR lido pelo celular, escolher uma série e assistir um episódio usando só as setas.

Riscos: desempenho da re-renderização inteira em TV fraca (talvez limitar itens por prateleira); cuidado para não mudar nada no celular (tudo atrás da classe `tv`).

## Plano 3 — como ficou (21/12/2026)

Feito em `mobile/` (nada de desktop), tudo atrás da classe `tv` no `body`:

- Detecção e foco: `mobile/src/ui/tv-focus.js` (regras puras, com teste) e `mobile/src/ui/tv.js` (teclas, foco, teclado na tela). `?tv=1` liga, `?tv=0` desliga, e a escolha fica em `localStorage` (`lectern-tv`). Conta > "Sair do modo TV" também desliga.
- Visual: `mobile/src/ui/tv.css`, desenhado para 1280×720 e ampliado por `zoom` até a largura da tela.
- Login: `qrLogin`, `qrLoginStop`, `acceptLoginToken`, `listSessions` e `endSession` em `core/telegram.js`; QR em `mobile/src/ui/qr.js`; conteúdo do QR em `mobile/src/ui/tv-pair.js`.

Diferenças em relação ao plano, e por quê:

1. **A TV precisa das chaves (API ID/Hash) antes de mostrar o QR.** O Telegram só entrega o token de login a quem já tem as chaves. Então a TV ainda passa pela tela da conta Lectern (e-mail e senha, pelo teclado na tela) ou pela das chaves; só depois vem o QR. "Um QR só, sem digitar nada" depende do item 3.
2. **O QR leva só o link do Telegram** (`tg://login?token=…`), sem chave pública junto. O app do Telegram recusa qualquer coisa a mais nesse link, e o plano pede que o mesmo QR sirva para os dois apps.
3. **Conta Lectern cifrada pelo Firestore: não foi feita.** Precisa de uma regra nova em `firestore.rules` (hoje só existe `users/{uid}/**`, e a TV sem conta não tem `uid`). O que falta:
   - regra para `pairings/{código}`: criar sem login, ler só quem sabe o código, uso único e validade de poucos minutos;
   - a TV gera um par de chaves (ECDH P-256, Web Crypto), cria `pairings/{código}` com a chave pública e põe o código no QR de um segundo passo, ou num QR próprio do Lectern antes do QR do Telegram;
   - o celular grava ali, cifrados com a chave da TV, as chaves do Telegram e a sessão da conta Lectern; a TV lê, apaga o documento, e só então pede o token do Telegram.
4. **Código de 4 números (sem câmera): funciona com a TV e o celular na mesma conta Lectern.** A TV publica o token em `users/{uid}/tv/pair` (`pairPublish`/`pairFetch` em `core/sync.js`), o que as regras atuais já permitem. O token do Telegram tem 33 bytes e vence em 30 s, então não dá para digitá-lo; o código curto só aponta para ele.
5. No celular, ler o QR usa `BarcodeDetector` (Android). No iPhone/Safari não existe: lá vale o código de 4 números ou o app do Telegram. O `AndroidManifest.xml` ganhou a permissão `CAMERA`.

Sem teste: TV real (webOS), login por QR na conta real, senha de duas etapas real, câmera no Android.

## Plano 4 — Novo onboarding de primeiro acesso

Hoje: 3 telas curtas de boas-vindas antes do login (`renderOnboard` em `mobile/src/ui/app.js:205`), guardadas em `lectern-onboarded`. Depois do login o usuário cai num app vazio ou cheio de canais sem tipo.

Proposta (celular e web; desktop numa segunda etapa):
1. Boas-vindas em 1 tela, com a animação de abertura e o que o app faz em uma frase; "Entrar" e "Como funciona".
2. Login guiado: por que o app pede o número do Telegram, o que ele acessa e o que não acessa; opção de entrar com a conta Lectern para trazer o telefone já preenchido (já existe).
3. Depois do login, "Montar sua biblioteca": o app lista os canais e sugere o tipo de cada um (o detector já existe); o usuário confirma em lote ("12 de vídeo, 3 de leitura, 40 para ocultar") em vez de ir canal por canal em Bibliotecas.
4. Preferências em uma tela: só Wi-Fi para capas/fotos/downloads, idioma, tema.
5. Chegada no Início com 3 dicas contextuais que aparecem uma vez (continuar assistindo, Explorar, Bibliotecas).
6. "Refazer a apresentação" em Conta.
7. Textos em pt/en/es; tema claro e escuro; telefone e tablet.

Pronto quando: uma conta nova sai do primeiro toque até um vídeo tocando sem abrir Bibliotecas, e o fluxo antigo de quem já usa não muda.

Decidido: o passo 3 (classificar canais em lote) é pulável; o onboarding do desktop fica para depois.

## Ordem sugerida

1. Plano 4 (onboarding) e plano 1 (Enviar para a TV) em paralelo: mexem em arquivos diferentes (`mobile/` e desktop).
2. Plano 3 (modo TV) depois do teste na TV e depois do onboarding, porque os dois mexem em `mobile/src/ui/app.js`.
3. Plano 2 (webOS) por último.
