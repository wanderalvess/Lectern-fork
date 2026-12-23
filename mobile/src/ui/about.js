// "Sobre o Lectern": notas de versão (Novidades) e o aviso de privacidade e termos de uso.
// Textos próprios por idioma (pt/en/es), fora do i18n-mobile.js por serem longos.

// Mais nova primeiro. Cada versão: [título curto, ...itens].
const NOTES = {
  pt: [
    ['3.6.7', 'Ícone novo', [
      'O Lectern ganhou um ícone novo, a prateleira da abertura.',
    ]],
    ['3.6.6', 'Abertura e Início novos', [
      'Abertura nova: uma prateleira com filme, série, gibi, livro, aula e fita formando o nome do Lectern.',
      'No Início, o progresso aparece em tracinhos, um por aula, e as capas ficam em prateleiras.',
      'Na TV, a tela ficou um pouco menor, para caber mais coisa.',
      'Na TV, clicar num campo de busca com o ponteiro abre o teclado do app, que não fecha sozinho.',
    ]],
    ['3.6.5', 'Mais segurança', [
      'Livros EPUB não conseguem mais imitar a tela do app nem buscar arquivos na internet.',
      'O app confere tudo o que recebe do computador e do serviço de capas de filmes antes de usar.',
      'A atualização só aceita arquivos da página oficial de versões do Lectern.',
      'Rever uma aula ou marcar como concluída não perde mais o "Assistido".',
      'Em "Esqueci minha senha", o app não revela mais se um e-mail tem conta.',
    ]],
    ['3.6.4', 'Ajustes no celular', [
      'O topo do Início, de Vídeos e dos canais não deixa mais um vão, e o botão Voltar fica livre.',
      'Quadrinhos em PDF abrem com as cores certas.',
      'Canais de filmes e vídeos abrem bem mais rápido na primeira vez.',
      'Se a sincronização falhar, o app tenta de novo sozinho, e a Conta mostra sempre a situação atual.',
    ]],
    ['3.6.3', 'Correções de segurança', [
      'O leitor de PDF não executa mais código que venha escondido dentro de um arquivo.',
      'O login do Telegram não entra mais no backup do Android. Ao trocar de celular, entre de novo.',
    ]],
    ['3.6.2', 'Lectern para computador', [
      'Em Conta > Sobre, baixe o Lectern para Windows ou copie o link para abrir no computador.',
    ]],
    ['3.6.1', 'Menos perguntas ao abrir', [
      '"Montar sua biblioteca" só aparece para quem ainda não organizou nada; em outro aparelho, vale o que está na sua conta.',
      'Passo a passo com links para gerar a chave do TMDB, em Conta.',
      'Conta dividida em categorias e telas mais fáceis de ler no navegador e no tablet deitado.',
      'Se a conexão falhar ao abrir, o app tenta de novo sozinho em vez de pedir o telefone outra vez.',
    ]],
    ['3.6.0', 'Vídeos do computador no celular', [
      'As pastas de "Vídeos do PC" aparecem na aba Vídeos (app Android): assista no celular, baixe ou mande para a TV. Ligue a opção em Conta online no Lectern do computador (versão 1.6.0) e use o mesmo Wi-Fi.',
      'Boas-vindas e login novos, com botão Voltar e campos com nome.',
      'Conta e Bibliotecas ajustadas para telas estreitas.',
      'O celular encontra também as TVs ligadas ao Lectern do computador (versão 1.5.0), de várias marcas, em "Tocar na TV".',
      'Ao abrir o app, uma TV parada há muito tempo volta a aparecer em até cerca de meio minuto.',
      'O progresso também sobe para a conta quando você sai do app, e o app usa menos a internet.',
    ]],
    ['3.5.5', 'Telas mais compactas no celular', [
      'A capa do canal e o destaque da aba Vídeos ficaram menores, para o conteúdo aparecer logo.',
      'A linha de gêneros some quando já existe o filtro Gênero, e os títulos da lista têm mais espaço.',
      'A faixa "Na TV" não cobre mais o fim da lista.',
    ]],
    ['3.5.4', 'Player mais limpo', [
      'No celular, o título do vídeo aparece inteiro e os botões menos usados ficam no menu ⋯.',
      'O botão de TV sempre aparece e explica o que falta quando nenhuma TV está ligada.',
    ]],
    ['3.5.3', 'Ajuste do modo offline', [
      'A tela "Sem conexão" só lista o que ainda está no aparelho.',
    ]],
    ['3.5.2', 'Modo offline', [
      'Sem internet, o app abre na tela "Sem conexão" com os vídeos baixados e toca do aparelho. Volta ao normal sozinho quando a internet retorna.',
      'Vídeo baixado não mostra mais o aviso de "Só Wi-Fi".',
    ]],
    ['3.5.1', 'Correção do download offline', [
      'O download para assistir offline no Android baixava o arquivo errado e o vídeo não abria. Agora baixa inteiro e toca do aparelho, sem internet.',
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
    ['3.6.7', 'New icon', [
      'Lectern has a new icon, the shelf from the opening.',
    ]],
    ['3.6.6', 'New opening and Home', [
      'New opening: a shelf with a film, series, comic, book, lesson and tape spelling Lectern.',
      'On Home, progress shows as small marks, one per lesson, and covers stand on shelves.',
      'On TV, the screen is a bit smaller, so more fits.',
      'On TV, clicking a search field with the pointer opens the app keyboard, which no longer closes by itself.',
    ]],
    ['3.6.5', 'Stronger security', [
      'EPUB books can no longer imitate the app screen or fetch files from the internet.',
      'The app checks everything it receives from your computer and from the movie cover service before using it.',
      'Updates only accept files from the official Lectern releases page.',
      'Rewatching a lesson or marking it as completed no longer loses the "Watched" mark.',
      '"Forgot my password" no longer reveals whether an email has an account.',
    ]],
    ['3.6.4', 'Phone fixes', [
      'The top of Home, Videos and channels no longer leaves a gap, and the Back button is not covered.',
      'PDF comics open with the right colors.',
      'Movie and video channels open much faster the first time.',
      'If syncing fails, the app retries by itself, and Account always shows the current status.',
    ]],
    ['3.6.3', 'Security fixes', [
      'The PDF reader no longer runs code hidden inside a file.',
      'Your Telegram login is no longer included in Android backups. When you change phones, sign in again.',
    ]],
    ['3.6.2', 'Lectern for your computer', [
      'In Account > About, download Lectern for Windows or copy the link to open on your computer.',
    ]],
    ['3.6.1', 'Fewer questions on startup', [
      '"Build your library" only shows up if you have not organized anything yet; on another device, your account settings apply.',
      'Step-by-step guide with links to get the TMDB key, in Account.',
      'Account split into categories, and screens that are easier to read in the browser and on landscape tablets.',
      'If the connection fails on startup, the app retries by itself instead of asking for your phone number again.',
    ]],
    ['3.6.0', 'Computer videos on your phone', [
      'The "PC videos" folders show up in the Videos tab (Android app): watch on the phone, download or send to the TV. Turn on the option in Online account in Lectern on the computer (version 1.6.0) and use the same Wi-Fi.',
      'New welcome and sign-in screens, with a Back button and labeled fields.',
      'Account and Libraries adjusted for narrow screens.',
      'The phone also finds TVs of many brands connected through Lectern on your computer (version 1.5.0) in "Play on TV".',
      'When you open the app, a TV idle for a long time shows up again within about half a minute.',
      'Progress is also sent to your account when you leave the app, and the app uses less data.',
    ]],
    ['3.5.5', 'More compact screens on phones', [
      'The channel cover and the Videos highlight are smaller so the content shows first.',
      'The genre row is hidden when the Genre filter already exists, and list titles get more room.',
      'The "On TV" bar no longer covers the end of the list.',
    ]],
    ['3.5.4', 'Cleaner player', [
      'On phones the video title shows in full and the less used buttons moved to the ⋯ menu.',
      'The TV button is always visible and explains what is missing when no TV is on.',
    ]],
    ['3.5.3', 'Offline mode tweak', [
      'The "No connection" screen only lists what is still on the device.',
    ]],
    ['3.5.2', 'Offline mode', [
      'With no internet the app opens on a "No connection" screen with your downloaded videos and plays them from the device. It goes back to normal by itself when the internet returns.',
      'Downloaded videos no longer show the "Wi-Fi only" warning.',
    ]],
    ['3.5.1', 'Offline download fix', [
      'The offline download on Android saved the wrong file and the video would not open. It now downloads completely and plays from the device, without internet.',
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
    ['3.6.7', 'Nuevo icono', [
      'Lectern tiene un icono nuevo, el estante de la apertura.',
    ]],
    ['3.6.6', 'Nueva apertura e Inicio', [
      'Nueva apertura: un estante con película, serie, cómic, libro, clase y cinta que forman el nombre Lectern.',
      'En Inicio, el progreso aparece en pequeñas marcas, una por clase, y las portadas van en estantes.',
      'En la TV, la pantalla quedó un poco más pequeña, para que quepa más.',
      'En la TV, al hacer clic en un campo de búsqueda con el puntero se abre el teclado de la app, que ya no se cierra solo.',
    ]],
    ['3.6.5', 'Más seguridad', [
      'Los libros EPUB ya no pueden imitar la pantalla de la app ni buscar archivos en internet.',
      'La app comprueba todo lo que recibe del ordenador y del servicio de carátulas antes de usarlo.',
      'La actualización solo acepta archivos de la página oficial de versiones de Lectern.',
      'Volver a ver una clase o marcarla como completada ya no pierde la marca de vista.',
      'En "Olvidé mi contraseña", la app ya no revela si un correo tiene cuenta.',
    ]],
    ['3.6.4', 'Ajustes en el móvil', [
      'La parte de arriba de Inicio, Videos y los canales ya no deja un hueco, y el botón Volver queda libre.',
      'Los cómics en PDF se abren con los colores correctos.',
      'Los canales de películas y videos se abren mucho más rápido la primera vez.',
      'Si la sincronización falla, la app lo vuelve a intentar sola, y Cuenta muestra siempre el estado actual.',
    ]],
    ['3.6.3', 'Correcciones de seguridad', [
      'El lector de PDF ya no ejecuta código escondido dentro de un archivo.',
      'El inicio de sesión de Telegram ya no entra en la copia de seguridad de Android. Al cambiar de móvil, inicia sesión de nuevo.',
    ]],
    ['3.6.2', 'Lectern para el computador', [
      'En Cuenta > Acerca de, descarga Lectern para Windows o copia el enlace para abrirlo en el computador.',
    ]],
    ['3.6.1', 'Menos preguntas al abrir', [
      '"Arma tu biblioteca" solo aparece si aún no organizaste nada; en otro dispositivo vale lo que está en tu cuenta.',
      'Guía paso a paso con enlaces para obtener la clave de TMDB, en Cuenta.',
      'Cuenta dividida en categorías y pantallas más fáciles de leer en el navegador y en la tablet horizontal.',
      'Si la conexión falla al abrir, la app vuelve a intentarlo sola en vez de pedir el teléfono otra vez.',
    ]],
    ['3.6.0', 'Videos del equipo en el móvil', [
      'Las carpetas de "Videos del PC" aparecen en la pestaña Videos (app Android): mira en el móvil, descarga o envía a la TV. Activa la opción en Cuenta en línea en Lectern del equipo (versión 1.6.0) y usa la misma red Wi-Fi.',
      'Bienvenida e inicio de sesión nuevos, con botón Volver y campos con nombre.',
      'Cuenta y Bibliotecas ajustadas para pantallas estrechas.',
      'El móvil también encuentra TVs de varias marcas conectadas al Lectern del equipo (versión 1.5.0) en "Reproducir en la TV".',
      'Al abrir la app, una TV inactiva desde hace mucho vuelve a aparecer en cerca de medio minuto.',
      'El progreso también se envía a la cuenta al salir de la app, y la app usa menos datos.',
    ]],
    ['3.5.5', 'Pantallas más compactas en el móvil', [
      'La portada del canal y el destacado de Videos son más pequeños para que el contenido se vea primero.',
      'La fila de géneros se oculta cuando ya existe el filtro Género, y los títulos de la lista tienen más espacio.',
      'La barra "En la TV" ya no tapa el final de la lista.',
    ]],
    ['3.5.4', 'Reproductor más limpio', [
      'En el móvil el título del video se ve completo y los botones menos usados pasaron al menú ⋯.',
      'El botón de TV siempre aparece y explica qué falta cuando no hay ninguna TV encendida.',
    ]],
    ['3.5.3', 'Ajuste del modo sin conexión', [
      'La pantalla "Sin conexión" solo lista lo que sigue en el dispositivo.',
    ]],
    ['3.5.2', 'Modo sin conexión', [
      'Sin internet, la app abre en la pantalla "Sin conexión" con tus videos descargados y los reproduce desde el dispositivo. Vuelve a la normalidad sola cuando regresa internet.',
      'Los videos descargados ya no muestran el aviso de "Solo Wi-Fi".',
    ]],
    ['3.5.1', 'Arreglo de la descarga sin conexión', [
      'La descarga para ver sin conexión en Android guardaba el archivo equivocado y el video no abría. Ahora se descarga completo y se reproduce desde el dispositivo, sin internet.',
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

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const pick = (table, lang) => table[lang] || table.pt;

export const latestNotesVersion = () => NOTES.pt[0][0];

// `data-tv-focus`: no modo TV cada bloco recebe foco, e as setas rolam o texto.
export function notesHtml(lang) {
  return pick(NOTES, lang).map(([v, title, items]) => `<section class="ab-block" data-tv-focus="1"><h4><span class="ab-ver">${esc(v)}</span> ${esc(title)}</h4><ul>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul></section>`).join('');
}
export function legalHtml(lang) {
  return pick(LEGAL, lang).map(([title, ...ps]) => `<section class="ab-block" data-tv-focus="1"><h4>${esc(title)}</h4>${ps.map((p) => `<p>${esc(p)}</p>`).join('')}</section>`).join('');
}
