# Ensaio (versão MongoDB)

Trabalho de Banco de Dados II (Parte 02), Grupo H: Alan Souza, Pedro Rossi e Ricardo Romero.

O Ensaio é um marketplace de **backing tracks**: músicos publicam versões de músicas com os
instrumentos separados (os *stems*) e outros músicos compram para estudar ou tocar junto.
Na Parte 01 a aplicação rodava sobre o PostgreSQL do BD I (tema "Spotify"); nesta parte o
banco foi migrado para o **MongoDB** e a aplicação passou a usar só ele.

Parte 01 (PostgreSQL): https://github.com/ricardotadeiromero/trabalhoBD2-part1

## O que dá pra fazer

| Tela | O que faz | Coleções envolvidas |
|------|-----------|---------------------|
| Explorar | busca por texto (ignora acento), filtro por instrumento dos stems, artista original, preço, nível de quem criou, ordenação, esconder os que já tenho | `backingtracks`, `compras` |
| Backing track | stems, créditos, "quem comprou este também comprou", outras versões da mesma música, compra e adicionar à playlist | `backingtracks`, `compras`, `playlists` |
| Publicar | cadastra um backing track com os stems (um documento só) | `backingtracks`, `albuns`, `usuarios` |
| Biblioteca | compras com status, confirmação de boleto, o que publiquei | `compras`, `backingtracks` |
| Playlists | criar, adicionar, reordenar, remover, excluir, salvar playlists de outros | `playlists`, `backingtracks` |
| Músicos | busca por nome/nível/instrumento, sugestões de quem seguir (amigos de amigos), seguir | `usuarios`, `backingtracks`, `playlists` |
| Perfil | publicados, playlists, seguidores, artistas que a pessoa mais toca | várias |
| Artistas | discografia, músicas com quantidade de backing tracks e menor preço | `artistas`, `albuns`, `backingtracks` |
| Painel do criador | receita, ticket médio, vendas por mês, por forma de pagamento, por nível do comprador | `compras`, `backingtracks`, `usuarios` |

## Banco de dados

As 13 tabelas do PostgreSQL viraram 6 coleções (mais `counters`, que guarda a sequência dos ids):

| Coleção | Veio de | O que foi embutido |
|---------|---------|--------------------|
| `usuarios` | Usuario | Seguidores → array `seguindo` |
| `artistas` | Artista | |
| `albuns` | Album | ArtistaAlbum → `artistas`; Musica + ArtistaMusica → `musicas[].artistas` |
| `backingtracks` | BackingTrack | Track → `stems`; resumo do criador, da música/álbum/artistas; `vendas` e `receita` calculadas |
| `compras` | CompraBackingTrack | guarda também o `criador_id` para o painel |
| `playlists` | Playlist | BackingTrackPlaylist → `itens` (a ordem do array é a posição); PlaylistsSalvas → `salvos_por` |

Arquivos em `db/`:

- `schema.js`: validadores `$jsonSchema` e índices de cada coleção
- `migrate.js`: lê o PostgreSQL, monta os documentos, grava no Mongo e confere as contagens
- `queries.js`: as três buscas do BD I em aggregation pipeline
- `postgres/`: os scripts SQL da Parte 01, mantidos como origem da migração

O relatório da migração está em `docs/`.

## Rodando localmente

Precisa de Node 20 ou mais novo e de um MongoDB **com replica set** (o Atlas já é; as compras
usam transação). Com Docker dá pra subir um local assim:

```bash
docker run -d --name ensaio-mongo -p 27017:27017 mongo:8 --replSet rs0
docker exec ensaio-mongo mongosh --eval 'rs.initiate()'
```

Depois:

```bash
npm install
cp .env.example .env      # MONGODB_URI e, para migrar, o DATABASE_URL do Postgres de origem
npm run db:migrate        # copia tudo do Postgres para o Mongo (apaga as coleções antes)
npm run db:queries        # roda as três buscas do BD I
npm run dev               # http://localhost:3000
```

Se não tiver o Postgres da Parte 01 à mão, dá pra recriar um com os scripts SQL:
coloque um Postgres vazio no `DATABASE_URL` e rode `npm run db:pg-setup` antes do `db:migrate`.

### Usuários de teste

| E-mail | Senha | Por quê |
|--------|-------|---------|
| mateus.pinto@email.com | guitarra10 | publicou e vendeu bastante, bom pro painel |
| helena.costa@email.com | focototal | comprou vários, segue gente, tem a playlist Foco Total |
| alice.prado@email.com | segredo123 | usuária iniciante |

Os gráficos ficam no **Painel do criador** (menu Painel), que mostra as vendas dos backing tracks
que a própria pessoa publicou; o `mateus.pinto` é o melhor usuário para ver.

## Estrutura

```
db/            esquema das coleções, migração e buscas (e os SQL da Parte 01 em postgres/)
docs/          relatório da migração
src/
  server.js    express, sessão, rotas (só sobe depois de conectar no Mongo)
  db.js        conexão com o MongoDB, sequência de ids e helper de transação
  catalog.js   formato "achatado" do backing track usado nas telas (antiga v_catalog)
  routes/      uma rota por área (explore, tracks, playlists...)
  views/       templates EJS
public/        css, js do front e ícone
```

Tecnologias: Node.js, Express 5, EJS, MongoDB Node.js Driver, bcryptjs, Chart.js (no painel).
