// Estrutura das coleções no MongoDB: validadores ($jsonSchema) e índices.
// Usado pelo script de migração (db/migrate.js) e pelo db:init.

const level = { enum: ['iniciante', 'intermediario', 'avancado'] };
const number = { bsonType: ['int', 'long', 'double', 'decimal'] };
const intId = { bsonType: ['int', 'long'] };
const optionalDate = { bsonType: ['date', 'null'] };
const optionalInt = { bsonType: ['int', 'long', 'null'] };

// referência resumida para um artista (nome copiado para evitar $lookup)
const artistRef = {
  bsonType: 'object',
  required: ['_id', 'nome_artistico', 'papel_artista'],
  properties: {
    _id: intId,
    nome_artistico: { bsonType: 'string' },
    papel_artista: { bsonType: 'string' },
  },
};

const collections = {
  usuarios: {
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: ['_id', 'cpf', 'email', 'nome', 'senha', 'nivel_experiencia', 'seguindo'],
        properties: {
          _id: intId,
          cpf: { bsonType: 'string', pattern: '^[0-9]{11}$' },
          email: { bsonType: 'string', maxLength: 60 },
          nome: { bsonType: 'string', maxLength: 100 },
          senha: { bsonType: 'string' },
          data_nascimento: optionalDate,
          nivel_experiencia: level,
          // relacionamento Segue (N:N) embutido: ids de quem este usuário segue
          seguindo: { bsonType: 'array', items: intId },
        },
      },
    },
    indexes: [
      { key: { email: 1 }, unique: true },
      { key: { cpf: 1 }, unique: true },
      { key: { seguindo: 1 } },
    ],
  },

  artistas: {
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: ['_id', 'nome_artistico', 'data_criacao'],
        properties: {
          _id: intId,
          nome_artistico: { bsonType: 'string', maxLength: 60 },
          data_criacao: { bsonType: 'date' },
          biografia: { bsonType: ['string', 'null'] },
        },
      },
    },
    indexes: [{ key: { nome_artistico: 1, data_criacao: 1 }, unique: true }],
  },

  albuns: {
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: ['_id', 'titulo', 'data_lancamento', 'artistas', 'musicas'],
        properties: {
          _id: intId,
          titulo: { bsonType: 'string', maxLength: 60 },
          data_lancamento: { bsonType: 'date' },
          duracao: optionalInt,
          // relacionamento Lança (Artista x Álbum)
          artistas: {
            bsonType: 'array',
            items: { ...artistRef, properties: { ...artistRef.properties, papel_artista: { enum: ['principal', 'participacao'] } } },
          },
          // Música é entidade fraca de Álbum, então fica dentro dele
          musicas: {
            bsonType: 'array',
            items: {
              bsonType: 'object',
              required: ['_id', 'numero_faixa', 'titulo', 'artistas'],
              properties: {
                _id: intId,
                numero_faixa: { bsonType: ['int', 'long'], minimum: 1 },
                titulo: { bsonType: 'string', maxLength: 60 },
                duracao: optionalInt,
                // relacionamento Interpretada por (Artista x Música)
                artistas: {
                  bsonType: 'array',
                  items: {
                    ...artistRef,
                    properties: { ...artistRef.properties, papel_artista: { enum: ['interprete', 'compositor', 'participacao'] } },
                  },
                },
              },
            },
          },
        },
      },
    },
    indexes: [
      { key: { titulo: 1, data_lancamento: 1 }, unique: true },
      // álbum sem música cadastrada não entra no índice (senão dois álbuns vazios colidiriam)
      { key: { 'musicas._id': 1 }, unique: true, partialFilterExpression: { 'musicas._id': { $exists: true } } },
      { key: { 'artistas._id': 1 } },
      { key: { 'musicas.artistas._id': 1 } },
    ],
  },

  backingtracks: {
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: ['_id', 'nome', 'valor', 'data_criacao', 'criador', 'musica', 'stems', 'vendas', 'receita'],
        properties: {
          _id: intId,
          nome: { bsonType: 'string', maxLength: 60 },
          valor: { ...number, minimum: 0 },
          data_criacao: { bsonType: 'date' },
          duracao: optionalInt,
          // relacionamento Publica: referência ao usuário com os campos que as telas mostram
          criador: {
            bsonType: 'object',
            required: ['_id', 'nome', 'nivel_experiencia'],
            properties: { _id: intId, nome: { bsonType: 'string' }, nivel_experiencia: level },
          },
          // relacionamento Interpreta: cópia dos dados da música/álbum/artistas
          musica: {
            bsonType: 'object',
            required: ['_id', 'titulo', 'album', 'artistas'],
            properties: {
              _id: intId,
              titulo: { bsonType: 'string' },
              duracao: optionalInt,
              album: {
                bsonType: 'object',
                required: ['_id', 'titulo'],
                properties: { _id: intId, titulo: { bsonType: 'string' } },
              },
              artistas: { bsonType: 'array', items: artistRef },
            },
          },
          // Track é entidade fraca de BackingTrack: os stems ficam dentro do documento
          stems: {
            bsonType: 'array',
            minItems: 1,
            items: {
              bsonType: 'object',
              required: ['nome_faixa'],
              properties: {
                nome_faixa: { bsonType: 'string', maxLength: 60 },
                instrumento: { bsonType: ['string', 'null'] },
                duracao: optionalInt,
              },
            },
          },
          // atributos calculados (padrão "computed"): só contam compras aprovadas
          vendas: { bsonType: ['int', 'long'], minimum: 0 },
          receita: { ...number, minimum: 0 },
        },
      },
    },
    indexes: [
      { key: { 'criador._id': 1, nome: 1, 'musica._id': 1 }, unique: true },
      { key: { 'musica._id': 1 } },
      { key: { 'musica.artistas._id': 1 } },
      { key: { 'stems.instrumento': 1 } },
      { key: { vendas: -1, data_criacao: -1 } },
    ],
  },

  // relacionamento Adquire: coleção própria porque cresce sem limite dos dois lados
  // (comprador e backing track) e é consultada pelos dois lados
  compras: {
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: ['comprador_id', 'backingtrack_id', 'criador_id', 'valor', 'metodo_pagamento', 'data_compra', 'status_pagamento'],
        properties: {
          comprador_id: intId,
          backingtrack_id: intId,
          criador_id: intId,
          valor: { ...number, minimum: 0 },
          metodo_pagamento: { enum: ['pix', 'cartao_credito', 'cartao_debito', 'boleto'] },
          data_compra: { bsonType: 'date' },
          status_pagamento: { enum: ['pendente', 'aprovado', 'recusado'] },
        },
      },
    },
    indexes: [
      { key: { comprador_id: 1, backingtrack_id: 1 }, unique: true },
      { key: { backingtrack_id: 1, status_pagamento: 1 } },
      { key: { criador_id: 1, status_pagamento: 1 } },
    ],
  },

  playlists: {
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: ['_id', 'nome', 'data_criacao', 'dono', 'itens', 'salvos_por'],
        properties: {
          _id: intId,
          nome: { bsonType: 'string', maxLength: 60 },
          data_criacao: { bsonType: 'date' },
          // relacionamento Cria
          dono: {
            bsonType: 'object',
            required: ['_id', 'nome'],
            properties: { _id: intId, nome: { bsonType: 'string' } },
          },
          // relacionamento Contém: ids dos backing tracks na ordem (posição = índice + 1)
          itens: { bsonType: 'array', uniqueItems: true, items: intId },
          // relacionamento Salva
          salvos_por: {
            bsonType: 'array',
            items: {
              bsonType: 'object',
              required: ['usuario_id', 'data_salva'],
              properties: { usuario_id: intId, data_salva: { bsonType: 'date' } },
            },
          },
        },
      },
    },
    indexes: [
      { key: { 'dono._id': 1, nome: 1 }, unique: true },
      { key: { itens: 1 } },
      { key: { 'salvos_por.usuario_id': 1 } },
    ],
  },

  // sequência dos ids inteiros (substitui o SERIAL do Postgres)
  counters: { validator: null, indexes: [] },
};

async function createCollections(db, { drop = false } = {}) {
  const existing = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name));

  for (const [name, spec] of Object.entries(collections)) {
    if (drop && existing.has(name)) {
      await db.collection(name).drop();
      existing.delete(name);
    }
    const options = spec.validator ? { validator: spec.validator, validationLevel: 'strict', validationAction: 'error' } : {};
    if (existing.has(name)) {
      if (spec.validator) await db.command({ collMod: name, ...options });
    } else {
      await db.createCollection(name, options);
    }
    for (const { key, ...opts } of spec.indexes) {
      await db.collection(name).createIndex(key, opts);
    }
  }
}

module.exports = { collections, createCollections };
