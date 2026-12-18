'use strict';
/*
 * [LAG] STORE - servidor real (Express + banco de dados)
 *
 * Persistencia:
 *  - Se DATABASE_URL estiver definida  -> PostgreSQL (producao, ex.: Render/Railway)
 *  - Senao                             -> SQLite em arquivo (node:sqlite, sem instalar nada)
 *    O arquivo fica em DB_PATH ou DATA_DIR/lag-store.db e NAO expira:
 *    anuncio publicado continua la depois de reiniciar o servidor.
 *
 * Seguranca basica:
 *  - Senha guardada so como hash (scrypt + salt), nunca em texto puro.
 *  - Sessao por cookie HttpOnly; no banco fica so o hash do token.
 *  - Chave Pix do vendedor nunca vai na vitrine; so aparece (com copiar)
 *    para o comprador logado, na hora do checkout / nos pedidos dele.
 *  - Nada de senha ou chave Pix em log.
 *  - A loja NAO processa pagamento: o Pix vai direto para o vendedor.
 */
const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';
// Codigo de verificacao aparece na tela (demonstracao). Em producao de
// verdade, ligue um servico de e-mail e ponha DEMO_VERIFICATION=false.
const DEMO_VERIFICATION = process.env.DEMO_VERIFICATION !== 'false';
const SESSION_DAYS = 30;

const GAMES = ['Roblox', 'Free Fire'];
const CATEGORIES = ['Contas', 'Itens/Skins', 'Moedas', 'Gamepasses', 'Servicos'];
const SPEED_FEES = { none: 0, rapido: 50, prioritario: 90 }; // centavos

/* ------------------------------------------------------------------ banco */
let db; // { kind, run(sql,params)->{lastId}, get, all }
async function initDb() {
  if (process.env.DATABASE_URL) {
    const { Pool } = require('pg');
    const pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.PGSSL === 'false' ? false : { rejectUnauthorized: false },
    });
    const conv = (sql) => { let i = 0; return sql.replace(/\?/g, () => '$' + (++i)); };
    db = {
      kind: 'postgres',
      async run(sql, params = []) {
        // RETURNING id so nas tabelas que tem coluna id (sessions, verifications
        // e favorites nao tem; pedir id nelas quebra login/verificacao/salvos).
        const comId = /^\s*insert\s+into\s+(users|listings|orders|order_items)\b/i.test(sql);
        const r = await pool.query(conv(sql) + (comId ? ' RETURNING id' : ''), params);
        return { lastId: r.rows[0] ? r.rows[0].id : null };
      },
      async get(sql, params = []) { const r = await pool.query(conv(sql), params); return r.rows[0] || null; },
      async all(sql, params = []) { const r = await pool.query(conv(sql), params); return r.rows; },
    };
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
        pass_hash TEXT NOT NULL, salt TEXT NOT NULL, contact TEXT DEFAULT '',
        verified INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
        expires_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS verifications (
        user_id INTEGER PRIMARY KEY REFERENCES users(id),
        code_hash TEXT NOT NULL, expires_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS listings (
        id SERIAL PRIMARY KEY, seller_id INTEGER NOT NULL REFERENCES users(id),
        title TEXT NOT NULL, game TEXT NOT NULL, category TEXT NOT NULL,
        description TEXT DEFAULT '', price_cents INTEGER NOT NULL,
        old_price_cents INTEGER, stock INTEGER NOT NULL DEFAULT 1,
        pix_key TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS favorites (
        user_id INTEGER NOT NULL REFERENCES users(id),
        listing_id INTEGER NOT NULL REFERENCES listings(id),
        PRIMARY KEY (user_id, listing_id));
      CREATE TABLE IF NOT EXISTS orders (
        id SERIAL PRIMARY KEY, buyer_id INTEGER NOT NULL REFERENCES users(id),
        total_cents INTEGER NOT NULL, speed TEXT NOT NULL DEFAULT 'none',
        speed_fee_cents INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'Aguardando pagamento', created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS order_items (
        id SERIAL PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id),
        listing_id INTEGER, seller_id INTEGER, title TEXT NOT NULL,
        price_cents INTEGER NOT NULL);
    `);
  } else {
    const { DatabaseSync } = require('node:sqlite');
    const dataDir = process.env.DATA_DIR || path.join(__dirname, 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    const dbPath = process.env.DB_PATH || path.join(dataDir, 'lag-store.db');
    const sqlite = new DatabaseSync(dbPath);
    sqlite.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
    db = {
      kind: 'sqlite:' + dbPath,
      async run(sql, params = []) {
        const r = sqlite.prepare(sql).run(...params);
        return { lastId: Number(r.lastInsertRowid) };
      },
      async get(sql, params = []) { return sqlite.prepare(sql).get(...params) || null; },
      async all(sql, params = []) { return sqlite.prepare(sql).all(...params); },
    };
    sqlite.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
        pass_hash TEXT NOT NULL, salt TEXT NOT NULL, contact TEXT DEFAULT '',
        verified INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
        expires_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS verifications (
        user_id INTEGER PRIMARY KEY REFERENCES users(id),
        code_hash TEXT NOT NULL, expires_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS listings (
        id INTEGER PRIMARY KEY AUTOINCREMENT, seller_id INTEGER NOT NULL REFERENCES users(id),
        title TEXT NOT NULL, game TEXT NOT NULL, category TEXT NOT NULL,
        description TEXT DEFAULT '', price_cents INTEGER NOT NULL,
        old_price_cents INTEGER, stock INTEGER NOT NULL DEFAULT 1,
        pix_key TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS favorites (
        user_id INTEGER NOT NULL REFERENCES users(id),
        listing_id INTEGER NOT NULL REFERENCES listings(id),
        PRIMARY KEY (user_id, listing_id));
      CREATE TABLE IF NOT EXISTS orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT, buyer_id INTEGER NOT NULL REFERENCES users(id),
        total_cents INTEGER NOT NULL, speed TEXT NOT NULL DEFAULT 'none',
        speed_fee_cents INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'Aguardando pagamento', created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS order_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL REFERENCES orders(id),
        listing_id INTEGER, seller_id INTEGER, title TEXT NOT NULL,
        price_cents INTEGER NOT NULL);
    `);
  }
}

/* ----------------------------------------------------------------- helpers */
const nowIso = () => new Date().toISOString();
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 64).toString('hex');
}
function checkPassword(password, salt, expectedHex) {
  const got = Buffer.from(hashPassword(password, salt), 'hex');
  const exp = Buffer.from(expectedHex, 'hex');
  return got.length === exp.length && crypto.timingSafeEqual(got, exp);
}
const clean = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
const isEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
function maskPix(key) {
  const k = String(key || '');
  return k.length <= 4 ? '***' : '***' + k.slice(-4);
}
function publicListing(row) {
  if (!row) return null;
  const { pix_key, ...rest } = row; // Pix nunca vai para a vitrine
  return { ...rest, pix_masked: maskPix(pix_key), sold_out: Number(row.stock) <= 0 };
}

// rate-limit simples em memoria (por IP + rota), suficiente p/ comecar
const hits = new Map();
function rateLimit(max, windowMs) {
  return (req, res, next) => {
    const key = req.ip + '|' + req.path;
    const t = Date.now();
    const arr = (hits.get(key) || []).filter((x) => t - x < windowMs);
    arr.push(t); hits.set(key, arr);
    if (arr.length > max) return res.status(429).json({ error: 'Muitas tentativas. Espera um pouco e tenta de novo.' });
    next();
  };
}

async function currentUser(req) {
  const cookie = req.headers.cookie || '';
  const m = cookie.match(/(?:^|;\s*)lag_session=([A-Za-z0-9_-]+)/);
  if (!m) return null;
  const row = await db.get(
    'SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?',
    [sha256(m[1]), nowIso()]);
  return row || null;
}
async function requireUser(req, res, next) {
  req.user = await currentUser(req);
  if (!req.user) return res.status(401).json({ error: 'Faca login primeiro.' });
  next();
}
async function startSession(res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const exp = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  await db.run('INSERT INTO sessions (token_hash,user_id,expires_at) VALUES (?,?,?)',
    [sha256(token), userId, exp]);
  res.setHeader('Set-Cookie',
    `lag_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}` +
    (IS_PROD ? '; Secure' : ''));
}
const publicUser = (u) => u && ({ id: u.id, name: u.name, email: u.email, contact: u.contact, verified: !!Number(u.verified) });

/* --------------------------------------------------------------------- app */
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '64kb' }));
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});
app.use(express.static(path.join(__dirname, 'public'), {
  maxAge: 0,
  setHeaders(res, filePath) {
    // HTML/CSS/JS sempre conferem versao nova: correcao nao fica presa no celular.
    if (/\.(html|css|js|webmanifest)$/.test(filePath)) res.setHeader('Cache-Control', 'no-cache');
  },
}));

app.get('/api/health', (req, res) => res.json({ ok: true, db: db.kind.startsWith('sqlite') ? 'sqlite' : 'postgres' }));
app.get('/api/config', (req, res) => res.json({
  games: GAMES, categories: CATEGORIES, speedFees: SPEED_FEES, demoVerification: DEMO_VERIFICATION,
}));

/* contas */
app.post('/api/auth/register', rateLimit(10, 15 * 60e3), async (req, res) => {
  try {
    const name = clean(req.body.name, 60);
    const email = clean(req.body.email, 120).toLowerCase();
    const password = String(req.body.password || '');
    const contact = clean(req.body.contact, 80);
    if (name.length < 2) return res.status(400).json({ error: 'Coloca seu nome ou nick.' });
    if (!isEmail(email)) return res.status(400).json({ error: 'E-mail invalido.' });
    if (password.length < 6) return res.status(400).json({ error: 'Senha precisa ter pelo menos 6 caracteres.' });
    if (await db.get('SELECT id FROM users WHERE email=?', [email]))
      return res.status(409).json({ error: 'Ja existe conta com esse e-mail. Faz login.' });
    const salt = crypto.randomBytes(16).toString('hex');
    const r = await db.run(
      'INSERT INTO users (name,email,pass_hash,salt,contact,verified,created_at) VALUES (?,?,?,?,?,0,?)',
      [name, email, hashPassword(password, salt), salt, contact, nowIso()]);
    await startSession(res, r.lastId);
    res.status(201).json({ user: publicUser(await db.get('SELECT * FROM users WHERE id=?', [r.lastId])) });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erro no servidor.' }); }
});

app.post('/api/auth/login', rateLimit(20, 15 * 60e3), async (req, res) => {
  try {
    const email = clean(req.body.email, 120).toLowerCase();
    const user = await db.get('SELECT * FROM users WHERE email=?', [email]);
    if (!user || !checkPassword(req.body.password || '', user.salt, user.pass_hash))
      return res.status(401).json({ error: 'E-mail ou senha errados.' });
    await startSession(res, user.id);
    res.json({ user: publicUser(user) });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erro no servidor.' }); }
});

app.post('/api/auth/logout', async (req, res) => {
  const m = (req.headers.cookie || '').match(/(?:^|;\s*)lag_session=([A-Za-z0-9_-]+)/);
  if (m) await db.run('DELETE FROM sessions WHERE token_hash=?', [sha256(m[1])]);
  res.setHeader('Set-Cookie', 'lag_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
  res.json({ ok: true });
});

app.get('/api/auth/me', async (req, res) => res.json({ user: publicUser(await currentUser(req)) }));

/* verificacao antes de anunciar (demonstracao: codigo aparece na tela) */
app.post('/api/verify/start', requireUser, rateLimit(10, 15 * 60e3), async (req, res) => {
  const email = clean(req.body.email, 120).toLowerCase();
  const contact = clean(req.body.contact, 80);
  if (!isEmail(email)) return res.status(400).json({ error: 'Coloca um e-mail valido para verificacao.' });
  if (email !== req.user.email)
    return res.status(400).json({ error: 'Usa o mesmo e-mail da sua conta.' });
  if (contact) await db.run('UPDATE users SET contact=? WHERE id=?', [contact, req.user.id]);
  const code = String(crypto.randomInt(100000, 1000000));
  const exp = new Date(Date.now() + 10 * 60e3).toISOString();
  await db.run('DELETE FROM verifications WHERE user_id=?', [req.user.id]);
  await db.run('INSERT INTO verifications (user_id,code_hash,expires_at) VALUES (?,?,?)',
    [req.user.id, sha256(code + ':' + req.user.id), exp]);
  res.json({
    ok: true, demo: DEMO_VERIFICATION,
    message: DEMO_VERIFICATION
      ? 'Demonstracao: nenhum e-mail foi enviado de verdade. O codigo aparece aqui so para testar.'
      : 'Codigo enviado para o seu e-mail.',
    ...(DEMO_VERIFICATION ? { demoCode: code } : {}),
  });
});

app.post('/api/verify/confirm', requireUser, rateLimit(20, 15 * 60e3), async (req, res) => {
  const code = clean(req.body.code, 10);
  const row = await db.get('SELECT * FROM verifications WHERE user_id=? AND expires_at>?', [req.user.id, nowIso()]);
  if (!row || row.code_hash !== sha256(code + ':' + req.user.id))
    return res.status(400).json({ error: 'Codigo errado ou vencido. Pede outro.' });
  await db.run('UPDATE users SET verified=1 WHERE id=?', [req.user.id]);
  await db.run('DELETE FROM verifications WHERE user_id=?', [req.user.id]);
  res.json({ ok: true, user: publicUser(await db.get('SELECT * FROM users WHERE id=?', [req.user.id])) });
});

/* anuncios (salvos no banco, sem expiracao) */
app.get('/api/listings', async (req, res) => {
  const q = clean(req.query.q, 80).toLowerCase();
  const game = clean(req.query.game, 30);
  const category = clean(req.query.category, 40);
  const sort = clean(req.query.sort, 20);
  let rows = await db.all(
    `SELECT l.*, u.name AS seller_name FROM listings l JOIN users u ON u.id=l.seller_id
     WHERE l.active=1 ORDER BY l.id DESC`);
  if (game && GAMES.includes(game)) rows = rows.filter((r) => r.game === game);
  if (category && CATEGORIES.includes(category)) rows = rows.filter((r) => r.category === category);
  if (q) rows = rows.filter((r) =>
    (r.title + ' ' + r.description + ' ' + r.seller_name + ' ' + r.category).toLowerCase().includes(q));
  if (sort === 'price_asc') rows.sort((a, b) => a.price_cents - b.price_cents);
  if (sort === 'price_desc') rows.sort((a, b) => b.price_cents - a.price_cents);
  const counts = {};
  for (const g of GAMES) counts[g] = rows.filter((r) => r.game === g).length;
  res.json({ listings: rows.map(publicListing), counts, total: rows.length });
});

app.get('/api/listings/:id', async (req, res) => {
  const row = await db.get(
    `SELECT l.*, u.name AS seller_name FROM listings l JOIN users u ON u.id=l.seller_id
     WHERE l.id=? AND l.active=1`, [Number(req.params.id) || 0]);
  if (!row) return res.status(404).json({ error: 'Anuncio nao encontrado.' });
  res.json({ listing: publicListing(row) });
});

app.post('/api/listings', requireUser, rateLimit(30, 60 * 60e3), async (req, res) => {
  try {
    const fresh = await db.get('SELECT * FROM users WHERE id=?', [req.user.id]);
    if (!Number(fresh.verified))
      return res.status(403).json({ error: 'Faz a verificacao antes de anunciar.' });
    const title = clean(req.body.title, 90);
    const game = clean(req.body.game, 30);
    const category = clean(req.body.category, 40);
    const description = clean(req.body.description, 800);
    const pixKey = clean(req.body.pixKey, 120);
    const priceCents = Math.round(Number(req.body.price) * 100);
    const oldPriceCents = req.body.oldPrice ? Math.round(Number(req.body.oldPrice) * 100) : null;
    const stock = Math.max(1, Math.min(999, parseInt(req.body.stock, 10) || 1));
    if (title.length < 4) return res.status(400).json({ error: 'Titulo muito curto.' });
    if (!GAMES.includes(game)) return res.status(400).json({ error: 'Jogo invalido: so Roblox ou Free Fire.' });
    if (!CATEGORIES.includes(category)) return res.status(400).json({ error: 'Categoria invalida.' });
    if (!Number.isFinite(priceCents) || priceCents <= 0 || priceCents > 100000000)
      return res.status(400).json({ error: 'Preco invalido.' });
    if (pixKey.length < 5)
      return res.status(400).json({ error: 'Adiciona sua chave Pix para conseguir vender.' });
    const r = await db.run(
      `INSERT INTO listings (seller_id,title,game,category,description,price_cents,old_price_cents,stock,pix_key,active,created_at)
       VALUES (?,?,?,?,?,?,?,?,?,1,?)`,
      [req.user.id, title, game, category, description, priceCents, oldPriceCents, stock, pixKey, nowIso()]);
    const row = await db.get(
      `SELECT l.*, u.name AS seller_name FROM listings l JOIN users u ON u.id=l.seller_id WHERE l.id=?`, [r.lastId]);
    res.status(201).json({ listing: publicListing(row) });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erro no servidor.' }); }
});

app.delete('/api/listings/:id', requireUser, async (req, res) => {
  const row = await db.get('SELECT * FROM listings WHERE id=?', [Number(req.params.id) || 0]);
  if (!row) return res.status(404).json({ error: 'Anuncio nao encontrado.' });
  if (Number(row.seller_id) !== Number(req.user.id))
    return res.status(403).json({ error: 'So o vendedor pode excluir este anuncio.' });
  await db.run('UPDATE listings SET active=0 WHERE id=?', [row.id]);
  res.json({ ok: true });
});

app.get('/api/my/listings', requireUser, async (req, res) => {
  const rows = await db.all(
    `SELECT l.*, u.name AS seller_name FROM listings l JOIN users u ON u.id=l.seller_id
     WHERE l.seller_id=? AND l.active=1 ORDER BY l.id DESC`, [req.user.id]);
  res.json({ listings: rows.map(publicListing) });
});

/* salvos / favoritos (no servidor, ligados a conta) */
app.get('/api/favorites', requireUser, async (req, res) => {
  const rows = await db.all(
    `SELECT l.*, u.name AS seller_name FROM favorites f
     JOIN listings l ON l.id=f.listing_id JOIN users u ON u.id=l.seller_id
     WHERE f.user_id=? AND l.active=1 ORDER BY l.id DESC`, [req.user.id]);
  res.json({ listings: rows.map(publicListing) });
});
app.post('/api/favorites/:id', requireUser, async (req, res) => {
  const id = Number(req.params.id) || 0;
  const exists = await db.get('SELECT 1 AS x FROM favorites WHERE user_id=? AND listing_id=?', [req.user.id, id]);
  if (exists) {
    await db.run('DELETE FROM favorites WHERE user_id=? AND listing_id=?', [req.user.id, id]);
    return res.json({ saved: false });
  }
  if (!(await db.get('SELECT id FROM listings WHERE id=? AND active=1', [id])))
    return res.status(404).json({ error: 'Anuncio nao encontrado.' });
  await db.run('INSERT INTO favorites (user_id,listing_id) VALUES (?,?)', [req.user.id, id]);
  res.json({ saved: true });
});

/* pedidos / checkout: Pix do vendedor so aqui, para comprador logado */
app.post('/api/orders', requireUser, rateLimit(30, 60 * 60e3), async (req, res) => {
  try {
    const speed = Object.prototype.hasOwnProperty.call(SPEED_FEES, req.body.speed) ? req.body.speed : 'none';
    const ids = Array.isArray(req.body.listingIds)
      ? [...new Set(req.body.listingIds.map(Number).filter((n) => n > 0))].slice(0, 20) : [];
    if (!ids.length) return res.status(400).json({ error: 'Carrinho vazio.' });
    const items = [];
    for (const id of ids) {
      const row = await db.get('SELECT * FROM listings WHERE id=? AND active=1', [id]);
      if (!row) return res.status(404).json({ error: 'Um anuncio do carrinho nao existe mais.' });
      if (Number(row.stock) <= 0) return res.status(409).json({ error: `"${row.title}" esta esgotado.` });
      if (Number(row.seller_id) === Number(req.user.id))
        return res.status(400).json({ error: 'Voce nao pode comprar seu proprio anuncio.' });
      items.push(row);
    }
    const fee = SPEED_FEES[speed];
    const total = items.reduce((s, r) => s + Number(r.price_cents), 0) + fee;
    const r = await db.run(
      'INSERT INTO orders (buyer_id,total_cents,speed,speed_fee_cents,status,created_at) VALUES (?,?,?,?,?,?)',
      [req.user.id, total, speed, fee, 'Aguardando pagamento', nowIso()]);
    for (const row of items) {
      await db.run('INSERT INTO order_items (order_id,listing_id,seller_id,title,price_cents) VALUES (?,?,?,?,?)',
        [r.lastId, row.id, row.seller_id, row.title, row.price_cents]);
      await db.run('UPDATE listings SET stock=stock-1 WHERE id=? AND stock>0', [row.id]);
    }
    res.status(201).json({
      order: { id: r.lastId, total_cents: total, speed, speed_fee_cents: fee, status: 'Aguardando pagamento' },
      // Pagamento vai direto para a conta do vendedor. A loja nao processa Pix.
      payment: items.map((row) => ({
        listingId: row.id, title: row.title, price_cents: row.price_cents, pixKey: row.pix_key,
      })),
      warning: 'A loja nao processa o pagamento. Confira o nome de quem vai receber o Pix antes de pagar e nunca compartilhe senha.',
    });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erro no servidor.' }); }
});

app.get('/api/my/orders', requireUser, async (req, res) => {
  const orders = await db.all('SELECT * FROM orders WHERE buyer_id=? ORDER BY id DESC', [req.user.id]);
  const out = [];
  for (const o of orders) {
    const items = await db.all(
      `SELECT oi.title, oi.price_cents, l.pix_key FROM order_items oi
       LEFT JOIN listings l ON l.id=oi.listing_id WHERE oi.order_id=?`, [o.id]);
    out.push({ ...o, items });
  }
  res.json({ orders: out });
});

app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Nao encontrado.' });
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

initDb().then(() => {
  app.listen(PORT, () => {
    console.log(`[LAG] STORE no ar na porta ${PORT} | banco: ${db.kind.startsWith('sqlite') ? 'SQLite (arquivo persistente)' : 'PostgreSQL'}`);
  });
}).catch((e) => { console.error('Falha ao iniciar o banco:', e.message); process.exit(1); });
