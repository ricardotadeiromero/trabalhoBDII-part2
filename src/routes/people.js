const express = require('express');
const { col } = require('../db');
const { requireLogin, setFlash } = require('../middleware');
const { findCatalog, ptCollation } = require('../catalog');
const { accentInsensitiveRegex } = require('../helpers');

const router = express.Router();

// substitui a view v_user_summary: contagens de seguidores, seguindo,
// publicados e playlists, mais os instrumentos que o músico publica
const userSummaryStages = [
  {
    $lookup: {
      from: 'usuarios',
      localField: '_id',
      foreignField: 'seguindo',
      pipeline: [{ $project: { _id: 1 } }],
      as: 'seguidores_docs',
    },
  },
  {
    $lookup: {
      from: 'backingtracks',
      localField: '_id',
      foreignField: 'criador._id',
      pipeline: [{ $project: { 'stems.instrumento': 1 } }],
      as: 'bts',
    },
  },
  {
    $lookup: {
      from: 'playlists',
      localField: '_id',
      foreignField: 'dono._id',
      pipeline: [{ $project: { _id: 1 } }],
      as: 'pls',
    },
  },
  {
    $project: {
      _id: 0,
      id: '$_id',
      nome: 1,
      nivel_experiencia: 1,
      seguidores: { $size: '$seguidores_docs' },
      seguindo: { $size: '$seguindo' },
      publicados: { $size: '$bts' },
      playlists: { $size: '$pls' },
      instrumentos: {
        $sortArray: {
          input: {
            $filter: {
              input: { $setUnion: { $reduce: { input: '$bts.stems.instrumento', initialValue: [], in: { $concatArrays: ['$$value', '$$this'] } } } },
              cond: { $ne: ['$$this', null] },
            },
          },
          sortBy: 1,
        },
      },
    },
  },
];

router.get('/people', async (req, res) => {
  const user = req.session.user;
  const q = (req.query.q || '').trim();
  const level = req.query.level || '';
  const instrument = req.query.instrument || '';

  const match = {};
  if (q) match.nome = accentInsensitiveRegex(q);
  if (level) match.nivel_experiencia = level;
  if (instrument) {
    // músicos que publicaram algum backing track com stem desse instrumento
    match._id = { $in: await col('backingtracks').distinct('criador._id', { 'stems.instrumento': instrument }) };
  }

  const people = await col('usuarios')
    .aggregate([{ $match: match }, ...userSummaryStages, { $sort: { seguidores: -1, publicados: -1, nome: 1 } }], {
      collation: ptCollation,
    })
    .toArray();
  people.forEach((p) => {
    if (!p.instrumentos.length) p.instrumentos = null;
  });

  // sugestões: quem é seguido por quem eu sigo e eu ainda não sigo
  let suggestions = [];
  let followingIds = [];
  if (user) {
    const me = await col('usuarios').findOne({ _id: user.id }, { projection: { seguindo: 1 } });
    followingIds = me ? me.seguindo : [];

    suggestions = await col('usuarios')
      .aggregate(
        [
          // "intermediario" = cada pessoa que eu sigo
          { $match: { _id: { $in: followingIds } } },
          { $unwind: '$seguindo' },
          { $match: { seguindo: { $nin: [...followingIds, user.id] } } },
          { $sort: { nome: 1 } },
          { $group: { _id: '$seguindo', em_comum: { $sum: 1 }, via: { $push: '$nome' } } },
          { $lookup: { from: 'usuarios', localField: '_id', foreignField: '_id', as: 'u' } },
          { $unwind: '$u' },
          {
            $project: {
              _id: 0,
              id: '$_id',
              nome: '$u.nome',
              nivel_experiencia: '$u.nivel_experiencia',
              em_comum: 1,
              via: 1,
            },
          },
          { $sort: { em_comum: -1, nome: 1 } },
          { $limit: 4 },
        ],
        { collation: ptCollation }
      )
      .toArray();
    suggestions.forEach((s) => (s.via = s.via.join(', ')));
  }

  const instruments = (await col('backingtracks').distinct('stems.instrumento')).filter(Boolean).sort();

  res.render('people', {
    title: 'Músicos',
    people,
    suggestions,
    followingIds,
    instruments,
    filters: { q, level, instrument },
  });
});

router.get('/users/:id', async (req, res, next) => {
  const id = Number(req.params.id);
  const user = req.session.user;

  const [profile] = await col('usuarios').aggregate([{ $match: { _id: id } }, ...userSummaryStages]).toArray();
  if (!profile) return next();

  const published = await findCatalog({ 'criador._id': id }, { sort: { data_criacao: -1, _id: -1 } });

  const playlists = await col('playlists')
    .aggregate(
      [
        { $match: { 'dono._id': id } },
        { $project: { _id: 0, id: '$_id', nome: 1, faixas: { $size: '$itens' } } },
        { $sort: { nome: 1 } },
      ],
      { collation: ptCollation }
    )
    .toArray();

  const toPerson = (u) => ({ id: u._id, nome: u.nome });
  const followers = (
    await col('usuarios').find({ seguindo: id }, { projection: { nome: 1 } }).collation(ptCollation).sort({ nome: 1 }).toArray()
  ).map(toPerson);
  const me = await col('usuarios').findOne({ _id: id }, { projection: { seguindo: 1 } });
  const following = (
    await col('usuarios')
      .find({ _id: { $in: me.seguindo } }, { projection: { nome: 1 } })
      .collation(ptCollation)
      .sort({ nome: 1 })
      .toArray()
  ).map(toPerson);

  // artistas que esse músico mais toca (pelas músicas dos backing tracks dele)
  const favoriteArtists = await col('backingtracks')
    .aggregate(
      [
        { $match: { 'criador._id': id } },
        { $unwind: '$musica.artistas' },
        {
          $group: {
            _id: '$musica.artistas._id',
            nome_artistico: { $first: '$musica.artistas.nome_artistico' },
            bts: { $addToSet: '$_id' },
          },
        },
        { $project: { _id: 0, id: '$_id', nome_artistico: 1, qtd: { $size: '$bts' } } },
        { $sort: { qtd: -1, nome_artistico: 1 } },
        { $limit: 5 },
      ],
      { collation: ptCollation }
    )
    .toArray();

  const isFollowing = user ? followers.some((f) => f.id === user.id) : false;

  res.render('user', {
    title: profile.nome,
    profile,
    published,
    playlists,
    followers,
    following,
    favoriteArtists,
    isFollowing,
    isMe: user && user.id === id,
  });
});

router.post('/users/:id/follow', requireLogin, async (req, res) => {
  const targetId = Number(req.params.id);
  const me = req.session.user.id;

  if (targetId === me) {
    setFlash(req, 'error', 'Você não pode seguir a si mesmo.');
  } else if (req.body.action === 'unfollow') {
    await col('usuarios').updateOne({ _id: me }, { $pull: { seguindo: targetId } });
  } else if (await col('usuarios').countDocuments({ _id: targetId }, { limit: 1 })) {
    // $addToSet faz o papel da PK (seguido, seguidor): não duplica
    await col('usuarios').updateOne({ _id: me }, { $addToSet: { seguindo: targetId } });
  }

  const back = req.body.back || '';
  res.redirect(back.startsWith('/') && !back.startsWith('//') ? back : `/users/${targetId}`);
});

module.exports = router;
