# Louvor-Player
PWA musical e API PHP/MySQL/MariaDB com reprodução offline, equalizador LUFS, Modo Culto, salas de oração e importação de áudio.

# Louvor Player

Aplicação web progressiva (PWA) e API JSON para reprodução de músicas, louvor, acompanhamento de letras, temporizador de oração, modo offline e importação de áudio.

## Principais funcionalidades

- Reprodução contínua e offline: reprodução em segundo plano com controles na tela de bloqueio, armazenamento local de faixas e letras, troca antecipada de faixas e diagnóstico de reprodução.
- Áudio e experiência: equalização de 5 bandas, normalização baseada em LUFS, remoção de silêncios iniciais/finais, crossfade e aleatório inteligente.
- Biblioteca e organização: busca tolerante a erros (incluindo letras), índice A–Z, filtros, categorias, playlists ordenáveis e listas inteligentes (Mais tocadas, Adicionadas recentemente e Favoritas).
- Louvor e oração: Modo Culto em tela cheia com rolagem automática, Orar juntos por sala/código, temporizador com histórico e metas, Modo Carro e cartões de trechos de letras.
- Envio, YouTube e administração: envio em lote com conversão para MP3, fila de importação do YouTube, busca de capas, instalador (`install.php`), backup/restauração de banco e arquivos e painel administrativo.

## Documentação e histórico

- API: consulte `API.md` para detalhes de autenticação (sessão/CSRF e token `Bearer`), envelope JSON e endpoints.
- Histórico de versões: consulte `CHANGELOG.md` para acompanhar as novidades e correções.

## Desenvolvido por

Borges Tecnologias.

Alterações:

Todas as mudanças importantes do Louvor Player ficam registradas aqui.

## 1.0.1 — 11/12/2026

### Correções
- Em centro de multimídia proprietários (espelhamento por Bluetooth ou Wi-Fi) foram ajustado os botões Anterior e Próxima no lugar de "voltar/avançar 10 s".
## 1.0.0 — 11/12/2026

### Reprodução
- Toca em segundo plano com a tela desligada no Android e no iPhone, com controles na tela de bloqueio, fones, relógio e carro.
- Músicas salvas no aparelho tocam direto do armazenamento local, sem depender da internet nem do Service Worker.
- Troca de faixa antecipada, para a próxima música nunca deixar de começar com a tela apagada.
- Continua com as músicas salvas no aparelho quando a internet cai.
- Volume equilibrado entre músicas (medido em LUFS no servidor), pular silêncios, transição suave e equalizador de 5 bandas.
- Aleatório inteligente que evita repetir o mesmo artista em sequência.
- Uma música por vez no aparelho, mesmo com o app aberto em mais de uma janela ou aba.
- Diagnóstico de reprodução: mostra por que a música parou (tela apagada, rede, sistema).

### Biblioteca e playlists
- Biblioteca com busca tolerante a erros de digitação, inclusive dentro das letras.
- Filtros por favoritas, enviadas por mim, offline e categorias, com índice A–Z.
- Playlists com arrastar para ordenar, listas inteligentes (Mais tocadas, Adicionadas recentemente) e Favoritas.
- Botões Tocar/Pausar que acompanham a lista que está tocando.
- Ouvir offline: salva músicas, playlists ou a biblioteca inteira no aparelho, com as letras incluídas.
- Baixar MP3, inclusive sem internet quando a música está salva no aparelho.
- Ícone indicando as músicas que têm letra.

### Envio e edição
- Envio de várias músicas de uma vez, com conversão automática para MP3.
- Importação do YouTube em fila, com progresso e histórico (remover um item ou limpar tudo).
- Editar música abre automaticamente após enviar ou importar.
- Buscar letra no Google com um toque.
- Capa da música ou do álbum inteiro: por arquivo, colar, arrastar ou busca automática (Apple Music e Deezer).

### Louvor e oração
- Modo Culto: letra em tela cheia com rolagem automática acompanhando a música.
- Orar juntos: salas com código e convite, todos ouvindo a mesma música sincronizada.
- Tempo de oração com metas, sequência de dias, mapa de calor e fim suave da música.
- Modo Carro com botões grandes e comandos de voz.
- Cartões para compartilhar trechos de letras.

### Administração
- Painel com estatísticas, aprovações de músicas e gestão de usuários.
- Músicas enviadas por cada usuário: tocar, baixar, aprovar ou desaprovar.
- Ver o app como outro usuário.
- Backup completo (arquivos e banco de dados), até 10 cópias, com download, exclusão e restauração (do servidor ou do computador).
- Backup portátil entre MySQL e MariaDB.

### Instalação e servidor
- Instalador (`install.php`) para instalação nova ou atualização, com verificação do servidor, teste de conexão com o banco, criação do administrador e verificação de permissões.
- O domínio abre o instalador automaticamente enquanto o app não está instalado.
- Atualizações preservam a configuração do banco (`config/bd.php`), as músicas e os backups.
- Compatível com MySQL 5.7+/8.x e MariaDB 10.3+.
- API organizada para o futuro app Android/iPhone, com login por token (documentada em `docs/API.md`).

### Segurança
- Proteção contra tentativas de login repetidas, CSRF, cabeçalhos de segurança e consultas parametrizadas.
- Arquivos de configuração e backups protegidos do acesso público.
