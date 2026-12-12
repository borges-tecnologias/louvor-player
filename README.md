# Louvor-Player

Tenha seu próprio tocador de MP3 através do navegador no mesmo estilo do spotify (PWA musical e API JSON com banco de dados em MySQL/MariaDB) com reprodução offline de músicas, download de mp3 direto da música, equalizador LUFS, Modo Culto, louvor, acompanhamento de letras, temporizador de oração, salas de oração e importação de áudio direto do Youtube para o formato mp3, baixando automaticamente a capa e dados do artista.

## Principais funcionalidades

- **Reprodução contínua e offline:** reprodução em segundo plano com controles na tela de bloqueio, armazenamento local de faixas e letras, troca antecipada de faixas e diagnóstico de reprodução.
- **Áudio e experiência:** equalização de 5 bandas, normalização baseada em LUFS, remoção de silêncios iniciais/finais, crossfade e aleatório inteligente.
- **Biblioteca e organização:** busca tolerante a erros (incluindo letras), índice A–Z, filtros, categorias, playlists ordenáveis e listas inteligentes (Mais tocadas, Adicionadas recentemente e Favoritas).
- **Louvor e oração:** Modo Culto em tela cheia com rolagem automática, Orar juntos por sala/código, temporizador com histórico e metas, Modo Carro e cartões de trechos de letras.
- **Envio, YouTube e administração:** envio em lote com conversão para MP3, fila de importação do YouTube, busca de capas, instalador (`install.php`), backup/restauração de banco e arquivos e painel administrativo.

## Documentação e histórico

- **API:** consulte [docs/API.md](docs/API.md) para detalhes de autenticação (sessão/CSRF e token Bearer), envelope JSON e endpoints.
- **Histórico de versões:** consulte [docs/CHANGELOG.md](docs/CHANGELOG.md) para acompanhar as novidades e correções.

## Desenvolvido por

**Borges Tecnologias.**
