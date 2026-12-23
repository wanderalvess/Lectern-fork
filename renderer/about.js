// Novidades e privacidade (mesmos textos do celular, em mobile/src/ui/about.js). Carregado como <script>.
'use strict';
(function () {
// Mais nova primeiro. Cada versão: [título curto, ...itens].
const NOTES = {
  pt: [
    ['PC 1.7.3', 'Ícone novo', [
      'O Lectern ganhou um ícone novo, a prateleira da abertura.',
    ]],
    ['PC 1.7.2', 'Abertura e Início novos', [
      'Abertura nova: uma prateleira com filme, série, gibi, livro, aula e fita formando o nome do Lectern.',
      'No Início, o progresso aparece em tracinhos, um por aula, e as capas ficam em prateleiras.',
    ]],
    ['PC 1.7.1', 'Imagens nos livros EPUB', [
      'Imagens e fórmulas que sumiam em alguns livros EPUB voltam a aparecer.',
    ]],
    ['PC 1.7.0', 'Vídeos, Leitura e uso sem internet', [
      'Nova aba Vídeos: destaque para continuar, fileiras por tipo e filtros. Meus cursos fica só com cursos.',
      'Canais de filmes viram uma grade de cartazes, com as versões do mesmo título juntas. Séries e animes têm página própria, com temporadas.',
      'Nova aba Leitura, com capas, séries agrupadas e o que você está lendo agora.',
      'Leitor com zoom, tela cheia, tamanho da letra, cores escuro, sépia e claro, e atalhos de teclado.',
      'Sem internet, o app abre com os vídeos baixados e os Vídeos do PC, e volta ao normal sozinho.',
      'Bibliotecas reorganizada: busca, filtros por tipo e uma só escolha por canal, com explicação. "Montar sua biblioteca" sugere o tipo de cada canal para você revisar.',
      'O Início mostra as últimas notícias e seus dias seguidos de uso.',
      'Explorar abre na hora, funciona sem internet, marca o que é novo e apaga o que você já leu. As fotos têm zoom e podem ser salvas.',
      'A Conta foi dividida em categorias e mostra os aparelhos conectados ao seu Telegram, com a opção de encerrar os que você não reconhece.',
      'Canais de filmes e vídeos abrem bem mais rápido na primeira vez.',
      'Se a sincronização falhar, o app tenta de novo sozinho, e a Conta mostra sempre a situação atual.',
      'Controle daqui a TV que está com o Lectern aberto na mesma conta: tocar, pausar, avançar, trocar de vídeo e parar.',
      'Entre no Telegram lendo um QR code com o celular, sem digitar o telefone.',
      'Aperte ? para ver os atalhos de teclado de cada tela.',
      'O app baixa a atualização, confere o arquivo e só instala quando você clica.',
      'O leitor de PDF não executa código que venha escondido dentro de um arquivo.',
    ]],
    ['PC 1.6.1', 'Login do Telegram e chave do TMDB', [
      'O login do Telegram só é pedido quando a sessão acabou de verdade; se a conexão falhar ao abrir, o app tenta de novo sozinho.',
      'Passo a passo com links para gerar a chave do TMDB, em Conta online.',
    ]],
    ['PC 1.6.0', 'Vídeos do PC no celular', [
      'Suas pastas de "Vídeos do PC" podem aparecer no app Android da mesma conta, no mesmo Wi-Fi, para assistir ou baixar. Ligue em Conta online.',
    ]],
    ['PC 1.5.0', 'Vídeos do PC e celular na TV', [
      'Vídeos do PC: escolha pastas deste computador, dê um tipo a cada uma e assista aqui ou na TV.',
      'Celular como controle de TVs de outras marcas: ele manda este computador tocar na TV (DLNA). Ligue em Conta online.',
      'O progresso também é enviado para a conta ao fechar o app.',
    ]],
    ['3.5.0', 'Offline, favoritos e Sobre', [
      'Download para assistir offline também no navegador (Chrome, Edge e Android) e no computador, com tela de armazenamento.',
      'Desktop: favoritos, entrar com a conta Lectern no primeiro uso, filmes e séries com capa, nota e filtros, quadrinhos e livros abrindo de novo.',
      'Tirar de Continuar no celular; favoritar e marcar como assistido no player da TV; abertura da TV mais leve.',
      'Sobre: novidades, privacidade e termos em todas as versões. Só Wi-Fi e material de aula corrigidos no Android.',
    ]],
    ['3.4.0', 'Primeiro acesso novo e TV', [
      'Primeiro acesso refeito: apresentação, por que o Telegram pede o número e a etapa "Montar sua biblioteca", que sugere o tipo de cada canal.',
      'Celular como controle da TV: com a mesma conta Lectern nos dois, "Tocar na TV" abre o vídeo na TV e o celular controla.',
      'Modo TV na versão web: navegação pelas setas, login por QR, canal de filmes com prateleiras e player por foco.',
      'A aba de feeds agora se chama Explorar. Novidades e Privacidade em Conta.',
    ]],
    ['3.3.0', 'Baixar para ver offline', [
      'Baixe vídeos e áudios para ver sem internet, um a um ou "Baixar todos".',
      'Nova seção Armazenamento em Conta, com limite de espaço e limpeza.',
      'Notícias, fotos e listas do Explorar ficam salvas no aparelho.',
    ]],
    ['3.2.0', 'Fotos, notícias e novos tipos', [
      'Fotos com zoom, salvar na galeria e compartilhar.',
      'Busca nas notícias e marcação do que já foi lido.',
      'Novos tipos de canal: Receitas e Vagas. Áudio continua com a tela apagada.',
    ]],
    ['3.1.0', 'Explorar', [
      'Canais de notícias, promoções, fotos e áudio ganham telas próprias: leitor de artigos, galeria e player de áudio.',
      'Mais tipos de canal para organizar a biblioteca.',
    ]],
  ],
  en: [
    ['PC 1.7.3', 'New icon', [
      'Lectern has a new icon, the shelf from the opening.',
    ]],
    ['PC 1.7.2', 'New opening and Home', [
      'New opening: a shelf with a film, series, comic, book, lesson and tape spelling Lectern.',
      'On Home, progress shows as small marks, one per lesson, and covers stand on shelves.',
    ]],
    ['PC 1.7.1', 'Pictures in EPUB books', [
      'Pictures and formulas that went missing in some EPUB books show up again.',
    ]],
    ['PC 1.7.0', 'Videos, Reading and offline use', [
      'New Videos tab: pick up where you left off, rows by type and filters. My courses now shows only courses.',
      'Movie channels become a poster grid, with versions of the same title together. Series and anime have their own page, with seasons.',
      'New Reading tab, with covers, grouped series and what you are reading now.',
      'Reader with zoom, full screen, text size, dark, sepia and light colors, and keyboard shortcuts.',
      'Without internet, the app opens with your downloaded videos and PC videos, and goes back to normal by itself.',
      'Libraries reorganized: search, filters by type and a single choice per channel, with an explanation. "Build your library" suggests a type for each channel for you to review.',
      'Home shows the latest news and your streak of days in a row.',
      'Explore opens right away, works without internet, marks what is new and dims what you have read. Photos can be zoomed and saved.',
      'Account is split into categories and shows the devices connected to your Telegram, so you can end the ones you do not recognize.',
      'Movie and video channels open much faster the first time.',
      'If syncing fails, the app retries by itself, and Account always shows the current status.',
      'Control from here a TV that has Lectern open on the same account: play, pause, seek, change video and stop.',
      'Sign in to Telegram by scanning a QR code with your phone, without typing the number.',
      'Press ? to see the keyboard shortcuts for each screen.',
      'The app downloads the update, checks the file and only installs when you click.',
      'The PDF reader does not run code hidden inside a file.',
    ]],
    ['PC 1.6.1', 'Telegram sign-in and TMDB key', [
      'Telegram sign-in is only requested when the session has really ended; if the connection fails on startup, the app retries by itself.',
      'Step-by-step guide with links to get the TMDB key, in Online account.',
    ]],
    ['PC 1.6.0', 'PC videos on your phone', [
      'Your "PC videos" folders can show up in the Android app of the same account, on the same Wi-Fi, to watch or download. Turn it on in Online account.',
    ]],
    ['PC 1.5.0', 'PC videos and phone to TV', [
      'PC videos: choose folders on this computer, give each one a type and watch here or on the TV.',
      'Phone as a remote for TVs of other brands: it tells this computer to play on the TV (DLNA). Turn it on in Online account.',
      'Progress is also sent to your account when you close the app.',
    ]],
    ['3.5.0', 'Offline, favorites and About', [
      'Download to watch offline also in the browser (Chrome, Edge and Android) and on the computer, with a storage screen.',
      'Desktop: favorites, sign in with your Lectern account on first run, movies and series with poster, rating and filters, comics and books open again.',
      'Remove from Continue on the phone; favorite and mark as watched in the TV player; lighter TV intro.',
      'About: news, privacy and terms in every version. Wi-Fi only and lesson materials fixed on Android.',
    ]],
    ['3.4.0', 'New first run and TV', [
      'New first run: introduction, why Telegram asks for your number, and "Build your library", which suggests a type for each channel.',
      'Phone as the TV remote: with the same Lectern account on both, "Play on TV" opens the video on the TV and the phone controls it.',
      'TV mode on the web version: arrow navigation, QR sign-in, movie channels with shelves and a focus-based player.',
      'The feeds tab is now called Explore. What\'s new and Privacy in Account.',
    ]],
    ['3.3.0', 'Download to watch offline', [
      'Download videos and audio to watch without internet, one by one or "Download all".',
      'New Storage section in Account, with a space limit and cleanup.',
      'News, photos and Explore lists are kept on the device.',
    ]],
    ['3.2.0', 'Photos, news and new types', [
      'Photos with zoom, save to gallery and share.',
      'Search in news and read marks.',
      'New channel types: Recipes and Jobs. Audio keeps playing with the screen off.',
    ]],
    ['3.1.0', 'Explore', [
      'News, deals, photo and audio channels get their own screens: article reader, gallery and audio player.',
      'More channel types to organize your library.',
    ]],
  ],
  es: [
    ['PC 1.7.3', 'Nuevo icono', [
      'Lectern tiene un icono nuevo, el estante de la apertura.',
    ]],
    ['PC 1.7.2', 'Nueva apertura e Inicio', [
      'Nueva apertura: un estante con película, serie, cómic, libro, clase y cinta que forman el nombre Lectern.',
      'En Inicio, el progreso aparece en pequeñas marcas, una por clase, y las portadas van en estantes.',
    ]],
    ['PC 1.7.1', 'Imágenes en los libros EPUB', [
      'Las imágenes y fórmulas que desaparecían en algunos libros EPUB vuelven a mostrarse.',
    ]],
    ['PC 1.7.0', 'Videos, Lectura y uso sin internet', [
      'Nueva pestaña Videos: sigue donde lo dejaste, filas por tipo y filtros. Mis cursos muestra solo cursos.',
      'Los canales de películas se ven como una cuadrícula de carteles, con las versiones del mismo título juntas. Las series y el anime tienen página propia, con temporadas.',
      'Nueva pestaña Lectura, con portadas, series agrupadas y lo que estás leyendo ahora.',
      'Lector con zoom, pantalla completa, tamaño del texto, colores oscuro, sepia y claro, y atajos de teclado.',
      'Sin internet, la app se abre con los videos descargados y los Videos del PC, y vuelve a la normalidad sola.',
      'Bibliotecas reorganizada: búsqueda, filtros por tipo y una sola elección por canal, con explicación. "Arma tu biblioteca" sugiere el tipo de cada canal para que lo revises.',
      'El Inicio muestra las últimas noticias y tus días seguidos de uso.',
      'Explorar se abre al instante, funciona sin internet, marca lo nuevo y atenúa lo que ya leíste. Las fotos tienen zoom y se pueden guardar.',
      'La Cuenta está dividida en categorías y muestra los dispositivos conectados a tu Telegram, con la opción de cerrar los que no reconoces.',
      'Los canales de películas y videos se abren mucho más rápido la primera vez.',
      'Si la sincronización falla, la app lo vuelve a intentar sola, y Cuenta muestra siempre el estado actual.',
      'Controla desde aquí la TV que tiene Lectern abierto en la misma cuenta: reproducir, pausar, avanzar, cambiar de video y detener.',
      'Entra en Telegram leyendo un código QR con el móvil, sin escribir el teléfono.',
      'Pulsa ? para ver los atajos de teclado de cada pantalla.',
      'La app descarga la actualización, verifica el archivo y solo la instala cuando haces clic.',
      'El lector de PDF no ejecuta código que venga escondido dentro de un archivo.',
    ]],
    ['PC 1.6.1', 'Inicio de sesión de Telegram y clave de TMDB', [
      'El inicio de sesión de Telegram solo se pide cuando la sesión terminó de verdad; si falla la conexión al abrir, la app reintenta sola.',
      'Guía paso a paso con enlaces para obtener la clave de TMDB, en Cuenta en línea.',
    ]],
    ['PC 1.6.0', 'Videos del PC en el móvil', [
      'Tus carpetas de "Videos del PC" pueden aparecer en la app Android de la misma cuenta, en la misma red Wi-Fi, para ver o descargar. Actívalo en Cuenta en línea.',
    ]],
    ['PC 1.5.0', 'Videos del PC y móvil en la TV', [
      'Videos del PC: elige carpetas de este equipo, asigna un tipo a cada una y míralas aquí o en la TV.',
      'Móvil como control de TVs de otras marcas: le pide a este equipo que reproduzca en la TV (DLNA). Actívalo en Cuenta en línea.',
      'El progreso también se envía a tu cuenta al cerrar la app.',
    ]],
    ['3.5.0', 'Sin conexión, favoritos y Acerca de', [
      'Descarga para ver sin conexión también en el navegador (Chrome, Edge y Android) y en el computador, con pantalla de almacenamiento.',
      'Escritorio: favoritos, entrar con la cuenta Lectern en el primer uso, películas y series con portada, nota y filtros, cómics y libros se abren de nuevo.',
      'Quitar de Continuar en el celular; favorito y marcar como visto en el reproductor de la TV; intro de TV más ligera.',
      'Acerca de: novedades, privacidad y términos en todas las versiones. Solo Wi-Fi y materiales de clase corregidos en Android.',
    ]],
    ['3.4.0', 'Nuevo primer acceso y TV', [
      'Primer acceso renovado: presentación, por qué Telegram pide tu número y "Arma tu biblioteca", que sugiere el tipo de cada canal.',
      'El móvil como control de la TV: con la misma cuenta Lectern en ambos, "Reproducir en la TV" abre el video en la TV y el móvil lo controla.',
      'Modo TV en la versión web: navegación con flechas, inicio por QR, canales de películas con estantes y reproductor por foco.',
      'La pestaña de feeds ahora se llama Explorar. Novedades y Privacidad en Cuenta.',
    ]],
    ['3.3.0', 'Descargar para ver sin conexión', [
      'Descarga videos y audios para ver sin internet, uno a uno o "Descargar todos".',
      'Nueva sección Almacenamiento en Cuenta, con límite de espacio y limpieza.',
      'Noticias, fotos y listas de Explorar quedan guardadas en el dispositivo.',
    ]],
    ['3.2.0', 'Fotos, noticias y nuevos tipos', [
      'Fotos con zoom, guardar en la galería y compartir.',
      'Búsqueda en noticias y marcas de leído.',
      'Nuevos tipos de canal: Recetas y Empleos. El audio sigue con la pantalla apagada.',
    ]],
    ['3.1.0', 'Explorar', [
      'Los canales de noticias, ofertas, fotos y audio tienen pantallas propias: lector de artículos, galería y reproductor de audio.',
      'Más tipos de canal para organizar la biblioteca.',
    ]],
  ],
};

// Cada bloco: [título, ...parágrafos].
const LEGAL = {
  pt: [
    ['O Lectern é uma ferramenta', 'O Lectern organiza e reproduz o conteúdo dos canais e grupos do Telegram que você já acessa com a sua própria conta. Ele não hospeda, não distribui, não indica e não gerencia nenhum conteúdo: tudo vem direto do Telegram para o seu aparelho.'],
    ['Você escolhe o conteúdo', 'O que aparece no app depende só dos canais em que você entrou. Você é responsável pelo que acessa e deve respeitar os direitos autorais, as leis do seu país e os termos do Telegram. Use o Lectern apenas com conteúdo que você tem direito de acessar.'],
    ['Sua conta do Telegram', 'O login é feito direto com os servidores do Telegram. A sessão e as chaves de API ficam guardadas só neste aparelho. O Lectern nunca vê nem guarda o código de login ou a senha de duas etapas.'],
    ['Conta Lectern (opcional)', 'Se você criar uma conta Lectern, ela sincroniza entre seus aparelhos: progresso, anotações, favoritos, organização da biblioteca, as chaves de API do Telegram, a chave do TMDB e, se você salvar, o número de telefone. A sessão do Telegram, códigos e senhas nunca sobem. Você pode apagar a conta e os dados em Conta.'],
    ['Vídeos do PC no celular (opcional)', 'Se você ligar essa opção no computador, sua conta Lectern guarda o endereço do computador na rede local e uma chave de acesso, para os seus celulares o encontrarem. Os vídeos e os nomes das pastas e arquivos vão direto do computador para o celular, cifrados, e não passam pela conta. Desligar a opção apaga a chave.'],
    ['Capas e sinopses', 'Com uma chave do TMDB, o app envia ao TMDB o nome dos filmes e séries para buscar capas e sinopses. Sem a chave, nada é enviado.'],
    ['O que o Lectern não faz', 'Não exibe anúncios, não vende dados e não usa rastreadores de uso.'],
    ['Sem vínculo', 'O Lectern é um projeto independente, sem vínculo com o Telegram nem com o TMDB. É oferecido como está, sem garantias.'],
  ],
  en: [
    ['Lectern is a tool', 'Lectern organizes and plays content from the Telegram channels and groups you already access with your own account. It does not host, distribute, recommend or manage any content: everything comes straight from Telegram to your device.'],
    ['You choose the content', 'What shows up in the app depends only on the channels you joined. You are responsible for what you access and must respect copyright, the laws of your country and Telegram\'s terms. Use Lectern only with content you have the right to access.'],
    ['Your Telegram account', 'Sign-in happens directly with Telegram\'s servers. The session and API keys are stored only on this device. Lectern never sees or stores the login code or the two-step password.'],
    ['Lectern account (optional)', 'If you create a Lectern account, it syncs across your devices: progress, notes, favorites, library organization, your Telegram API keys, the TMDB key and, if you save it, your phone number. The Telegram session, codes and passwords are never uploaded. You can delete the account and its data in Account.'],
    ['PC videos on your phone (optional)', 'If you turn this option on in the computer, your Lectern account stores the computer\'s local network address and an access key, so your phones can find it. Videos and the names of folders and files go straight from the computer to the phone, encrypted, and do not pass through the account. Turning the option off deletes the key.'],
    ['Posters and synopses', 'With a TMDB key, the app sends movie and series names to TMDB to fetch posters and synopses. Without the key, nothing is sent.'],
    ['What Lectern does not do', 'It shows no ads, sells no data and uses no usage trackers.'],
    ['No affiliation', 'Lectern is an independent project, not affiliated with Telegram or TMDB. It is provided as is, without warranties.'],
  ],
  es: [
    ['Lectern es una herramienta', 'Lectern organiza y reproduce el contenido de los canales y grupos de Telegram a los que ya accedes con tu propia cuenta. No aloja, no distribuye, no recomienda ni gestiona ningún contenido: todo llega directo de Telegram a tu dispositivo.'],
    ['Tú eliges el contenido', 'Lo que aparece en la app depende solo de los canales a los que te uniste. Eres responsable de lo que accedes y debes respetar los derechos de autor, las leyes de tu país y los términos de Telegram. Usa Lectern solo con contenido al que tengas derecho de acceder.'],
    ['Tu cuenta de Telegram', 'El inicio de sesión se hace directo con los servidores de Telegram. La sesión y las claves de API se guardan solo en este dispositivo. Lectern nunca ve ni guarda el código de acceso ni la contraseña de dos pasos.'],
    ['Cuenta Lectern (opcional)', 'Si creas una cuenta Lectern, sincroniza entre tus dispositivos: progreso, notas, favoritos, organización de la biblioteca, las claves de API de Telegram, la clave de TMDB y, si lo guardas, tu número de teléfono. La sesión de Telegram, los códigos y las contraseñas nunca se suben. Puedes borrar la cuenta y los datos en Cuenta.'],
    ['Videos del PC en el móvil (opcional)', 'Si activas esta opción en el equipo, tu cuenta Lectern guarda la dirección del equipo en la red local y una clave de acceso, para que tus móviles lo encuentren. Los videos y los nombres de carpetas y archivos van directo del equipo al móvil, cifrados, y no pasan por la cuenta. Al desactivar la opción se borra la clave.'],
    ['Portadas y sinopsis', 'Con una clave de TMDB, la app envía a TMDB el nombre de películas y series para buscar portadas y sinopsis. Sin la clave, no se envía nada.'],
    ['Lo que Lectern no hace', 'No muestra anuncios, no vende datos y no usa rastreadores de uso.'],
    ['Sin vínculo', 'Lectern es un proyecto independiente, sin vínculo con Telegram ni con TMDB. Se ofrece tal cual, sin garantías.'],
  ],
};

const LANG_KEY = { 'pt-BR': 'pt', en: 'en', es: 'es' };
window.ABOUT = {
  notes: (lang) => NOTES[LANG_KEY[lang]] || NOTES.pt,
  legal: (lang) => LEGAL[LANG_KEY[lang]] || LEGAL.pt,
  latest: NOTES.pt[0][0],
};
})();
