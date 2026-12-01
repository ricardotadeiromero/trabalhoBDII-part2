const express = require('express');
const { col } = require('../db');
const { requireLogin } = require('../middleware');

const router = express.Router();

const approved = { $eq: ['$status_pagamento', 'aprovado'] };
const countIf = (cond) => ({ $sum: { $cond: [cond, 1, 0] } });

// painel do criador: tudo sobre as vendas dos backing tracks que eu publiquei.
// A compra guarda o criador_id, então não precisa juntar com backingtracks.
router.get('/dashboard', requireLogin, async (req, res) => {
  const userId = req.session.user.id;
  const sales = col('compras');

  const [totals] = await sales
    .aggregate([
      { $match: { criador_id: userId } },
      {
        $group: {
          _id: null,
          aprovadas: countIf(approved),
          pendentes: countIf({ $eq: ['$status_pagamento', 'pendente'] }),
          recusadas: countIf({ $eq: ['$status_pagamento', 'recusado'] }),
          receita: { $sum: { $cond: [approved, '$valor', 0] } },
          ticket_medio: { $avg: { $cond: [approved, '$valor', null] } },
          clientes: { $addToSet: { $cond: [approved, '$comprador_id', '$$REMOVE'] } },
        },
      },
      { $set: { clientes: { $size: '$clientes' }, ticket_medio: { $ifNull: ['$ticket_medio', 0] } } },
    ])
    .toArray();

  const byTrack = await col('backingtracks')
    .aggregate([
      { $match: { 'criador._id': userId } },
      { $lookup: { from: 'playlists', localField: '_id', foreignField: 'itens', pipeline: [{ $project: { _id: 1 } }], as: 'pls' } },
      {
        $project: {
          _id: 0,
          id: '$_id',
          nome: 1,
          musica: '$musica.titulo',
          valor: 1,
          vendas: 1,
          receita: 1,
          em_playlists: { $size: '$pls' },
        },
      },
      { $sort: { receita: -1, nome: 1 } },
    ])
    .toArray();

  const byMonth = await sales
    .aggregate([
      { $match: { criador_id: userId, status_pagamento: 'aprovado' } },
      {
        $group: {
          _id: { $dateToString: { date: '$data_compra', format: '%Y-%m' } },
          vendas: { $sum: 1 },
          receita: { $sum: '$valor' },
        },
      },
      { $project: { _id: 0, mes: '$_id', vendas: 1, receita: 1 } },
      { $sort: { mes: 1 } },
    ])
    .toArray();

  const byMethod = await sales
    .aggregate([
      { $match: { criador_id: userId, status_pagamento: 'aprovado' } },
      { $group: { _id: '$metodo_pagamento', vendas: { $sum: 1 }, receita: { $sum: '$valor' } } },
      { $project: { _id: 0, metodo_pagamento: '$_id', vendas: 1, receita: 1 } },
      { $sort: { vendas: -1, metodo_pagamento: 1 } },
    ])
    .toArray();

  // de que nível são os músicos que compram de mim
  const byBuyerLevel = await sales
    .aggregate([
      { $match: { criador_id: userId, status_pagamento: 'aprovado' } },
      { $lookup: { from: 'usuarios', localField: 'comprador_id', foreignField: '_id', as: 'u' } },
      { $unwind: '$u' },
      { $group: { _id: '$u.nivel_experiencia', compras: { $sum: 1 } } },
      { $project: { _id: 0, nivel_experiencia: '$_id', compras: 1 } },
      { $sort: { compras: -1, nivel_experiencia: 1 } },
    ])
    .toArray();

  const recent = await sales
    .aggregate([
      { $match: { criador_id: userId } },
      { $sort: { data_compra: -1, _id: -1 } },
      { $limit: 10 },
      { $lookup: { from: 'usuarios', localField: 'comprador_id', foreignField: '_id', as: 'u' } },
      { $lookup: { from: 'backingtracks', localField: 'backingtrack_id', foreignField: '_id', as: 'bt' } },
      { $unwind: '$u' },
      { $unwind: '$bt' },
      {
        $project: {
          _id: 0,
          comprador_id: 1,
          comprador: '$u.nome',
          bt_id: '$bt._id',
          bt_nome: '$bt.nome',
          valor: 1,
          metodo_pagamento: 1,
          data_compra: 1,
          status_pagamento: 1,
        },
      },
    ])
    .toArray();

  res.render('dashboard', {
    title: 'Painel do criador',
    totals: totals || { aprovadas: 0, pendentes: 0, recusadas: 0, receita: 0, ticket_medio: 0, clientes: 0 },
    byTrack,
    byMonth,
    byMethod,
    byBuyerLevel,
    recent,
  });
});

module.exports = router;
