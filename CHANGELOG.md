# Changelog

Histórico de versões do Lectern. O app do celular (Android) e o do computador (Windows) têm numeração própria.
As notas de cada versão do celular também aparecem no aviso de atualização do app (`hosting/version.json`).

## Desktop (Windows)

### 1.7.3 — 2026-12-23
- O Lectern ganhou um ícone novo, a prateleira da abertura.

### 1.7.2 — 2026-12-23
- Abertura nova: uma prateleira com filme, série, gibi, livro, aula e fita formando o nome do Lectern.
- No Início, o progresso aparece em tracinhos, um por aula, e as capas ficam em prateleiras.

### 1.7.1 — 2026-12-23
- Livros EPUB: imagens dentro de `<picture>`, imagens SVG e fórmulas (MathML, em texto) não somem mais.

### 1.7.0 — 2026-12-23
- **Segurança**: livro EPUB não consegue mais travar o app nem carregar arquivos de fora; as portas abertas na rede local (vídeo para a TV, vídeos do PC no celular) param de responder a quem erra a chave várias vezes; a busca de TVs só fala com aparelhos da própria rede; o app instalado não aceita modo de depuração nem pedidos de câmera, microfone ou localização; o botão Atualizar só abre a página oficial; dados vindos da conta são filtrados antes de entrar no app.
- **Aba Vídeos**: destaque com Continuar, fileiras por tipo (filmes, séries, anime, vídeos, esportes) e filtros. "Meus cursos" fica só com cursos.
- **Canais de filmes em grade de cartazes**, com as versões do mesmo título (dublado, legendado, qualidades) num cartaz só, ficha com sinopse, filtros e busca. Canais com milhares de filmes carregam aos poucos.
- **Página da série e do anime**: capa, sinopse, temporadas, botão para continuar no episódio certo e baixar a temporada. Os textos dizem filme, episódio ou vídeo, e "aula" só em curso.
- **Aba Leitura**: "Lendo agora", uma estante por canal, capas e edições da mesma série agrupadas. "Continuar lendo" também no Início.
- **Leitor novo**: zoom, ajuste à largura ou à página inteira, tela cheia, atalhos de teclado, tamanho da letra e cores escuro, sépia e claro nos livros EPUB, inverter cores no PDF e volta à página em que parou. Quadrinhos CBZ grandes abrem sem baixar o arquivo inteiro.
- Livros em PDF que usam fontes comuns (Times, Helvetica) sem embutir não saem mais em branco.
- **Abrir sem internet**: quem já entrou no Telegram chega aos vídeos baixados, aos Vídeos do PC e às edições já abertas, com o aviso "Sem conexão". O app volta ao normal sozinho quando a internet volta, sem interromper o que está tocando.
- **Bibliotecas** com busca, filtros por tipo com contagem (inclusive Ocultos), uma só escolha de tipo por canal, com ícone e explicação, e botão de ocultar ou mostrar.
- **Montar sua biblioteca**: sugere o tipo de cada canal pelo nome, a pessoa revisa e confirma de uma vez. Aparece sozinha só para quem ainda não organizou nada e pode ser reaberta em Bibliotecas ou na Conta.
- **Início** com as últimas notícias e os dias seguidos de uso; a mãozinha da saudação não vira mais uma mancha roxa.
- **Explorar**: notícias novas marcadas e lidas mais apagadas; fotos com zoom, arrastar e salvar imagem; notícias, fotos e listas ficam guardadas no computador, aparecem na hora e sem internet, com limite, espaço usado e limpeza em Downloads e na Conta.
- **Conta** em categorias (Sua conta, TV e celular, Preferências, Capas de filmes, Armazenamento, Sobre) e lista de aparelhos conectados ao Telegram, com encerrar sessão após confirmação.
- **Controlar a TV com o Lectern aberto**: em Transmitir (e em Conta > TV e celular) aparecem as TVs com o Lectern na mesma conta, mesmo fora da rede. Dá para mandar tocar, pausar, avançar, trocar de vídeo e parar, vendo a posição. Vale para vídeos de canais do Telegram; os do Google Drive e do PC continuam indo para as TVs da rede (DLNA).
- **Entrar no Telegram por QR code**, ao lado do telefone: o código se renova sozinho, aceita a senha em duas etapas e nunca é gravado nem enviado à conta.
- **Atalhos de teclado à vista**: a tecla `?` e botões no player, no leitor, no menu do usuário e na Conta abrem a lista, começando pela tela em que a pessoa está.
- **Atualizar por dentro do app**: baixa o instalador com progresso e cancelar, confere se o arquivo é o original (SHA-256) e só abre depois do clique. Se algo não bater, apaga o arquivo e oferece a página de versões.
- O menu do usuário não fica mais atrás do destaque do Início, e a lista de TVs abre para cima quando a janela é baixa.
- Na menor janela, o menu lateral aparece inteiro, e as telas não repetem a animação de entrada a cada atualização.
- Primeira abertura de canais de filmes e vídeos bem mais rápida: só as mensagens perto dos vídeos são lidas para achar as sinopses.
- A sincronização que falha tenta de novo sozinha, também quando a internet volta, e a Conta acompanha as sincronizações automáticas.
- O leitor de PDF não executa código escondido dentro de um arquivo (CVE-2024-4367).

### 1.6.1 — 2026-12-22
- Passo a passo com links para gerar a chave do TMDB, em Conta online.
- O login do Telegram só é pedido quando a sessão acabou de verdade; se a conexão falhar ao abrir, o app tenta de novo sozinho.

### 1.6.0 — 2026-12-22
- **Vídeos do PC no celular**: com a opção ligada em Conta online, as pastas deste computador aparecem no app Android da mesma conta, no mesmo Wi-Fi. Vai tudo direto pela rede local, cifrado; nenhum nome de pasta ou arquivo sobe para a conta.

### 1.5.0 — 2026-12-22
- **Vídeos do PC**: pastas do computador viram itens da biblioteca, com tipo (vídeos, filmes, séries, anime, esportes, curso) e subpastas como seções. Tocam no app e vão para a TV.
- **Celular → PC → TV**: com a mesma conta Lectern, o celular manda este computador tocar em TVs DLNA da rede. Opcional, em Conta online.
- Muito menos uso da conta online: progresso sincroniza no máximo a cada 90 s durante o vídeo e ao fechar o app.
- Excluir a conta também apaga os dados das TVs.

### 1.4.0 — 2026-12-21
- **Favoritos** no menu lateral, com canais e aulas favoritas.
- Primeiro uso com **conta Lectern**: traz API ID/Hash e telefone da nuvem.
- **Filmes e séries**: tipos de mídia na Biblioteca, capa, nota, ano e sinopse do TMDB e filtros e ordenação na lista de aulas.
- **Downloads offline** com retomada, tocados do disco, e tela Downloads e armazenamento.
- Tela **Sobre**: versão, verificar atualização, novidades, privacidade e termos. Quadrinhos e livros abrem de novo e canais ocultos podem ser reexibidos.

### 1.3.0 — 2026-12-20
- Nova tela **Explorar**: Notícias, Fotos e Áudio dos canais marcados com esses tipos (antes só existia no celular). Notícias com leitor de artigo e busca; Fotos com visualizador (setas do teclado); Áudio com player fixo embaixo (velocidade, retoma de onde parou, próxima faixa).
- Na Biblioteca, o tipo do canal agora é uma lista (Quadrinhos, Livros, Notícias, Promoções, Receitas, Vagas, Fotos, Áudio) no lugar da caixa de Quadrinhos.

### 1.2.0 — 2026-12-19
- Visual novo (Aurora): sidebar de vidro, botões com degradê, foco luminoso e Início com destaque grande e prateleiras. Usa o mesmo design system do celular (`design/`).
- O telefone do login do Telegram também fica salvo na conta Lectern: ao entrar em outro aparelho o campo já vem preenchido e só falta o código. Só o número sobe (nunca código, senha ou sessão). "Esquecer meu telefone" na tela da conta apaga da conta e do aparelho; sair da conta apaga o telefone do aparelho.
- Tela de conta: campo do telefone, trocar senha, confirmar e-mail, excluir conta e dados na nuvem, resumo do que é sincronizado, erro da última sincronização, validação do telefone (formato internacional) e status do Telegram.

### 1.1.0 — 2026-12-09
- Tema claro, escuro ou seguindo o sistema (menu do usuário).
- Login do Telegram guarda o telefone no computador e tem botão de mostrar/ocultar senha.
- Conta Lectern: modo "Criar conta" com confirmação de senha, validação e "Esqueci minha senha".
- Miniatura (picture-in-picture) no player e transmissão para a TV (DLNA).
- Bibliotecas e Conta redesenhadas; coração das aulas de volta dentro da linha da aula.
- Acessibilidade: indicador de foco no teclado, rótulo no botão de recarregar, respeito a "reduzir movimento" e melhor contraste no tema claro.

### 1.0.0 — 2026-12-06
- Primeira versão do instalador para Windows.

## Celular (Android)

### 3.6.7 — 2026-12-23
- O Lectern ganhou um ícone novo, a prateleira da abertura.

### 3.6.6 — 2026-12-23
- Abertura nova: uma prateleira com filme, série, gibi, livro, aula e fita formando o nome do Lectern.
- No Início, o progresso aparece em tracinhos, um por aula, e as capas ficam em prateleiras.
- Na TV, a tela ficou um pouco menor, para caber mais coisa.
- Na TV, clicar num campo de busca com o ponteiro abre o teclado do app, que não fecha sozinho.

### 3.6.5 — 2026-12-23
- Rever uma aula, ou marcá-la como concluída no player, não perde mais o "Assistido".
- **Segurança**: livros EPUB só trazem texto, imagens do próprio arquivo e links entre capítulos; nada do livro aciona ou imita a tela do app.
- **Segurança**: o que vem do computador (Vídeos do PC) e do TMDB é conferido antes de usar, e dados da conta online não alteram o funcionamento interno do app.
- **Segurança**: a atualização só aceita endereços da página de versões do projeto no GitHub.
- **Segurança**: "Esqueci minha senha" não revela mais se um e-mail tem conta.
- **Segurança**: página do app com regras mais rígidas (CSP), cabeçalhos de proteção no site e dependências de montagem atualizadas.

### 3.6.4 — 2026-12-22
- O topo do Início, de Vídeos e da página do canal contava a barra de status duas vezes: sobrava um vão e a capa cobria o botão Voltar.
- Quadrinhos em PDF abrem com as cores certas; só os livros abrem invertidos no tema escuro.
- Primeira abertura de canais de filmes e vídeos bem mais rápida: a lista aparece antes das sinopses, e só as mensagens perto dos vídeos são lidas.
- A sincronização que falha tenta de novo sozinha, e a tela Conta acompanha as sincronizações automáticas.
- A atualização automática da tela espera o toque terminar.

### 3.6.3 — 2026-12-22
- **Segurança**: o leitor de PDF não executa mais código escondido dentro de um arquivo (CVE-2024-4367). Vale para o app e para a versão web; atualize antes de abrir PDFs de canais que você não conhece.
- **Segurança**: a sessão do Telegram não entra mais no backup do Android. Ao trocar de celular ou reinstalar, é preciso entrar de novo.

### 3.6.2 — 2026-12-22
- Em **Conta > Sobre**, download do Lectern para Windows na versão mais recente; no celular, copia o link para abrir no computador.

### 3.6.1 — 2026-12-22
- **Montar sua biblioteca** só aparece para quem ainda não organizou nada: em outro aparelho ou navegador, vale o que já está na conta. Depois de confirmar ou deixar para depois, não volta.
- No navegador, a lista de canais usa a largura da tela, em duas colunas.
- **Conta** dividida em categorias: Sua conta, TV, Preferências, Capas de filmes, Armazenamento e Sobre.
- No navegador e no tablet deitado, telas mais fáceis de ler: letras miúdas maiores, nomes em duas linhas, tipos com poucos canais lado a lado, notícias em três colunas e aulas em duas.
- Passo a passo com links para gerar a chave do TMDB, e aviso quando a chave está errada.
- O app não pede mais o telefone quando só a conexão com o Telegram falha ao abrir: mostra "Sem conexão", tenta de novo sozinho e entra com a sessão salva.

### 3.6.0 — 2026-12-22
- **Vídeos do computador**: as pastas de "Vídeos do PC" (desktop 1.6.0) aparecem na aba Vídeos. Dá para assistir no celular, baixar e mandar para as TVs que o computador atende. Só no app Android; precisa do computador ligado e no mesmo Wi-Fi.
- **Boas-vindas e login novos** (celular, web e TV): os arquivos do canal viram uma estante, campos com rótulo visível e botão Voltar nas etapas da conta e das chaves.
- **Conta** e **Bibliotecas** em telas estreitas: e-mail e nome inteiros, botões que não espremem o texto; notícias, quadrinhos, fotos e áudio não aparecem mais como "Não é curso".
- O celular **acorda as TVs** da conta ao abrir: a TV parada, ou ligada ao Lectern do computador (1.5.0), volta a aparecer em "Tocar na TV" em até cerca de meio minuto.
- Muito menos uso da conta online: a TV parada quase não a consulta, e o progresso sobe no máximo a cada 90 s durante o vídeo e ao sair do app.
- Excluir a conta também apaga os dados das TVs.

### 3.5.5 — 2026-12-21
- **Canal no celular** mais compacto: capa menor, sem a linha de gêneros quando já existe o filtro Gênero, e mais espaço para o título dos filmes na lista.
- O destaque da aba **Vídeos** ocupa menos tela.
- A faixa "Na TV" não cobre mais o fim da página do canal.

### 3.5.4 — 2026-12-21
- **Player no celular** mais limpo: o título aparece inteiro em linha própria e miniatura, girar, concluído e notas ficam no menu ⋯.
- O botão de **Tocar na TV** agora sempre aparece; sem TV ligada, ele explica o que falta (Lectern aberto na TV, mesma conta).

### 3.5.3 — 2026-12-21
- A tela "Sem conexão" só lista os vídeos e áudios que ainda estão no aparelho (some o que foi apagado por fora do app).

### 3.5.2 — 2026-12-21
- **Modo offline**: sem internet o app não abre mais em branco. Mostra a tela "Sem conexão" com os vídeos baixados por canal, toca do aparelho e volta ao normal sozinho quando a internet retorna.
- Vídeo já baixado não mostra mais o aviso de "Só Wi-Fi" ao tocar.

### 3.5.1 — 2026-12-21
- **Correção**: o download para assistir offline no Android baixava o arquivo errado (parava em poucos KB) e o vídeo baixado não abria. Agora baixa inteiro e toca do próprio aparelho.

### 3.5.0 — 2026-12-21
- **Sobre**: novidades, privacidade e termos de uso (o Lectern não hospeda nem gerencia conteúdo).
- Download para assistir offline também na versão web (Chrome, Edge, Android).
- **Tirar de Continuar** no Início; favoritar e marcar como assistido no player da TV; abertura da TV mais leve.
- Só Wi-Fi passa a usar o detector nativo no Android e some onde não funciona; material de aula abre a folha de compartilhar; Verificar atualização some na web.

### 3.4.0 — 2026-12-21
- **Primeiro acesso novo**: apresentação, explicação de por que o Telegram pede o número, e a etapa "Montar sua biblioteca", que sugere o tipo de cada canal pelo nome (pode pular e fazer depois). Dicas no Início e "Refazer a apresentação" em Conta.
- **Modo TV** na versão web (`/app/?tv=1`): navegação pelas setas do controle, login por QR aprovado no celular, vídeo por Media Source (o navegador da LG não toca de outro jeito), abertura e telas leves, tela sem descanso durante o vídeo.
- **Canal de filmes na TV como catálogo**: grade de cartazes, versões dublada e legendada no mesmo cartão, categorias (continuar, idioma, gêneros) e ordenação.
- **Celular como controle da TV**: com a mesma conta Lectern nos dois, "Tocar na TV" abre o vídeo na TV e o celular controla play/pause, posição, próximo e parar.
- A aba de feeds passa a se chamar **Explorar**; ajustes para o Safari do iPhone (altura da tela e zoom nos campos).

### 3.3.0 — 2026-12-20
- **Baixar para ver depois:** botão de baixar em cada episódio, vídeo, aula e faixa de áudio, e **Baixar todos** na página da série. Os baixados abrem na hora e tocam sem internet. Filtro **Baixados** na lista.
- Downloads em segundo plano (notificação com progresso), retomam de onde pararam e só usam dados móveis se você permitir (opção **Baixar só no Wi-Fi**).
- **Armazenamento** nos Ajustes: espaço usado por downloads, quadrinhos, notícias, fotos e listas, espaço livre no aparelho, limite do cache e limpeza por tipo.
- Notícias, fotos e listas do Explorar ficam salvas no aparelho: aparecem na hora e funcionam offline.

### 3.2.0 — 2026-12-20
- **Áudio com a tela apagada:** o áudio continua tocando com a tela desligada ou em outro app (serviço em primeiro plano com notificação). Pede permissão de notificação na primeira vez.
- **Fotos:** zoom com dois dedos, arrastar a foto ampliada, toque duplo para ampliar e botões para **salvar na galeria** (Imagens/Lectern) e **compartilhar**.
- **Notícias:** busca dentro do feed e marcação do que já foi lido (as lidas ficam mais apagadas, as novas têm um ponto).
- Novos tipos de canal: **Receitas** e **Vagas** (aparecem no Explorar, como feed).

### 3.1.0 — 2026-12-19
- Notícias: novo tipo de canal. Em Bibliotecas, escolha "Notícias" num canal e aparece a aba Notícias, com as postagens de todos os canais juntas, da mais nova para a mais antiga, com filtro por canal, busca de mais e a notícia completa com links clicáveis.
- A foto de cada notícia só carrega sozinha no Wi-Fi e só do que aparece na tela; fora do Wi-Fi, toque para carregar.
- O Início mostra as últimas notícias quando há canais desse tipo.
- Serve para qualquer canal de texto: notícias, promoções e cupons, dicas, vagas, receitas.
- Escolha do tipo do canal num painel no padrão do app (no lugar da lista do sistema), com ícone e explicação de cada tipo.
- Tipos novos: Promoções (feed), Esportes (vídeos), Livros (PDF e EPUB, na aba Leitura), Fotos e Áudio.
- Fotos: galeria em grade com visualizador em tela cheia (deslizar para trocar, toque para ampliar). As miniaturas só carregam sozinhas no Wi-Fi.
- Áudio: player para podcasts, audiolivros e música, com controles que seguem ao trocar de aba, voltar 15 s, avançar 30 s, velocidade (0,75× a 2×), retomar de onde parou e controles na tela de bloqueio.
- Quando há mais de um desses tipos, a aba vira "Explorar", com Notícias, Fotos e Áudio.

### 3.0.1 — 2026-12-19
- Verificar atualização volta a funcionar: a consulta de versão era bloqueada e o app dizia "versão mais recente" mesmo com versão nova (corrigido também no servidor, então quem está na 2.9 já enxerga as novas).
- O aviso de nova versão some assim que você atualiza, em vez de ficar até 6 horas na tela.
- Quando não dá para consultar, "Verificar atualização" avisa o erro em vez de dizer que está em dia.

### 3.0 — 2026-12-19
- Visual novo em todo o app, com a fonte Urbanist e o fundo Aurora.
- Início em tela cheia: o que você estava vendo aparece grande no topo, com a capa ao fundo, o pôster ao lado e o botão "Continuar". Menos blocos e mais respiro; a busca virou um ícone.
- Cards com o título e o progresso sobre a capa; canais sem capa ganharam um degradê com brilho.
- Tablet deitado: barra lateral mais leve, com a marca do Lectern no topo e o item ativo numa pílula de luz.
- Conta reorganizada em grupos de ajustes, com botões pequenos ao lado de cada item; "Excluir conta" virou um link discreto.
- Bibliotecas: o tipo do canal virou uma pílula e "Ocultar" um ícone de olho.
- Abertura: o anel do ícone fecha inteiro, o brilho não vaza mais na borda e não pisca mais uma tela branca ao abrir.
- Botão "Continuar episódio" não fica mais sob a sombra do pôster.
- Cores revisadas para ter contraste suficiente nos temas claro e escuro.

### 2.9 — 2026-12-19
- Atualização dentro do app: em Conta, "Verificar atualização"; quando há versão nova, o cartão baixa o APK com barra de progresso e abre o instalador do Android (o Android pede a confirmação e só aceita a mesma assinatura). O arquivo é conferido (SHA-256, pacote e versão) antes de instalar.
- Botões da Conta menos chamativos: salvar telefone, esquecer telefone e trocar senha ficaram discretos; sair e excluir conta continuam em vermelho.
- Quem está na 2.8 ou anterior precisa instalar a 2.9 uma vez pelo link da release; as próximas atualizações já vêm pelo app.

### 2.8 — 2026-12-19
- Vídeos em estilo streaming: destaque grande com "Continuar", fileiras que deslizam (continuar assistindo, por tipo, favoritos, concluídos) e página da série/curso com pôster, abas de temporada e episódios numerados.
- Leitura como biblioteca: "Lendo agora" no topo e uma prateleira por canal. Na estante do canal as capas ficam em pé sobre prateleiras e as edições da mesma série se juntam numa pilha (modo Séries ou Edições).
- Capas dos quadrinhos: a primeira página vira capa, só no Wi-Fi, só do que aparece na tela (opção em Conta para ligar, desligar e limpar). CBZ abre lendo só as páginas necessárias, sem baixar o arquivo todo.
- Abertura animada e novo visual em todo o app (fundo com brilho, abas em vidro, entrada suave das telas), nos temas claro e escuro; tema claro com letras legíveis.
- Bibliotecas redesenhada: resumo, filtros por tipo com contagem e grade de canais com capa.
- Séries e animes dizem "episódio" (vídeos dizem "vídeo") onde antes diziam "aula".
- Buscas: o teclado não fecha mais a cada letra digitada (Início, Vídeos, Leitura, Bibliotecas e aulas do canal).
- A lista de quadrinhos reconecta ao Telegram quando trava, em vez de ficar carregando para sempre.
- Filtros de filmes não fecham sozinhos, o gênero não repete as abas e há filtro de classificação indicativa.
- Conta: o telefone do Telegram fica salvo na conta (vem preenchido em outro aparelho), "Esqueci minha senha", trocar senha, confirmar e-mail, excluir conta e dados na nuvem, resumo do que sincroniza e erro da última sincronização.

### 2.7 — 2026-12-09
- Tema claro, escuro ou seguindo o sistema (Conta > Geral).
- Login renovado: mantém o que foi digitado, mostrar/ocultar senha, "Criar conta" com confirmação e "Esqueci minha senha".
- Início com saudação, busca nos canais, atalhos por tipo, miniaturas nas linhas e sem itens repetidos.

### 2.6 — 2026-12-09
- Detalhes de séries (TMDB): pôster, nota, gêneros e sinopse da série nos episódios.

### 2.5 — 2026-12-09
- A chave do TMDB sincroniza com a conta: cole uma vez e vale em todos os aparelhos.

### 2.4 — 2026-12-09
- Telefone salvo no aparelho: não precisa digitar de novo no login.

### 2.3 — 2026-12-09
- Anotações em folha, com marcação de momentos do vídeo.
- Detalhes de filmes e séries: sinopse, nota, gêneros e qualidade.

### 2.2 — 2026-12-09
- Tela inicial e de login renovadas.
- Código do país (+55) já preenchido no telefone e botão voltar nas telas de login.

### 2.1 — 2026-12-09
- O botão voltar do Android fecha o player, o leitor de quadrinhos e o curso antes de sair do app.
- A velocidade de reprodução escolhida fica lembrada.

### 2.0 — 2026-12-09
- Progresso real nos cursos (X de Y aulas) e "Continuar assistindo/lendo" no Início.
- Quadrinhos com zoom e retomada na página.
- Filtros de aulas (em andamento, concluídas, não vistas), marcar aula como concluída e painel de fim.
- Favoritos, dias seguidos e aviso de atualização dentro do app.

### 1.0 — 2026-12-06
- Primeira versão do app Android: bibliotecas de filmes e séries, leitor de quadrinhos e livros, sincronização com a conta e onboarding.
