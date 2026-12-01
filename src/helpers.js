const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

function formatPrice(value) {
  return currency.format(Number(value || 0));
}

// duracao no banco esta sempre em segundos
function formatDuration(seconds) {
  const total = Number(seconds || 0);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}h${String(m).padStart(2, '0')}` : `${m}:${s}`;
}

// no Mongo as datas ficam como Date à meia-noite UTC; aqui vira 'YYYY-MM-DD'
function isoDate(value) {
  if (!value) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function formatDate(value) {
  if (!value) return '';
  const [y, m, d] = isoDate(value).split('-');
  return `${d}/${m}/${y}`;
}

function formatYear(value) {
  return isoDate(value).slice(0, 4);
}

// equivalente ao CURRENT_DATE: data de hoje no horário de Brasília, à meia-noite UTC
function today() {
  const local = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  return new Date(`${local}T00:00:00Z`);
}

// 'YYYY-MM-DD' do formulário -> Date (ou null se vier vazio/inválido)
function parseDate(text) {
  const value = String(text || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime()) || isoDate(date) !== value ? null : date;
}

// substitui o unaccent + ILIKE do Postgres: "baião" vira uma regex que
// aceita "baiao", "Baião", "BAIÃO"...
const accentGroups = {
  a: 'aáàâãä',
  e: 'eéèêë',
  i: 'iíìîï',
  o: 'oóòôõö',
  u: 'uúùûü',
  c: 'cç',
  n: 'nñ',
};

function accentInsensitiveRegex(text) {
  const base = String(text || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
  const pattern = [...base]
    .map((ch) => (accentGroups[ch] ? `[${accentGroups[ch]}]` : ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    .join('');
  return new RegExp(pattern, 'i');
}

const levelLabels = {
  iniciante: 'Iniciante',
  intermediario: 'Intermediário',
  avancado: 'Avançado',
};

const paymentLabels = {
  pix: 'Pix',
  cartao_credito: 'Cartão de crédito',
  cartao_debito: 'Cartão de débito',
  boleto: 'Boleto',
};

function initials(name) {
  return String(name || '?')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('');
}

// 12345678901 -> 123.456.789-01 (deixa como veio se nao tiver 11 digitos)
function formatCpf(value) {
  const digits = String(value || '').replace(/\D/g, '');
  if (digits.length !== 11) return digits;
  return digits.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
}

// mm:ss -> segundos (usado no formulario de publicar)
function parseDuration(text) {
  if (!text) return null;
  const match = String(text).trim().match(/^(\d{1,2}):([0-5]\d)$/);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

// aceita "19,90", "19.90" ou "19"; devolve null se nao for preco valido
function parsePrice(text) {
  const value = String(text || '').trim();
  if (!/^\d{1,3}([.,]\d{1,2})?$/.test(value)) return null;
  return Number(value.replace(',', '.'));
}

// no banco os instrumentos ficam sem acento e em minusculo (violao, percussao...)
const instrumentLabels = {
  baixo: 'baixo',
  bandolim: 'bandolim',
  bateria: 'bateria',
  berimbau: 'berimbau',
  cavaquinho: 'cavaquinho',
  charango: 'charango',
  clarinete: 'clarinete',
  contrabaixo: 'contrabaixo',
  cuica: 'cuíca',
  flauta: 'flauta',
  gaita: 'gaita',
  guitarra: 'guitarra',
  harpa: 'harpa',
  kora: 'kora',
  orgao: 'órgão',
  oud: 'oud',
  pandeiro: 'pandeiro',
  percussao: 'percussão',
  piano: 'piano',
  sanfona: 'sanfona',
  saxofone: 'saxofone',
  sintetizador: 'sintetizador',
  surdo: 'surdo',
  tamborim: 'tamborim',
  teclado: 'teclado',
  triangulo: 'triângulo',
  trombone: 'trombone',
  trompete: 'trompete',
  ukulele: 'ukulele',
  'viola caipira': 'viola caipira',
  'viola de arco': 'viola de arco',
  violao: 'violão',
  violino: 'violino',
  violoncelo: 'violoncelo',
  voz: 'voz',
  zabumba: 'zabumba',
};

// "  Violão " -> "violao"
function normalizeInstrument(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

module.exports = {
  formatPrice,
  isoDate,
  formatYear,
  today,
  parseDate,
  accentInsensitiveRegex,
  formatDuration,
  formatDate,
  levelLabels,
  paymentLabels,
  initials,
  formatCpf,
  parseDuration,
  parsePrice,
  instrumentLabels,
  normalizeInstrument,
};
