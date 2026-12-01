const express = require('express');
const { col } = require('../db');
const { findCatalog, ptCollation } = require('../catalog');
const { accentInsensitiveRegex } = require('../helpers');

const router = express.Router();

const sortOptions = {
  popular: { vendas: -1, data_criacao: -1 },
  recent: { data_criacao: -1 },
  price_asc: { valor: 1, nome: 1 },
  price_desc: { valor: -1, nome: 1 },
  name: { nome: 1 },
};

router.get('/explore', async (req, res) => {
  const user = req.session.user;
  const filters = {
    q: (req.query.q || '').trim(),
    instrument: req.query.instrument || '',
    artist: req.query.artist || '',
    song: req.query.song || '',
    maxPrice: req.query.maxPrice || '',
    level: req.query.level || '',
    sort: sortOptions[req.query.sort] ? req.query.sort : 'popular',
    hideOwned: req.query.hideOwned === '1',
  };

  // monta o filtro conforme os campos que vieram preenchidos
  const conditions = [];

  if (filters.q) {
    // texto em qualquer um dos campos mostrados no card, sem diferenciar acento
    const regex = accentInsensitiveRegex(filters.q);
    conditions.push({
      $or: [
        { nome: regex },
        { 'musica.titulo': regex },
        { 'musica.album.titulo': regex },
        { 'musica.artistas.nome_artistico': regex },
      ],
    });
  }
  if (filters.instrument) {
    conditions.push({ 'stems.instrumento': filters.instrument });
  }
  if (filters.artist) {
    conditions.push({ 'musica.artistas._id': Number(filters.artist) });
  }
  if (filters.song) {
    conditions.push({ 'musica._id': Number(filters.song) });
  }
  if (filters.maxPrice) {
    conditions.push({ valor: { $lte: Number(filters.maxPrice) } });
  }
  if (filters.level) {
    conditions.push({ 'criador.nivel_experiencia': filters.level });
  }
  if (filters.hideOwned && user) {
    // backing tracks que já comprei (ou estou pagando) ficam de fora
    const owned = await col('compras').distinct('backingtrack_id', {
      comprador_id: user.id,
      status_pagamento: { $ne: 'recusado' },
    });
    conditions.push({ 'criador._id': { $ne: user.id } });
    conditions.push({ _id: { $nin: owned } });
  }

  const tracks = await findCatalog(conditions.length ? { $and: conditions } : {}, {
    sort: { ...sortOptions[filters.sort], _id: 1 },
  });

  const instruments = await col('backingtracks')
    .aggregate([
      { $unwind: '$stems' },
      { $match: { 'stems.instrumento': { $ne: null } } },
      { $group: { _id: '$stems.instrumento', qtd: { $sum: 1 } } },
      { $project: { _id: 0, instrumento: '$_id', qtd: 1 } },
      { $sort: { instrumento: 1 } },
    ])
    .toArray();

  // só artistas que têm algum backing track
  const artists = await col('backingtracks')
    .aggregate(
      [
        { $unwind: '$musica.artistas' },
        { $group: { _id: '$musica.artistas._id', nome_artistico: { $first: '$musica.artistas.nome_artistico' } } },
        { $project: { _id: 0, id: '$_id', nome_artistico: 1 } },
        { $sort: { nome_artistico: 1 } },
      ],
      { collation: ptCollation }
    )
    .toArray();

  let songTitle = null;
  if (filters.song) {
    const songId = Number(filters.song);
    const album = await col('albuns').findOne({ 'musicas._id': songId }, { projection: { 'musicas.$': 1 } });
    songTitle = album ? album.musicas[0].titulo : null;
  }

  res.render('explore', {
    title: 'Explorar',
    tracks,
    instruments,
    artists,
    filters,
    songTitle,
  });
});

module.exports = router;
