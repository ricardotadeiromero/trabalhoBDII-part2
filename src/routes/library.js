const express = require('express');
const { col, withTransaction } = require('../db');
const { requireLogin, setFlash } = require('../middleware');
const { toCatalogRow, findCatalog } = require('../catalog');
const { today } = require('../helpers');

const router = express.Router();

router.get('/library', requireLogin, async (req, res) => {
  const userId = req.session.user.id;

  // compra + dados do backing track ($lookup faz o papel do JOIN com a v_catalog)
  const rows = await col('compras')
    .aggregate([
      { $match: { comprador_id: userId } },
      { $lookup: { from: 'backingtracks', localField: 'backingtrack_id', foreignField: '_id', as: 'bt' } },
      { $unwind: '$bt' },
      { $sort: { data_compra: -1, 'bt.nome': 1 } },
    ])
    .toArray();

  const purchases = rows.map((r) => {
    const c = toCatalogRow(r.bt);
    return {
      id: c.id,
      nome: c.nome,
      musica: c.musica,
      artistas: c.artistas,
      criador: c.criador,
      criador_id: c.criador_id,
      instrumentos: c.instrumentos,
      qtd_stems: c.qtd_stems,
      valor_pago: r.valor,
      metodo_pagamento: r.metodo_pagamento,
      data_compra: r.data_compra,
      status_pagamento: r.status_pagamento,
    };
  });

  const published = await findCatalog({ 'criador._id': userId }, { sort: { data_criacao: -1, _id: -1 } });

  const [totals] = await col('compras')
    .aggregate([
      { $match: { comprador_id: userId } },
      {
        $group: {
          _id: null,
          gasto: { $sum: { $cond: [{ $eq: ['$status_pagamento', 'aprovado'] }, '$valor', 0] } },
          aprovadas: { $sum: { $cond: [{ $eq: ['$status_pagamento', 'aprovado'] }, 1, 0] } },
          pendentes: { $sum: { $cond: [{ $eq: ['$status_pagamento', 'pendente'] }, 1, 0] } },
        },
      },
    ])
    .toArray();

  res.render('library', {
    title: 'Minha biblioteca',
    purchases,
    published,
    totals: totals || { gasto: 0, aprovadas: 0, pendentes: 0 },
  });
});

// simula a compensação do boleto
router.post('/library/:btId/confirm', requireLogin, async (req, res) => {
  const btId = Number(req.params.btId);

  const confirmed = await withTransaction(async (session) => {
    const purchase = await col('compras').findOneAndUpdate(
      { comprador_id: req.session.user.id, backingtrack_id: btId, status_pagamento: 'pendente' },
      { $set: { status_pagamento: 'aprovado', data_compra: today() } },
      { session }
    );
    if (!purchase) return false;
    // agora a compra conta nas vendas do backing track
    await col('backingtracks').updateOne({ _id: btId }, { $inc: { vendas: 1, receita: purchase.valor } }, { session });
    return true;
  });

  if (confirmed) setFlash(req, 'success', 'Pagamento confirmado.');
  res.redirect('/library');
});

module.exports = router;
