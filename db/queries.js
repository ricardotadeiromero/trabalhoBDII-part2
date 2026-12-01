// As três buscas do Trabalho 3 de BD I, agora em MongoDB (aggregation pipeline).
// O SQL original está em db/postgres/03_buscas.sql.
// Uso: npm run db:queries
const { MongoClient } = require('mongodb');

const queries = [
  {
    title: 'Busca 1: artistas com mais de 5 álbuns publicados',
    collection: 'albuns',
    // cada álbum guarda os artistas que o lançaram (relacionamento Lança)
    pipeline: [
      { $unwind: '$artistas' },
      {
        $group: {
          _id: '$artistas._id',
          nome_artistico: { $first: '$artistas.nome_artistico' },
          total_albuns: { $sum: 1 },
        },
      },
      { $match: { total_albuns: { $gt: 5 } } },
      { $sort: { total_albuns: -1, nome_artistico: 1 } },
      { $project: { _id: 0, nome_artistico: 1, total_albuns: 1 } },
    ],
  },
  {
    title: 'Busca 2: artista com o maior número de músicas (empate: ordem alfabética)',
    collection: 'albuns',
    // as músicas ficam dentro do álbum e cada música guarda seus artistas
    pipeline: [
      { $unwind: '$musicas' },
      { $unwind: '$musicas.artistas' },
      {
        $group: {
          _id: '$musicas.artistas._id',
          nome_artistico: { $first: '$musicas.artistas.nome_artistico' },
          total_musicas: { $sum: 1 },
        },
      },
      { $sort: { total_musicas: -1, nome_artistico: 1 } },
      { $limit: 1 },
      { $project: { _id: 0, nome_artistico: 1, total_musicas: 1 } },
    ],
  },
  {
    title: 'Busca 3: usuário com a playlist de maior duração média de músicas (empate: ordem alfabética)',
    collection: 'playlists',
    // itens = ids dos backing tracks; o backing track já traz a duração da música
    pipeline: [
      { $unwind: '$itens' },
      { $lookup: { from: 'backingtracks', localField: 'itens', foreignField: '_id', as: 'bt' } },
      { $unwind: '$bt' },
      {
        $group: {
          _id: '$_id',
          playlist: { $first: '$nome' },
          nome_usuario: { $first: '$dono.nome' },
          duracao_media: { $avg: '$bt.musica.duracao' },
        },
      },
      { $set: { duracao_media: { $round: ['$duracao_media', 2] } } },
      { $sort: { duracao_media: -1, nome_usuario: 1 } },
      { $limit: 1 },
      { $project: { _id: 0, nome_usuario: 1, playlist: 1, duracao_media: 1 } },
    ],
  },
];

async function main() {
  const client = new MongoClient(process.env.MONGODB_URI);
  await client.connect();
  try {
    const db = client.db(process.env.MONGODB_DB || 'ensaio');
    for (const q of queries) {
      const rows = await db.collection(q.collection).aggregate(q.pipeline, { collation: { locale: 'pt', strength: 1 } }).toArray();
      console.log(`\n${q.title}`);
      console.table(rows);
    }
  } finally {
    await client.close();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { queries };
