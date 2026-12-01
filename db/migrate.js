// Migração PostgreSQL -> MongoDB.
// Lê as 13 tabelas do banco relacional (DATABASE_URL), monta os documentos
// e grava nas coleções do Mongo (MONGODB_URI). Apaga as coleções antes, então
// pode rodar quantas vezes quiser.
// Uso: npm run db:migrate
const { Client, types } = require('pg');
const { MongoClient } = require('mongodb');
const { createCollections } = require('./schema');

// DATE e NUMERIC chegam como texto; convertemos na mão abaixo
types.setTypeParser(1082, (value) => value);

// 'YYYY-MM-DD' -> Date à meia-noite UTC (o Mongo não tem tipo só de data)
function toDate(value) {
  return value ? new Date(`${value}T00:00:00Z`) : null;
}

function toMoney(value) {
  return Math.round(Number(value) * 100) / 100;
}

function groupBy(rows, key) {
  const map = new Map();
  for (const row of rows) {
    if (!map.has(row[key])) map.set(row[key], []);
    map.get(row[key]).push(row);
  }
  return map;
}

const byName = (a, b) => a.nome_artistico.localeCompare(b.nome_artistico, 'pt');

async function readPostgres(pg) {
  const q = async (sql) => (await pg.query(sql)).rows;
  return {
    usuarios: await q('SELECT * FROM Usuario ORDER BY id'),
    artistas: await q('SELECT * FROM Artista ORDER BY id'),
    albuns: await q('SELECT * FROM Album ORDER BY id'),
    musicas: await q('SELECT * FROM Musica ORDER BY album_id, numero_faixa, id'),
    backingtracks: await q('SELECT * FROM BackingTrack ORDER BY id'),
    tracks: await q('SELECT * FROM Track ORDER BY backingtrack_id, id'),
    playlists: await q('SELECT * FROM Playlist ORDER BY id'),
    seguidores: await q('SELECT * FROM Seguidores ORDER BY seguidor_id, seguido_id'),
    salvas: await q('SELECT * FROM PlaylistsSalvas ORDER BY playlist_id, data_salva, usuario_id'),
    compras: await q('SELECT * FROM CompraBackingTrack ORDER BY data_compra, comprador_id, backingtrack_id'),
    itens: await q('SELECT * FROM BackingTrackPlaylist ORDER BY playlist_id, posicao'),
    artistaAlbum: await q('SELECT * FROM ArtistaAlbum ORDER BY album_id, artista_id'),
    artistaMusica: await q('SELECT * FROM ArtistaMusica ORDER BY musica_id, artista_id'),
  };
}

function buildDocuments(t) {
  const artistById = new Map(t.artistas.map((a) => [a.id, a]));
  const userById = new Map(t.usuarios.map((u) => [u.id, u]));
  const albumById = new Map(t.albuns.map((a) => [a.id, a]));

  const artistRef = (row) => ({
    _id: row.artista_id,
    nome_artistico: artistById.get(row.artista_id).nome_artistico,
    papel_artista: row.papel_artista,
  });

  // --- usuarios (+ Seguidores embutido em "seguindo") ---
  const following = groupBy(t.seguidores, 'seguidor_id');
  const usuarios = t.usuarios.map((u) => ({
    _id: u.id,
    nome: u.nome,
    email: u.email,
    cpf: u.cpf.trim(),
    senha: u.senha,
    data_nascimento: toDate(u.data_nascimento),
    nivel_experiencia: u.nivel_experiencia,
    seguindo: (following.get(u.id) || []).map((s) => s.seguido_id),
  }));

  // --- artistas ---
  const artistas = t.artistas.map((a) => ({
    _id: a.id,
    nome_artistico: a.nome_artistico,
    data_criacao: toDate(a.data_criacao),
    biografia: a.biografia,
  }));

  // --- albuns (+ ArtistaAlbum, + Musica com ArtistaMusica) ---
  const albumArtists = groupBy(t.artistaAlbum, 'album_id');
  const songArtists = groupBy(t.artistaMusica, 'musica_id');
  const songsByAlbum = groupBy(t.musicas, 'album_id');

  const songById = new Map();
  const albuns = t.albuns.map((al) => {
    const musicas = (songsByAlbum.get(al.id) || []).map((m) => {
      const song = {
        _id: m.id,
        numero_faixa: m.numero_faixa,
        titulo: m.titulo,
        duracao: m.duracao,
        artistas: (songArtists.get(m.id) || []).map(artistRef).sort(byName),
      };
      songById.set(m.id, song);
      return song;
    });
    return {
      _id: al.id,
      titulo: al.titulo,
      data_lancamento: toDate(al.data_lancamento),
      duracao: al.duracao,
      artistas: (albumArtists.get(al.id) || []).map(artistRef).sort(byName),
      musicas,
    };
  });

  // --- compras (Adquire) ---
  const btById = new Map(t.backingtracks.map((b) => [b.id, b]));
  const compras = t.compras.map((c) => ({
    comprador_id: c.comprador_id,
    backingtrack_id: c.backingtrack_id,
    criador_id: btById.get(c.backingtrack_id).usuario_id,
    valor: toMoney(c.valor),
    metodo_pagamento: c.metodo_pagamento,
    data_compra: toDate(c.data_compra),
    status_pagamento: c.status_pagamento,
  }));

  // vendas e receita já calculadas (só compras aprovadas, igual à v_catalog)
  const sales = new Map();
  for (const c of compras) {
    if (c.status_pagamento !== 'aprovado') continue;
    const s = sales.get(c.backingtrack_id) || { vendas: 0, receita: 0 };
    s.vendas += 1;
    s.receita = toMoney(s.receita + c.valor);
    sales.set(c.backingtrack_id, s);
  }

  // --- backingtracks (+ Track embutido em "stems") ---
  const stemsByBt = groupBy(t.tracks, 'backingtrack_id');
  const backingtracks = t.backingtracks.map((bt) => {
    const user = userById.get(bt.usuario_id);
    const song = songById.get(bt.musica_id);
    const album = albumById.get(t.musicas.find((m) => m.id === bt.musica_id).album_id);
    return {
      _id: bt.id,
      nome: bt.nome,
      valor: toMoney(bt.valor),
      data_criacao: toDate(bt.data_criacao),
      duracao: bt.duracao,
      criador: { _id: user.id, nome: user.nome, nivel_experiencia: user.nivel_experiencia },
      musica: {
        _id: song._id,
        titulo: song.titulo,
        duracao: song.duracao,
        album: { _id: album.id, titulo: album.titulo },
        artistas: song.artistas,
      },
      stems: (stemsByBt.get(bt.id) || []).map((s) => ({
        nome_faixa: s.nome_faixa,
        instrumento: s.instrumento,
        duracao: s.duracao,
      })),
      vendas: sales.get(bt.id)?.vendas || 0,
      receita: sales.get(bt.id)?.receita || 0,
    };
  });

  // --- playlists (+ BackingTrackPlaylist em "itens", + PlaylistsSalvas em "salvos_por") ---
  const itemsByPlaylist = groupBy(t.itens, 'playlist_id');
  const savesByPlaylist = groupBy(t.salvas, 'playlist_id');
  const playlists = t.playlists.map((p) => ({
    _id: p.id,
    nome: p.nome,
    data_criacao: toDate(p.data_criacao),
    dono: { _id: p.usuario_id, nome: userById.get(p.usuario_id).nome },
    // já vem ordenado por posicao; a posição passa a ser a ordem no array
    itens: (itemsByPlaylist.get(p.id) || []).map((i) => i.backingtrack_id),
    salvos_por: (savesByPlaylist.get(p.id) || []).map((s) => ({
      usuario_id: s.usuario_id,
      data_salva: toDate(s.data_salva),
    })),
  }));

  const maxId = (rows) => rows.reduce((max, r) => Math.max(max, r.id), 0);
  const counters = [
    { _id: 'usuarios', seq: maxId(t.usuarios) },
    { _id: 'artistas', seq: maxId(t.artistas) },
    { _id: 'albuns', seq: maxId(t.albuns) },
    { _id: 'musicas', seq: maxId(t.musicas) },
    { _id: 'backingtracks', seq: maxId(t.backingtracks) },
    { _id: 'playlists', seq: maxId(t.playlists) },
  ];

  return { usuarios, artistas, albuns, backingtracks, compras, playlists, counters };
}

async function main() {
  for (const name of ['DATABASE_URL', 'MONGODB_URI']) {
    if (!process.env[name]) {
      console.error(`${name} não definida (veja o .env.example)`);
      process.exit(1);
    }
  }

  const pg = new Client({ connectionString: process.env.DATABASE_URL });
  const mongo = new MongoClient(process.env.MONGODB_URI);
  await pg.connect();
  await mongo.connect();

  try {
    console.log('lendo o PostgreSQL...');
    const tables = await readPostgres(pg);
    for (const [name, rows] of Object.entries(tables)) console.log(`  ${name.padEnd(14)} ${rows.length} linhas`);

    const docs = buildDocuments(tables);
    const db = mongo.db(process.env.MONGODB_DB || 'ensaio');

    console.log(`\ncriando coleções em "${db.databaseName}" (validadores e índices)...`);
    await createCollections(db, { drop: true });

    for (const [name, list] of Object.entries(docs)) {
      if (list.length) await db.collection(name).insertMany(list, { ordered: true });
      console.log(`  ${name.padEnd(14)} ${list.length} documentos`);
    }

    await check(pg, db);
  } finally {
    await pg.end();
    await mongo.close();
  }
}

// confere se nada se perdeu: compara as contagens dos dois lados
async function check(pg, db) {
  const one = async (sql) => Number((await pg.query(sql)).rows[0].n);
  const sum = async (coll, path) => {
    const [r] = await db.collection(coll).aggregate([{ $group: { _id: null, n: { $sum: { $size: path } } } }]).toArray();
    return r ? r.n : 0;
  };
  const pairs = [
    ['Usuario', await one('SELECT COUNT(*) n FROM Usuario'), await db.collection('usuarios').countDocuments()],
    ['Artista', await one('SELECT COUNT(*) n FROM Artista'), await db.collection('artistas').countDocuments()],
    ['Album', await one('SELECT COUNT(*) n FROM Album'), await db.collection('albuns').countDocuments()],
    ['Musica', await one('SELECT COUNT(*) n FROM Musica'), await sum('albuns', '$musicas')],
    ['BackingTrack', await one('SELECT COUNT(*) n FROM BackingTrack'), await db.collection('backingtracks').countDocuments()],
    ['Track', await one('SELECT COUNT(*) n FROM Track'), await sum('backingtracks', '$stems')],
    ['Playlist', await one('SELECT COUNT(*) n FROM Playlist'), await db.collection('playlists').countDocuments()],
    ['Seguidores', await one('SELECT COUNT(*) n FROM Seguidores'), await sum('usuarios', '$seguindo')],
    ['PlaylistsSalvas', await one('SELECT COUNT(*) n FROM PlaylistsSalvas'), await sum('playlists', '$salvos_por')],
    ['CompraBackingTrack', await one('SELECT COUNT(*) n FROM CompraBackingTrack'), await db.collection('compras').countDocuments()],
    ['BackingTrackPlaylist', await one('SELECT COUNT(*) n FROM BackingTrackPlaylist'), await sum('playlists', '$itens')],
    ['ArtistaAlbum', await one('SELECT COUNT(*) n FROM ArtistaAlbum'), await sum('albuns', '$artistas')],
    [
      'ArtistaMusica',
      await one('SELECT COUNT(*) n FROM ArtistaMusica'),
      (await db.collection('albuns').aggregate([{ $unwind: '$musicas' }, { $group: { _id: null, n: { $sum: { $size: '$musicas.artistas' } } } }]).toArray())[0]?.n || 0,
    ],
  ];

  console.log('\nconferência (tabela -> linhas no Postgres / itens no Mongo):');
  let ok = true;
  for (const [name, a, b] of pairs) {
    const same = a === b;
    ok &&= same;
    console.log(`  ${same ? 'ok ' : 'ERRO'} ${name.padEnd(21)} ${a} / ${b}`);
  }
  if (!ok) throw new Error('as contagens não bateram');
  console.log('\nmigração concluída.');
}

main().catch((err) => {
  console.error('\nfalhou:', err.message);
  process.exit(1);
});
