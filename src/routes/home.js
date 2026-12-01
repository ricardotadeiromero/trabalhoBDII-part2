const express = require('express');
const { col } = require('../db');
const { findCatalog } = require('../catalog');

const router = express.Router();

router.get('/', async (req, res) => {
  const user = req.session.user;

  const bestSellers = await findCatalog({}, { sort: { vendas: -1, data_criacao: -1 }, limit: 6 });

  // salvamentos e faixas são o tamanho dos arrays embutidos na playlist
  const topPlaylists = await col('playlists')
    .aggregate([
      { $match: { 'itens.0': { $exists: true } } },
      {
        $project: {
          _id: 0,
          id: '$_id',
          nome: 1,
          dono_id: '$dono._id',
          dono: '$dono.nome',
          salvamentos: { $size: '$salvos_por' },
          faixas: { $size: '$itens' },
        },
      },
      { $sort: { salvamentos: -1, faixas: -1, id: 1 } },
      { $limit: 6 },
    ])
    .toArray();

  let feed = [];
  if (user) {
    const me = await col('usuarios').findOne({ _id: user.id }, { projection: { seguindo: 1 } });
    if (me && me.seguindo.length) {
      feed = await findCatalog({ 'criador._id': { $in: me.seguindo } }, { sort: { data_criacao: -1 }, limit: 6 });
    }
  }

  const [stems] = await col('backingtracks')
    .aggregate([{ $group: { _id: null, total: { $sum: { $size: '$stems' } } } }])
    .toArray();

  const stats = {
    backing_tracks: await col('backingtracks').countDocuments(),
    stems: stems ? stems.total : 0,
    musicos: await col('usuarios').countDocuments(),
    artistas: await col('artistas').countDocuments(),
  };

  res.render('home', {
    title: 'Início',
    bestSellers,
    topPlaylists,
    feed,
    stats,
  });
});

module.exports = router;
