const { MongoClient } = require('mongodb');

const client = new MongoClient(process.env.MONGODB_URI || 'mongodb://localhost:27017/?directConnection=true', {
  maxPoolSize: 5,
});
let database = null;

async function connect() {
  await client.connect();
  database = client.db(process.env.MONGODB_DB || 'ensaio');
  return database;
}

// atalho para as coleções: db.col('usuarios')
function col(name) {
  if (!database) throw new Error('banco ainda não conectado');
  return database.collection(name);
}

// substitui o SERIAL: incrementa e devolve o próximo id inteiro da coleção
async function nextId(name, session) {
  const doc = await col('counters').findOneAndUpdate(
    { _id: name },
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: 'after', session }
  );
  return doc.seq;
}

// transação multi-documento (precisa de replica set, o Atlas já é)
async function withTransaction(fn) {
  const session = client.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

module.exports = { client, connect, col, nextId, withTransaction };
