const express = require('express');
const { col } = require('../db');
const { ptCollation } = require('../catalog');

const router = express.Router();

router.get('/artists', async (req, res) => {
  const artists = await col('artistas')
    .aggregate(
      [
        // álbuns em que o artista aparece (relacionamento Lança, dentro do álbum)
        {
          $lookup: {
            from: 'albuns',
            localField: '_id',
            foreignField: 'artistas._id',
            pipeline: [{ $project: { _id: 1 } }],
            as: 'albs',
          },
        },
        // músicas que ele interpreta (Interpretada por, dentro de cada música do álbum)
        {
          $lookup: {
            from: 'albuns',
            localField: '_id',
            foreignField: 'musicas.artistas._id',
            let: { artistId: '$_id' },
            pipeline: [
              { $unwind: '$musicas' },
              { $match: { $expr: { $in: ['$$artistId', '$musicas.artistas._id'] } } },
              { $project: { _id: '$musicas._id' } },
            ],
            as: 'songs',
          },
        },
        {
          $lookup: {
            from: 'backingtracks',
            localField: '_id',
            foreignField: 'musica.artistas._id',
            pipeline: [{ $project: { _id: 1 } }],
            as: 'bts',
          },
        },
        {
          $project: {
            _id: 0,
            id: '$_id',
            nome_artistico: 1,
            biografia: 1,
            data_criacao: 1,
            albuns: { $size: '$albs' },
            musicas: { $size: '$songs' },
            backing_tracks: { $size: '$bts' },
          },
        },
        { $sort: { backing_tracks: -1, nome_artistico: 1 } },
      ],
      { collation: ptCollation }
    )
    .toArray();
  res.render('artists', { title: 'Artistas', artists });
});

router.get('/artists/:id', async (req, res, next) => {
  const id = Number(req.params.id);

  const doc = await col('artistas').findOne({ _id: id });
  if (!doc) return next();
  const artist = { id: doc._id, ...doc };

  const albums = (
    await col('albuns').find({ 'artistas._id': id }).sort({ data_lancamento: -1, _id: 1 }).toArray()
  ).map((al) => {
    const others = al.artistas.filter((a) => a._id !== id).map((a) => a.nome_artistico);
    return {
      id: al._id,
      titulo: al.titulo,
      data_lancamento: al.data_lancamento,
      duracao: al.duracao,
      papel_artista: al.artistas.find((a) => a._id === id).papel_artista,
      faixas: al.musicas.length,
      outros_artistas: others.length ? others.join(', ') : null,
    };
  });

  // músicas do artista, com quantos backing tracks existem e o menor preço
  const songs = await col('albuns')
    .aggregate([
      { $match: { 'musicas.artistas._id': id } },
      { $unwind: '$musicas' },
      { $match: { 'musicas.artistas._id': id } },
      {
        $lookup: {
          from: 'backingtracks',
          localField: 'musicas._id',
          foreignField: 'musica._id',
          pipeline: [{ $project: { valor: 1 } }],
          as: 'bts',
        },
      },
      {
        $project: {
          _id: 0,
          id: '$musicas._id',
          titulo: '$musicas.titulo',
          duracao: '$musicas.duracao',
          numero_faixa: '$musicas.numero_faixa',
          album: '$titulo',
          data_lancamento: 1,
          papel_artista: {
            $first: {
              $map: {
                input: { $filter: { input: '$musicas.artistas', cond: { $eq: ['$$this._id', id] } } },
                in: '$$this.papel_artista',
              },
            },
          },
          qtd_bt: { $size: '$bts' },
          menor_preco: { $min: '$bts.valor' },
        },
      },
      { $sort: { data_lancamento: 1, numero_faixa: 1 } },
    ])
    .toArray();

  // instrumentos mais usados nos backing tracks das músicas desse artista
  const instruments = await col('backingtracks')
    .aggregate([
      { $match: { 'musica.artistas._id': id } },
      { $unwind: '$stems' },
      { $match: { 'stems.instrumento': { $ne: null } } },
      { $group: { _id: '$stems.instrumento', qtd: { $sum: 1 } } },
      { $project: { _id: 0, instrumento: '$_id', qtd: 1 } },
      { $sort: { qtd: -1, instrumento: 1 } },
      { $limit: 6 },
    ])
    .toArray();

  res.render('artist', {
    title: artist.nome_artistico,
    artist,
    albums,
    songs,
    instruments,
  });
});

module.exports = router;
