const express = require('express');
const bcrypt = require('bcryptjs');
const { col, nextId } = require('../db');
const { setFlash } = require('../middleware');
const { parseDate } = require('../helpers');

const router = express.Router();

router.get('/login', (req, res) => {
  if (req.session.user) return res.redirect('/');
  res.render('login', { title: 'Entrar', email: '', error: null });
});

router.post('/login', async (req, res) => {
  const email = (req.body.email || '').trim().toLowerCase();
  const password = req.body.senha || '';

  const found = await col('usuarios').findOne({ email }, { projection: { nome: 1, senha: 1 } });

  if (!found || !(await bcrypt.compare(password, found.senha))) {
    return res.status(401).render('login', {
      title: 'Entrar',
      email,
      error: 'E-mail ou senha incorretos.',
    });
  }

  req.session.user = { id: found._id, nome: found.nome };
  const target = req.session.returnTo || '/';
  delete req.session.returnTo;
  res.redirect(target);
});

router.get('/register', (req, res) => {
  if (req.session.user) return res.redirect('/');
  res.render('register', { title: 'Criar conta', form: {}, error: null });
});

router.post('/register', async (req, res) => {
  const form = {
    nome: (req.body.nome || '').trim(),
    email: (req.body.email || '').trim().toLowerCase(),
    cpf: (req.body.cpf || '').replace(/\D/g, ''),
    data_nascimento: req.body.data_nascimento || null,
    nivel_experiencia: req.body.nivel_experiencia || 'iniciante',
  };
  const password = req.body.senha || '';

  const renderError = (error) =>
    res.status(400).render('register', { title: 'Criar conta', form, error });

  if (!form.nome || !form.email) return renderError('Preencha nome e e-mail.');
  if (form.cpf.length !== 11) return renderError('O CPF precisa ter 11 dígitos.');
  if (password.length < 6) return renderError('A senha precisa ter pelo menos 6 caracteres.');
  // o front já confere, mas sem JS o formulário passa direto
  if (password !== req.body.senha_confirmacao) return renderError('As senhas não conferem.');
  if (form.data_nascimento && !parseDate(form.data_nascimento)) return renderError('Data de nascimento inválida.');

  const hash = await bcrypt.hash(password, 10);

  try {
    const id = await nextId('usuarios');
    await col('usuarios').insertOne({
      _id: id,
      nome: form.nome,
      email: form.email,
      cpf: form.cpf,
      senha: hash,
      data_nascimento: parseDate(form.data_nascimento),
      nivel_experiencia: form.nivel_experiencia,
      seguindo: [],
    });
    req.session.user = { id, nome: form.nome };
    setFlash(req, 'success', `Bem-vindo(a), ${form.nome.split(' ')[0]}!`);
    res.redirect('/');
  } catch (err) {
    // 11000 = chave duplicada nos índices únicos (email ou cpf)
    if (err.code === 11000) {
      const field = err.keyPattern && err.keyPattern.cpf ? 'CPF' : 'e-mail';
      return renderError(`Já existe uma conta com esse ${field}.`);
    }
    // 121 = documento reprovado pelo validador $jsonSchema da coleção
    if (err.code === 121) return renderError('Algum campo está com valor inválido.');
    throw err;
  }
});

router.post('/logout', (req, res) => {
  req.session = null;
  res.redirect('/');
});

module.exports = router;
