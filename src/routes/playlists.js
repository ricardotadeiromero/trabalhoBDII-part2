const express = require('express');
const { col, nextId } = require('../db');
const { requireLogin, setFlash } = require('../middleware');
const { toCatalogRow, ptCollation } = require('../catalog');
const { today } = require('../helpers');

const router = express.Router();

router.get('/playlists', requireLogin, async (req, res) => {
  const userId = req.session.user.id;

  const mine = await col('playlists')
    .aggregate([
      { $match: { 'dono._id': userId } },
      // só a duração dos backing tracks, para somar o tempo total
      {
        $lookup: {
          from: 'backingtracks',
          localField: 'itens',
          foreignField: '_id',
          pipeline: [{ $project: { duracao: 1 } }],
          as: 'bts',
        },
      },
      {
        $project: {
          _id: 0,
          id: '$_id',
          nome: 1,
          data_criacao: 1,
          faixas: { $size: '$itens' },
          duracao_total: { $sum: '$bts.duracao' },
          salvamentos: { $size: '$salvos_por' },
        },
      },
      { $sort: { data_criacao: -1, id: -1 } },
    ])
    .toArray();

  const saved = await col('playlists')
    .aggregate([
      { $match: { 'salvos_por.usuario_id': userId } },
      {
        $project: {
          _id: 0,
          id: '$_id',
          nome: 1,
          dono_id: '$dono._id',
          dono: '$dono.nome',
          faixas: { $size: '$itens' },
          // pega a data em que *eu* salvei, dentro do array salvos_por
          data_salva: {
            $first: {
              $map: {
                input: { $filter: { input: '$salvos_por', cond: { $eq: ['$$this.usuario_id', userId] } } },
                in: '$$this.data_salva',
              },
            },
          },
        },
      },
      { $sort: { data_salva: -1, id: 1 } },
    ])
    .toArray();

  res.render('playlists', { title: 'Playlists', mine, saved });
});

router.post('/playlists', requireLogin, async (req, res) => {
  const name = (req.body.nome || '').trim();
  if (!name) {
    setFlash(req, 'error', 'Dê um nome para a playlist.');
    return res.redirect('/playlists');
  }
  if (name.length > 60) {
    setFlash(req, 'error', 'O nome pode ter no máximo 60 caracteres.');
    return res.redirect('/playlists');
  }
  try {
    const id = await nextId('playlists');
    await col('playlists').insertOne({
      _id: id,
      nome: name,
      data_criacao: today(),
      dono: { _id: req.session.user.id, nome: req.session.user.nome },
      itens: [],
      salvos_por: [],
    });
    res.redirect(`/playlists/${id}`);
  } catch (err) {
    // índice único (dono._id, nome)
    if (err.code !== 11000) throw err;
    setFlash(req, 'error', 'Você já tem uma playlist com esse nome.');
    res.redirect('/playlists');
  }
});

router.get('/playlists/:id', async (req, res, next) => {
  const id = Number(req.params.id);
  const user = req.session.user;

  const doc = await col('playlists').findOne({ _id: id });
  if (!doc) return next();

  const playlist = {
    id: doc._id,
    nome: doc.nome,
    data_criacao: doc.data_criacao,
    dono_id: doc.dono._id,
    dono: doc.dono.nome,
    salvamentos: doc.salvos_por.length,
  };

  // a ordem do array "itens" é a posição na playlist
  const bts = await col('backingtracks').find({ _id: { $in: doc.itens } }).toArray();
  const byId = new Map(bts.map((bt) => [bt._id, bt]));
  const items = doc.itens
    .filter((btId) => byId.has(btId))
    .map((btId, index) => ({ posicao: index + 1, ...toCatalogRow(byId.get(btId)) }));

  // instrumentos que aparecem na playlist, pra dar uma cara de "resumo"
  const counts = new Map();
  for (const btId of doc.itens) {
    for (const stem of byId.get(btId)?.stems || []) {
      if (stem.instrumento) counts.set(stem.instrumento, (counts.get(stem.instrumento) || 0) + 1);
    }
  }
  const instruments = [...counts]
    .map(([instrumento, qtd]) => ({ instrumento, qtd }))
    .sort((a, b) => b.qtd - a.qtd || a.instrumento.localeCompare(b.instrumento));

  const isSaved = user ? doc.salvos_por.some((s) => s.usuario_id === user.id) : false;
  const totalSeconds = items.reduce((sum, row) => sum + Number(row.duracao || 0), 0);

  res.render('playlist', {
    title: playlist.nome,
    playlist,
    items,
    instruments,
    totalSeconds,
    isOwner: user && user.id === playlist.dono_id,
    isSaved,
  });
});

// garante que a playlist é de quem está logado antes de mexer nela
async function loadOwnPlaylist(req, res, id = Number(req.params.id)) {
  const playlist = await col('playlists').findOne({ _id: id }, { projection: { dono: 1, itens: 1 } });
  if (!playlist || playlist.dono._id !== req.session.user.id) {
    setFlash(req, 'error', 'Você só pode alterar suas próprias playlists.');
    res.redirect('/playlists');
    return null;
  }
  return playlist;
}

// vem do formulário da página do backing track
router.post('/playlists/add', requireLogin, async (req, res) => {
  const playlist = await loadOwnPlaylist(req, res, Number(req.body.playlist_id));
  if (!playlist) return;
  const btId = Number(req.body.backingtrack_id);

  let added = false;
  if (await col('backingtracks').countDocuments({ _id: btId }, { limit: 1 })) {
    // entra no fim da lista; a condição no filtro evita item repetido
    const result = await col('playlists').updateOne({ _id: playlist._id, itens: { $ne: btId } }, { $push: { itens: btId } });
    added = result.modifiedCount > 0;
  }
  setFlash(req, added ? 'success' : 'info', added ? 'Adicionado à playlist.' : 'Esse backing track já está na playlist.');
  const back = req.body.back || '';
  res.redirect(back.startsWith('/') && !back.startsWith('//') ? back : `/playlists/${playlist._id}`);
});

router.post('/playlists/:id/items/:btId/remove', requireLogin, async (req, res) => {
  const playlist = await loadOwnPlaylist(req, res);
  if (!playlist) return;

  // tirar do array já "fecha o buraco" da posição, não precisa renumerar
  await col('playlists').updateOne({ _id: playlist._id }, { $pull: { itens: Number(req.params.btId) } });
  res.redirect(`/playlists/${playlist._id}`);
});

router.post('/playlists/:id/items/:btId/move', requireLogin, async (req, res) => {
  const playlist = await loadOwnPlaylist(req, res);
  if (!playlist) return;
  const btId = Number(req.params.btId);
  const step = req.body.direction === 'up' ? -1 : 1;

  const items = [...playlist.itens];
  const from = items.indexOf(btId);
  const to = from + step;
  if (from >= 0 && to >= 0 && to < items.length) {
    [items[from], items[to]] = [items[to], items[from]];
    // só grava se ninguém mexeu na playlist desde que lemos (controle otimista)
    await col('playlists').updateOne({ _id: playlist._id, itens: playlist.itens }, { $set: { itens: items } });
  }
  res.redirect(`/playlists/${playlist._id}`);
});

router.post('/playlists/:id/delete', requireLogin, async (req, res) => {
  const playlist = await loadOwnPlaylist(req, res);
  if (!playlist) return;

  // itens e salvamentos estão dentro do documento, então some tudo junto
  await col('playlists').deleteOne({ _id: playlist._id });
  setFlash(req, 'success', 'Playlist excluída.');
  res.redirect('/playlists');
});

router.post('/playlists/:id/save', requireLogin, async (req, res) => {
  const id = Number(req.params.id);
  const userId = req.session.user.id;

  if (req.body.action === 'unsave') {
    await col('playlists').updateOne({ _id: id }, { $pull: { salvos_por: { usuario_id: userId } } });
  } else {
    // não dá pra salvar a própria playlist nem salvar duas vezes
    await col('playlists').updateOne(
      { _id: id, 'dono._id': { $ne: userId }, 'salvos_por.usuario_id': { $ne: userId } },
      { $push: { salvos_por: { usuario_id: userId, data_salva: today() } } }
    );
  }
  res.redirect(`/playlists/${id}`);
});

module.exports = router;
