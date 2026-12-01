// Substitui a view v_catalog do Postgres. Como o documento do backing track já
// traz música, álbum, artistas, criador, stems, vendas e receita, não precisa
// de join: só "achata" o documento no formato que as telas já usavam.
const { col } = require('./db');

function toCatalogRow(bt) {
  const instruments = [...new Set(bt.stems.map((s) => s.instrumento).filter(Boolean))].sort();
  return {
    id: bt._id,
    nome: bt.nome,
    valor: bt.valor,
    data_criacao: bt.data_criacao,
    duracao: bt.duracao,
    musica_id: bt.musica._id,
    musica: bt.musica.titulo,
    album_id: bt.musica.album._id,
    album: bt.musica.album.titulo,
    criador_id: bt.criador._id,
    criador: bt.criador.nome,
    criador_nivel: bt.criador.nivel_experiencia,
    artistas: bt.musica.artistas.map((a) => a.nome_artistico).join(', ') || '-',
    artista_ids: bt.musica.artistas.map((a) => a._id),
    instrumentos: instruments,
    qtd_stems: bt.stems.length,
    vendas: bt.vendas,
    receita: bt.receita,
  };
}

// ordenação de texto como no Postgres (ignora maiúscula/acento)
const ptCollation = { locale: 'pt', strength: 1 };

async function findCatalog(filter = {}, { sort = { vendas: -1, data_criacao: -1 }, limit = 0 } = {}) {
  const docs = await col('backingtracks').find(filter).collation(ptCollation).sort(sort).limit(limit).toArray();
  return docs.map(toCatalogRow);
}

module.exports = { toCatalogRow, findCatalog, ptCollation };
