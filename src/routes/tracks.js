const express = require('express');
const { col, nextId, withTransaction } = require('../db');
const { requireLogin, setFlash } = require('../middleware');
const { toCatalogRow, findCatalog, ptCollation } = require('../catalog');
const { parseDuration, parsePrice, instrumentLabels, normalizeInstrument, today } = require('../helpers');

const router = express.Router();

router.get('/tracks/:id', async (req, res, next) => {
  const id = Number(req.params.id);
  const user = req.session.user;

  const doc = await col('backingtracks').findOne({ _id: id });
  if (!doc) return next();
  const track = toCatalogRow(doc);

  // os stems e os créditos já vêm dentro do documento
  const stems = doc.stems;
  const credits = doc.musica.artistas
    .map((a) => ({ id: a._id, nome_artistico: a.nome_artistico, papel_artista: a.papel_artista }))
    .sort((a, b) => b.papel_artista.localeCompare(a.papel_artista) || a.nome_artistico.localeCompare(b.nome_artistico, 'pt'));

  const inPlaylists = await col('playlists')
    .find({ itens: id }, { projection: { nome: 1, dono: 1 } })
    .collation(ptCollation)
    .sort({ nome: 1 })
    .toArray()
    .then((rows) => rows.map((p) => ({ id: p._id, nome: p.nome, dono: p.dono.nome })));

  // "quem comprou este também comprou": outras compras aprovadas dos mesmos compradores
  const buyers = await col('compras').distinct('comprador_id', { backingtrack_id: id, status_pagamento: 'aprovado' });
  const alsoBought = await col('compras')
    .aggregate(
      [
        { $match: { comprador_id: { $in: buyers }, backingtrack_id: { $ne: id }, status_pagamento: 'aprovado' } },
        { $group: { _id: '$backingtrack_id', em_comum: { $sum: 1 } } },
        { $lookup: { from: 'backingtracks', localField: '_id', foreignField: '_id', as: 'bt' } },
        { $unwind: '$bt' },
        {
          $project: {
            _id: 0,
            id: '$_id',
            em_comum: 1,
            nome: '$bt.nome',
            musica: '$bt.musica.titulo',
            valor: '$bt.valor',
            criador: '$bt.criador.nome',
            artistas: '$bt.musica.artistas.nome_artistico',
          },
        },
        { $sort: { em_comum: -1, nome: 1 } },
        { $limit: 4 },
      ],
      { collation: ptCollation }
    )
    .toArray();
  alsoBought.forEach((row) => (row.artistas = row.artistas.join(', ') || '-'));

  const sameSong = await findCatalog({ 'musica._id': track.musica_id, _id: { $ne: id } }, { sort: { vendas: -1, _id: 1 } });

  let purchase = null;
  let myPlaylists = [];
  if (user) {
    purchase = await col('compras').findOne(
      { comprador_id: user.id, backingtrack_id: id },
      { projection: { _id: 0, status_pagamento: 1, metodo_pagamento: 1, data_compra: 1, valor: 1 } }
    );

    myPlaylists = await col('playlists')
      .find({ 'dono._id': user.id, itens: { $ne: id } }, { projection: { nome: 1 } })
      .collation(ptCollation)
      .sort({ nome: 1 })
      .toArray()
      .then((rows) => rows.map((p) => ({ id: p._id, nome: p.nome })));
  }

  res.render('track', {
    title: track.nome,
    track,
    stems,
    credits,
    inPlaylists,
    alsoBought,
    sameSong,
    purchase,
    myPlaylists,
    isOwner: user && user.id === track.criador_id,
  });
});

router.post('/tracks/:id/buy', requireLogin, async (req, res) => {
  const id = Number(req.params.id);
  const user = req.session.user;
  const method = req.body.metodo;

  if (!['pix', 'cartao_credito', 'cartao_debito', 'boleto'].includes(method)) {
    setFlash(req, 'error', 'Escolha uma forma de pagamento.');
    return res.redirect(`/tracks/${id}`);
  }

  const bt = await col('backingtracks').findOne({ _id: id }, { projection: { valor: 1, criador: 1 } });
  if (!bt) {
    setFlash(req, 'error', 'Esse backing track não existe mais.');
    return res.redirect('/explore');
  }
  // no Postgres isso era a trigger trg_check_purchase_owner; o Mongo não tem
  // trigger no banco, então a regra fica aqui
  if (bt.criador._id === user.id) {
    setFlash(req, 'error', 'Você não pode comprar o seu próprio backing track.');
    return res.redirect(`/tracks/${id}`);
  }

  // pagamento é simulado: boleto fica pendente até o usuário confirmar
  const status = method === 'boleto' ? 'pendente' : 'aprovado';

  try {
    const result = await withTransaction(async (session) => {
      // um comprador só tem uma compra por backing track (índice único);
      // se a anterior foi recusada, reaproveitamos o mesmo documento
      const existing = await col('compras').findOne({ comprador_id: user.id, backingtrack_id: id }, { session });
      if (existing && existing.status_pagamento !== 'recusado') return 'owned';

      const purchase = {
        comprador_id: user.id,
        backingtrack_id: id,
        criador_id: bt.criador._id,
        valor: bt.valor,
        metodo_pagamento: method,
        data_compra: today(),
        status_pagamento: status,
      };
      if (existing) {
        await col('compras').updateOne({ _id: existing._id }, { $set: purchase }, { session });
      } else {
        await col('compras').insertOne(purchase, { session });
      }

      // mantém os campos calculados do backing track (só compras aprovadas contam)
      if (status === 'aprovado') {
        await col('backingtracks').updateOne({ _id: id }, { $inc: { vendas: 1, receita: bt.valor } }, { session });
      }
      return status;
    });

    if (result === 'owned') {
      setFlash(req, 'info', 'Você já tem esse backing track.');
    } else if (result === 'pendente') {
      setFlash(req, 'info', 'Boleto gerado! Assim que pagar, confirme na sua biblioteca.');
    } else {
      setFlash(req, 'success', 'Compra aprovada. Já está na sua biblioteca.');
    }
  } catch (err) {
    // dois cliques ao mesmo tempo: o índice único barra a segunda compra
    if (err.code !== 11000) throw err;
    setFlash(req, 'info', 'Você já tem esse backing track.');
  }
  res.redirect(`/tracks/${id}`);
});

router.get('/publish', requireLogin, async (req, res) => {
  const songs = await loadSongOptions();
  res.render('publish', { title: 'Publicar', songs, form: {}, error: null });
});

router.post('/publish', requireLogin, async (req, res) => {
  const user = req.session.user;
  const form = {
    nome: (req.body.nome || '').trim(),
    musica_id: Number(req.body.musica_id) || null,
    valor: req.body.valor,
    duracao: req.body.duracao,
  };

  // os stems chegam como arrays paralelos (stem_nome[], stem_instrumento[])
  const names = [].concat(req.body.stem_nome || []);
  const instruments = [].concat(req.body.stem_instrumento || []);
  const stems = names
    .map((name, i) => ({ nome: name.trim(), instrumento: normalizeInstrument(instruments[i]) }))
    .filter((s) => s.nome || s.instrumento);

  const seconds = parseDuration(form.duracao);
  const price = parsePrice(form.valor);

  const fail = async (error) =>
    res.status(400).render('publish', {
      title: 'Publicar',
      songs: await loadSongOptions(),
      form: { ...form, stems },
      error,
    });

  if (!form.nome || !form.musica_id) return fail('Dê um nome e escolha a música.');
  if (form.nome.length > 60) return fail('O nome pode ter no máximo 60 caracteres.');
  if (price === null) return fail('Preço inválido. Use o formato 19,90 (até R$ 999,99).');
  if (!seconds) return fail('Duração no formato mm:ss, por exemplo 3:45.');
  if (stems.length === 0) return fail('Adicione pelo menos um stem (faixa separada).');

  for (const stem of stems) {
    if (!stem.nome) return fail(`O stem de ${stem.instrumento} está sem nome.`);
    if (stem.nome.length > 60) return fail(`O nome do stem "${stem.nome}" é longo demais.`);
    if (!stem.instrumento) return fail(`Escolha o instrumento do stem "${stem.nome}".`);
    if (!instrumentLabels[stem.instrumento]) {
      return fail(`"${stem.instrumento}" não está na lista de instrumentos.`);
    }
  }
  const stemNames = stems.map((s) => s.nome.toLowerCase());
  if (new Set(stemNames).size !== stemNames.length) return fail('Dois stems estão com o mesmo nome.');

  // a música fica dentro do álbum; buscamos as duas coisas de uma vez
  const album = await col('albuns').findOne(
    { 'musicas._id': form.musica_id },
    { projection: { titulo: 1, 'musicas.$': 1 } }
  );
  if (!album) return fail('Essa música não existe mais, escolha outra.');
  const song = album.musicas[0];

  const me = await col('usuarios').findOne({ _id: user.id }, { projection: { nome: 1, nivel_experiencia: 1 } });

  try {
    // backing track e stems são um documento só: o insert já é atômico,
    // não precisa mais da transação que o Postgres exigia
    const newId = await nextId('backingtracks');
    await col('backingtracks').insertOne({
      _id: newId,
      nome: form.nome,
      valor: price,
      data_criacao: today(),
      duracao: seconds,
      criador: { _id: me._id, nome: me.nome, nivel_experiencia: me.nivel_experiencia },
      musica: {
        _id: song._id,
        titulo: song.titulo,
        duracao: song.duracao,
        album: { _id: album._id, titulo: album.titulo },
        artistas: song.artistas,
      },
      stems: stems.map((s) => ({ nome_faixa: s.nome, instrumento: s.instrumento, duracao: seconds })),
      vendas: 0,
      receita: 0,
    });

    setFlash(req, 'success', 'Backing track publicado!');
    res.redirect(`/tracks/${newId}`);
  } catch (err) {
    if (err.code === 11000) {
      return fail('Você já publicou um backing track com esse nome para essa música.');
    }
    throw err;
  }
});

function loadSongOptions() {
  return col('albuns')
    .aggregate(
      [
        { $unwind: '$musicas' },
        {
          $project: {
            _id: 0,
            id: '$musicas._id',
            titulo: '$musicas.titulo',
            album: '$titulo',
            nomes: '$musicas.artistas.nome_artistico',
          },
        },
        {
          $set: {
            artistas: {
              $cond: [
                { $eq: [{ $size: '$nomes' }, 0] },
                '-',
                {
                  $reduce: {
                    input: '$nomes',
                    initialValue: '',
                    in: { $cond: [{ $eq: ['$$value', ''] }, '$$this', { $concat: ['$$value', ', ', '$$this'] }] },
                  },
                },
              ],
            },
          },
        },
        { $unset: 'nomes' },
        { $sort: { artistas: 1, titulo: 1 } },
      ],
      { collation: ptCollation }
    )
    .toArray();
}

module.exports = router;
