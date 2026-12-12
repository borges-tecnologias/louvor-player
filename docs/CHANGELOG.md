# Changelog — Louvor Player

Todas as mudanças importantes do Louvor Player ficam registradas aqui.

## 1.0.7 — 12/12/2026

### Administração
- Nova aba **Ajustes**, depois de Backup, com opções que valem para todo o Louvor Player e são salvas na hora. Ela reúne restrições e funcionalidades que podem ser ativadas ou desativadas.
- Primeira opção: **Abrir cadastro público** (desativada por padrão).

### Cadastro de novos usuários
- Com o cadastro público aberto, a tela de login mostra o botão **Novo usuário**, e qualquer pessoa pode criar a própria conta informando nome, usuário, e-mail (opcional) e senha. Ao terminar, já entra no app.
- As contas criadas pelo cadastro são de usuário comum, e as músicas que elas enviarem continuam aguardando aprovação.
- Proteções: limite de cadastros por conexão e bloqueio de robôs.
- O banco de dados ganha a tabela de ajustes, criada automaticamente pela aba **Atualizar** ou pelo `install.php`.

### Interface
- A tela de configurações do usuário passa a se chamar **Opções** (antes "Ajustes"), para não ser confundida com a aba **Ajustes** da Administração.

### App para Android (Louvor Player 1.1.1)
- Novo **aplicativo nativo para Android** (Android 8.0 ou mais novo), pacote `br.com.borgestecnologias.louvorplayer`, que se conecta a este servidor (o endereço é escolhido na primeira tela; sugestão: play.israelborges.com.br).
- Toca em segundo plano e com a tela desligada, com controles na notificação, na tela de bloqueio, nos fones e Bluetooth, e funciona no **Android Auto** (Favoritas, Playlists, Todas, Baixadas, Categorias e busca por voz).
- Traz as mesmas funções do site: Início com versículo do dia, atalhos, ouvidas recentemente, playlists, Joias para redescobrir e categorias; Buscar (também dentro das letras); Biblioteca; aba **Oração** com tempo de oração, metas, sequência, histórico e **Orar juntos**; **Opções**.
- Músicas **offline** dentro do app (uma, favoritas ou toda a biblioteca), **Baixar MP3**, **Enviar músicas** do celular e **Importar do YouTube**.
- Playlists (criar, renomear, excluir, organizar, adicionar e remover), editar música (informações, letra, capa e playlists), **Modo Culto**, **Modo Carro**, fila de reprodução e **Compartilhar trecho da letra** com o mesmo cartão do site.
- Igualar volume, pular silêncio, transição suave, equalizador do Android, tema de cor (o mesmo da conta no site) e Diagnóstico de reprodução.
- Para administradores: **Administração** completa (Painel, Aprovações, Usuários com "ver como", Capas e letras, Duplicadas, Backup, Atualizar e Ajustes).
- Offline completo (1.1.1): ao baixar uma música, o app guarda também a **letra** e a **capa**, e guarda o conteúdo das **playlists**. Assim, Modo Culto, Compartilhar trecho da letra, playlists e a capa na tela de bloqueio funcionam sem internet. As músicas baixadas antes recebem letra e capa sozinhas na próxima vez que o app abrir com internet.
- **Baixar MP3** de uma música que já está baixada no app apenas copia o arquivo para a pasta Downloads/Louvor Player, na hora e sem internet.

## 1.0.6 — 12/12/2026

### Compartilhar trecho da letra
- Novos formatos de imagem: **Stories** (9:16, para Status do WhatsApp e Stories do Instagram), **Retrato** (4:5), **Quadrado** (1:1) e **Paisagem** (16:9).
- Mais fundos: **capa da música desfocada**, cores da capa e 16 temas (Noite, Dourado, Real, Oceano, Floresta, Vinho, Pôr do sol, Fogo, Grafite, Aurora, Céu, Lavanda, Rosa, Menta, Papel e Branco), além de **cores próprias** em degradê, com a cor do texto ajustada automaticamente para ficar legível.
- Efeitos que podem ser combinados: **Luzes**, **Raios de luz**, **Estrelas**, **Ondas**, **Brilho no texto**, **Granulado**, **Vinheta** e **Moldura**.
- Opções de texto: fontes Clássica, Itálica, Moderna e Leve, alinhamento à esquerda ou centralizado, tamanho do texto (70% a 140%), aspas decorativas e capa da música no rodapé.
- Agora é possível escolher até 8 linhas da letra.
- As últimas escolhas ficam salvas para a próxima vez, com o botão **Restaurar padrão**.

## 1.0.5 — 12/12/2026

### Administração
- Nova aba **Atualizar**, que mostra a versão instalada do Louvor Player, a versão do PHP e do banco de dados, e permite selecionar no computador o pacote `louvor-player-x.x.x.zip` (ou arrastar o arquivo) para atualizar o player pelo próprio painel.
- O pacote é conferido antes de qualquer alteração: arquivos que não são pacotes do Louvor Player, backups e ZIPs corrompidos são recusados.
- Antes de atualizar são exibidas a versão do pacote, comparada com a instalada (**versão mais nova**, **mesma versão** ou **versão anterior**), e as novidades do changelog desde a versão instalada.
- Opção de fazer um backup completo automático antes de atualizar (marcada por padrão).
- A atualização mostra o andamento, substitui apenas os arquivos do player e atualiza o banco de dados quando a versão nova precisar. Músicas, capas, letras, playlists, usuários, configurações e backups são mantidos.
- Se o servidor não permitir gravar os arquivos, nada é alterado e é exibido o comando para corrigir as permissões.

## 1.0.4 — 12/12/2026

### Administração
- A lista de **Backup** mostra a versão do Louvor Player contida em cada backup, comparada com a versão instalada: **mesma versão**, **versão anterior** ou **versão mais nova**.
- A versão dos backups que já existiam é identificada automaticamente a partir do conteúdo do próprio backup, sem precisar refazê-los. Backups enviados do computador também mostram a versão.
- Os backups novos registram a versão em `_backup/versao.txt` e no `LEIA-ME.txt`.
- Ao restaurar um backup de outra versão, a confirmação avisa qual versão o player voltará a ter.

## 1.0.3 — 12/12/2026

### Administração
- Nova aba **Duplicadas**, que procura músicas repetidas de duas formas:
  - **Mesmo título e artista**, sem diferenciar acentos e maiúsculas ("Ozeias" e "Ozéias" contam como o mesmo artista), incluindo arquivos MP3 idênticos com nomes diferentes;
  - **Mesmo título (qualquer artista)**, para encontrar outras versões e intérpretes.
- Cada cópia mostra duração, tamanho do arquivo, reproduções, quem enviou e quando, se tem capa e letra, e se está pendente ou privada, para ajudar a decidir qual manter.
- Opções **Play**, **Baixar** e **Excluir** em cada cópia. O **Play** toca no player principal, com barra de progresso, e as cópias do grupo entram na fila para comparar uma com a outra usando **Próxima** e **Anterior**.

### Correções
- Ao excluir uma música, o arquivo MP3 só é apagado do servidor quando nenhuma outra música o usa (antes, excluir uma cópia podia apagar o arquivo da outra).

## 1.0.2 — 12/12/2026

### Administração
- Nova aba **Capas e Letras**, com todas as músicas (inclusive pendentes e privadas) e filtros **Sem capa** e **Sem letra**, além de busca por título, artista ou álbum.
- Busca automática de capas (Apple Music e Deezer) para as músicas sem capa, pedindo confirmação de cada sugestão: confirmar, escolher outra na lista, procurar no Google Imagens ou enviar uma imagem.
- Opção de confirmar todas as capas sugeridas de uma vez.
- Capa de cada música: escolher entre as encontradas, procurar no Google Imagens, enviar ou colar uma imagem (Ctrl+V) e remover a capa.
- Letra de cada música: editar e salvar direto na lista, com **Buscar letra no Google**.
- Zoom nas capas: ao passar o mouse a capa é ampliada, e ao clicar ou tocar ela abre em tela cheia para conferir.

## 1.0.1 — 11/12/2026

### Correções
- Em centros de multimídia proprietários (espelhamento por Bluetooth ou Wi-Fi) foram ajustados os botões **Anterior** e **Próxima** no lugar de "voltar/avançar 10 s".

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

---

**Louvor Player** by **Borges Tecnologias**
