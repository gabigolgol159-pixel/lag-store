'use strict';
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v == null ? '' : v)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const brl = (cents) => (Number(cents) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const fmtDate = (iso) => new Date(iso).toLocaleDateString('pt-BR');

let user = null;
let listings = [];
let savedIds = new Set();
let cart = JSON.parse(localStorage.getItem('lag_cart') || '[]');
let gameFilter = '';

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(t._h); t._h = setTimeout(() => { t.hidden = true; }, 3400);
}
async function api(path, opts = {}) {
  const r = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin', ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'Algo deu errado. Tenta de novo.');
  return data;
}
function saveCart() {
  localStorage.setItem('lag_cart', JSON.stringify(cart));
  $('#cart-count').textContent = cart.length ? '(' + cart.length + ')' : '';
}
function openModal(html) { $('#modal-body').innerHTML = html; $('#modal-backdrop').hidden = false; }
function closeModal() { $('#modal-backdrop').hidden = true; }
$('#modal-close').onclick = closeModal;
$('#modal-backdrop').addEventListener('click', (e) => { if (e.target.id === 'modal-backdrop') closeModal(); });

async function loadMe() {
  try { user = (await api('/api/auth/me')).user; } catch { user = null; }
  $('#btn-account').textContent = user ? user.name.split(' ')[0] : 'Entrar';
  if (user) {
    try {
      const favs = await api('/api/favorites');
      savedIds = new Set(favs.listings.map((l) => l.id));
    } catch { savedIds = new Set(); }
  } else savedIds = new Set();
  $('#saved-count').textContent = savedIds.size ? '(' + savedIds.size + ')' : '';
}

async function loadListings() {
  const params = new URLSearchParams({
    q: $('#search').value.trim(), game: gameFilter,
    category: $('#category').value, sort: $('#sort').value,
  });
  const data = await api('/api/listings?' + params);
  listings = data.listings;
  $('#total-label').textContent = data.total + (data.total === 1 ? ' anuncio' : ' anuncios');
  $('#empty').hidden = listings.length > 0;
  $('#grid').innerHTML = listings.map(cardHtml).join('');
  bindCards($('#grid'));
}
function cardHtml(l) {
  const off = l.old_price_cents && l.old_price_cents > l.price_cents
    ? Math.round(100 - (l.price_cents / l.old_price_cents) * 100) : 0;
  return `<article class="card">
    <div class="thumb" aria-hidden="true">${esc(l.game === 'Free Fire' ? 'FF' : 'R')}</div>
    <div class="meta">${esc(l.game)} &bull; ${esc(l.category)}</div>
    <h3>${esc(l.title)}</h3>
    <div class="meta">Vendedor: ${esc(l.seller_name)} &bull; Pix ${esc(l.pix_masked)}</div>
    <div>${off ? `<span class="old">${brl(l.old_price_cents)}</span> <span class="off">-${off}%</span><br>` : ''}
    <span class="price">${brl(l.price_cents)}</span></div>
    <div class="saved-badge">Salvo na loja &bull; ${fmtDate(l.created_at)}${l.sold_out ? ' &bull; <strong>ESGOTADO</strong>' : ''}</div>
    <div class="card-actions">
      <button class="ghost" data-save="${l.id}" type="button" title="Salvar para depois">${savedIds.has(l.id) ? '&#9829;' : '&#9825;'}</button>
      <button class="ghost" data-detail="${l.id}" type="button">Detalhes</button>
      <button class="primary" data-buy="${l.id}" type="button" ${l.sold_out ? 'disabled' : ''}>Comprar</button>
    </div>
  </article>`;
}
function bindCards(root) {
  root.querySelectorAll('[data-save]').forEach((b) => b.onclick = () => toggleSave(Number(b.dataset.save)));
  root.querySelectorAll('[data-detail]').forEach((b) => b.onclick = () => showDetail(Number(b.dataset.detail)));
  root.querySelectorAll('[data-buy]').forEach((b) => b.onclick = () => { addToCart(Number(b.dataset.buy)); showCart(); });
}
async function toggleSave(id) {
  if (!user) return showAuth('login', 'Faz login para salvar anuncios para depois.');
  try {
    const r = await api('/api/favorites/' + id, { method: 'POST' });
    if (r.saved) savedIds.add(id); else savedIds.delete(id);
    toast(r.saved ? 'Salvo! Fica na sua conta para comprar depois.' : 'Tirei dos salvos.');
    await loadMe(); await loadListings();
  } catch (e) { toast(e.message); }
}
function addToCart(id) {
  if (!cart.includes(id)) cart.push(id);
  saveCart(); toast('Coloquei no carrinho.');
}
function showDetail(id) {
  const l = listings.find((x) => x.id === id);
  if (!l) return;
  openModal(`<h2>${esc(l.title)}</h2>
    <p class="meta">${esc(l.game)} &bull; ${esc(l.category)} &bull; Vendedor: ${esc(l.seller_name)}</p>
    <p>${esc(l.description || 'Sem descricao.')}</p>
    <p><span class="price">${brl(l.price_cents)}</span></p>
    <p class="saved-badge">Salvo na loja &bull; publicado em ${fmtDate(l.created_at)} &bull; Estoque: ${esc(l.stock)}</p>
    <p class="small">A chave Pix do vendedor (${esc(l.pix_masked)}) so aparece inteira no checkout, para comprador logado.</p>
    <div class="row">
      <button class="ghost" id="d-save" type="button">${savedIds.has(l.id) ? '&#9829; Salvo' : '&#9825; Salvar para depois'}</button>
      <button class="primary" id="d-buy" type="button" ${l.sold_out ? 'disabled' : ''}>${l.sold_out ? 'Esgotado' : 'Comprar agora'}</button>
    </div>`);
  $('#d-save').onclick = async () => { await toggleSave(l.id); closeModal(); };
  const buy = $('#d-buy'); if (buy) buy.onclick = () => { addToCart(l.id); showCart(); };
}

/* conta */
function showAuth(mode = 'login', note = '') {
  const isLogin = mode === 'login';
  openModal(`<h2>${isLogin ? 'Entrar' : 'Criar conta'}</h2>
    ${note ? `<p class="warn">${esc(note)}</p>` : ''}
    <form id="auth-form">
      ${isLogin ? '' : '<label>Nome ou nick<input name="name" required maxlength="60" autocomplete="name"></label>'}
      <label>E-mail<input name="email" type="email" required maxlength="120" autocomplete="email"></label>
      <label>Senha<input name="password" type="password" required minlength="6" autocomplete="${isLogin ? 'current-password' : 'new-password'}"></label>
      ${isLogin ? '' : '<label>WhatsApp ou Discord (opcional)<input name="contact" maxlength="80"></label>'}
      <p><button class="primary big" type="submit" style="width:100%">${isLogin ? 'Entrar' : 'Criar conta'}</button></p>
    </form>
    <p class="small">${isLogin ? 'Ainda nao tem conta?' : 'Ja tem conta?'}
      <a href="#" id="auth-switch">${isLogin ? 'Criar conta' : 'Entrar'}</a></p>
    <p class="small">Nunca usa a mesma senha do Roblox/Free Fire aqui.</p>`);
  $('#auth-switch').onclick = (e) => { e.preventDefault(); showAuth(isLogin ? 'register' : 'login', note); };
  $('#auth-form').onsubmit = async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    try {
      const r = await api('/api/auth/' + (isLogin ? 'login' : 'register'), { method: 'POST', body: fd });
      user = r.user; await loadMe(); await loadListings();
      toast('Oi, ' + user.name.split(' ')[0] + '!');
      showAccount();
    } catch (err) { toast(err.message); }
  };
}
async function showAccount() {
  if (!user) return showAuth('login');
  let orders = [], myListings = [], favs = [];
  try {
    orders = (await api('/api/my/orders')).orders;
    myListings = (await api('/api/my/listings')).listings;
    favs = (await api('/api/favorites')).listings;
  } catch (e) { toast(e.message); }
  openModal(`<h2>Minha conta</h2>
    <p><strong>${esc(user.name)}</strong><br><span class="small">${esc(user.email)} ${user.verified ? '&bull; verificado para anunciar' : ''}</span></p>
    <h3>Minhas compras (${orders.length})</h3>
    ${orders.length ? orders.map((o) => `<div class="order">
      <div class="row"><strong>Pedido #${o.id}</strong><span>${esc(o.status)}</span></div>
      <div class="small">${fmtDate(o.created_at)} &bull; velocidade: ${esc(o.speed)}${o.speed_fee_cents ? ' (+' + brl(o.speed_fee_cents) + ')' : ''}</div>
      ${o.items.map((i) => `<div>${esc(i.title)} — ${brl(i.price_cents)}<br>
        <span class="small">Pix do vendedor:</span> <code>${esc(i.pix_key || 'indisponivel')}</code>
        ${i.pix_key ? `<button class="ghost" data-copy="${esc(i.pix_key)}" type="button">Copiar</button>` : ''}</div>`).join('')}
      <div class="total">Total: ${brl(o.total_cents)}</div></div>`).join('')
      : '<p class="small">Nenhuma compra ainda.</p>'}
    <h3>Meus anuncios (${myListings.length})</h3>
    ${myListings.length ? myListings.map((l) => `<div class="order"><strong>${esc(l.title)}</strong> — ${brl(l.price_cents)}
      <div class="small">Salvo na loja &bull; ${fmtDate(l.created_at)} &bull; estoque ${esc(l.stock)}</div>
      <button class="ghost" data-del="${l.id}" type="button">Excluir anuncio</button></div>`).join('')
      : '<p class="small">Nenhum anuncio seu ainda.</p>'}
    <h3>Salvos para depois (${favs.length})</h3>
    ${favs.length ? favs.map((l) => `<div class="order"><strong>${esc(l.title)}</strong> — ${brl(l.price_cents)}
      <button class="primary" data-buy-saved="${l.id}" type="button">Comprar</button></div>`).join('')
      : '<p class="small">Nada salvo ainda. Toca no coracao de um anuncio.</p>'}
    <p><button class="ghost" id="btn-logout" type="button">Sair da conta</button></p>`);
  document.querySelectorAll('[data-copy]').forEach((b) => b.onclick = () => copyText(b.dataset.copy));
  document.querySelectorAll('[data-buy-saved]').forEach((b) => b.onclick = () => { addToCart(Number(b.dataset.buySaved)); showCart(); });
  document.querySelectorAll('[data-del]').forEach((b) => b.onclick = async () => {
    if (!confirm('Excluir este anuncio da vitrine?')) return;
    try { await api('/api/listings/' + b.dataset.del, { method: 'DELETE' }); toast('Anuncio excluido.'); await loadListings(); showAccount(); }
    catch (e) { toast(e.message); }
  });
  $('#btn-logout').onclick = async () => {
    await api('/api/auth/logout', { method: 'POST' });
    user = null; await loadMe(); await loadListings(); closeModal(); toast('Voce saiu da conta.');
  };
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast('Chave Pix copiada!'); }
  catch { toast('Copia manualmente: ' + text); }
}

/* anunciar: verificacao primeiro, depois formulario com Pix obrigatorio */
async function showAnnounce() {
  if (!user) return showAuth('register', 'Cria sua conta primeiro para anunciar.');
  if (!user.verified) return showVerify();
  showListingForm();
}
function showVerify() {
  openModal(`<h2>Verificacao para anunciar</h2>
    <p class="small">Confirma seu e-mail e contato antes de publicar. Assim quem compra sabe falar com voce.</p>
    <form id="verify-form">
      <label>E-mail da conta<input name="email" type="email" required value="${esc(user.email)}"></label>
      <label>WhatsApp ou Discord<input name="contact" maxlength="80" value="${esc(user.contact || '')}" placeholder="Ex.: discord: seunick"></label>
      <p><button class="primary big" type="submit" style="width:100%">Enviar codigo</button></p>
    </form>
    <div id="verify-code-box"></div>`);
  $('#verify-form').onsubmit = async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    try {
      const r = await api('/api/verify/start', { method: 'POST', body: fd });
      $('#verify-code-box').innerHTML = `
        <p class="warn">${esc(r.message)}${r.demoCode ? '<br><strong>Codigo de demonstracao: ' + esc(r.demoCode) + '</strong>' : ''}</p>
        <form id="code-form">
          <label>Codigo de 6 numeros<input name="code" inputmode="numeric" required maxlength="6" placeholder="000000"></label>
          <p><button class="primary big" type="submit" style="width:100%">Confirmar verificacao</button></p>
        </form>`;
      $('#code-form').onsubmit = async (ev) => {
        ev.preventDefault();
        try {
          const rr = await api('/api/verify/confirm', { method: 'POST', body: Object.fromEntries(new FormData(ev.target)) });
          user = rr.user; toast('Verificado! Agora pode anunciar.');
          showListingForm();
        } catch (err) { toast(err.message); }
      };
    } catch (err) { toast(err.message); }
  };
}
function showListingForm() {
  openModal(`<h2>Anunciar na [LAG] STORE</h2>
    <form id="listing-form">
      <label>Titulo<input name="title" required maxlength="90" placeholder="Ex.: Conta VBL com Ronin"></label>
      <label>Jogo<select name="game"><option>Roblox</option><option>Free Fire</option></select></label>
      <label>Categoria<select name="category"><option>Contas</option><option>Itens/Skins</option><option>Moedas</option><option>Gamepasses</option><option>Servicos</option></select></label>
      <label>Descricao<textarea name="description" rows="3" maxlength="800" placeholder="Conta o que tem, sem colocar senha aqui!"></textarea></label>
      <label>Preco (R$)<input name="price" type="number" step="0.01" min="0.01" required placeholder="24.90"></label>
      <label>Preco antigo (opcional, R$)<input name="oldPrice" type="number" step="0.01" min="0" placeholder="49.90"></label>
      <label>Estoque<input name="stock" type="number" min="1" max="999" value="1"></label>
      <label>Sua chave Pix (obrigatoria para vender)<input name="pixKey" required maxlength="120" placeholder="E-mail, telefone, CPF ou chave aleatoria"></label>
      <p class="warn">A chave Pix so aparece para o comprador logado na hora de pagar, direto na sua conta.
      A loja nao processa o pagamento. Nunca coloque senha da conta do jogo no anuncio.</p>
      <p><button class="primary big" type="submit" style="width:100%">Publicar anuncio</button></p>
    </form>`);
  $('#listing-form').onsubmit = async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    try {
      await api('/api/listings', { method: 'POST', body: fd });
      closeModal(); await loadListings();
      toast('Anuncio publicado e salvo na loja!');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) { toast(err.message); }
  };
}

/* carrinho + checkout */
async function showCart() {
  const items = cart.map((id) => listings.find((l) => l.id === id)).filter(Boolean);
  if (items.length !== cart.length) { // anuncio sumiu/esgotou da lista atual: recarrega
    await loadListings();
    return showCartFresh();
  }
  renderCart(items);
}
async function showCartFresh() {
  renderCart(cart.map((id) => listings.find((l) => l.id === id)).filter(Boolean));
}
function renderCart(items) {
  cart = items.map((l) => l.id); saveCart();
  const subtotal = items.reduce((s, l) => s + Number(l.price_cents), 0);
  openModal(`<h2>Carrinho</h2>
    ${items.length ? items.map((l) => `<div class="cart-item"><div class="row">
      <span><strong>${esc(l.title)}</strong><br><span class="small">${esc(l.game)} &bull; ${esc(l.seller_name)}</span></span>
      <span>${brl(l.price_cents)} <button class="ghost" data-remove="${l.id}" type="button">Tirar</button></span>
    </div></div>`).join('') : '<p class="small">Carrinho vazio. Escolhe um anuncio na vitrine.</p>'}
    ${items.length ? `
    <h3>Velocidade do pedido</h3>
    <div class="speed" id="speed-box">
      <label><input type="radio" name="speed" value="none" checked> Normal — gratis</label>
      <label><input type="radio" name="speed" value="rapido"> Pedido rapido — +R$ 0,50</label>
      <label><input type="radio" name="speed" value="prioritario"> Pedido prioritario — +R$ 0,90</label>
    </div>
    <p class="total" id="cart-total">Total: ${brl(subtotal)}</p>
    <p><button class="primary big" id="btn-checkout" type="button" style="width:100%">
      ${user ? 'Fazer pagamento' : 'Entrar para pagar'}</button></p>` : ''}`);
  document.querySelectorAll('[data-remove]').forEach((b) => b.onclick = () => {
    cart = cart.filter((id) => id !== Number(b.dataset.remove)); saveCart(); showCart();
  });
  const fees = { none: 0, rapido: 50, prioritario: 90 };
  document.querySelectorAll('input[name=speed]').forEach((r) => r.onchange = () => {
    $('#cart-total').textContent = 'Total: ' + brl(subtotal + fees[r.value]);
  });
  const btn = $('#btn-checkout');
  if (btn) btn.onclick = async () => {
    if (!user) return showAuth('login', 'Faz login para pagar e ver suas compras depois.');
    const speed = document.querySelector('input[name=speed]:checked').value;
    try {
      const r = await api('/api/orders', { method: 'POST', body: { listingIds: cart, speed } });
      cart = []; saveCart(); await loadListings();
      openModal(`<h2>Pedido #${r.order.id} criado</h2>
        <p class="warn">${esc(r.warning)}</p>
        <p>Paga direto na conta do vendedor:</p>
        ${r.payment.map((p) => `<div class="pix-box"><strong>${esc(p.title)}</strong> — ${brl(p.price_cents)}<br>
          Chave Pix: <code>${esc(p.pixKey)}</code>
          <button class="ghost" data-copy="${esc(p.pixKey)}" type="button">Copiar Pix</button></div>`).join('')}
        ${r.order.speed_fee_cents ? `<p class="small">Velocidade ${esc(r.order.speed)}: +${brl(r.order.speed_fee_cents)} (combine com o vendedor como pagar essa diferenca).</p>` : ''}
        <p class="total">Total do pedido: ${brl(r.order.total_cents)}</p>
        <p class="small">Status: ${esc(r.order.status)}. O pedido fica salvo em Minha conta &rarr; Minhas compras.</p>
        <p><button class="primary big" id="go-orders" type="button" style="width:100%">Ver minhas compras</button></p>`);
      document.querySelectorAll('[data-copy]').forEach((b) => b.onclick = () => copyText(b.dataset.copy));
      $('#go-orders').onclick = showAccount;
    } catch (e) { toast(e.message); }
  };
}

/* suporte (assistente de perguntas frequentes, na pagina) */
const FAQ = [
  [/anunciar|vender|publicar/, 'Para anunciar: cria sua conta, toca em Anunciar, faz a verificacao com e-mail e contato, preenche o anuncio e adiciona sua chave Pix (obrigatoria para vender). O anuncio fica salvo no servidor e continua na vitrine mesmo depois de sair e voltar.'],
  [/pix|pagar|pagamento/, 'No checkout aparece a chave Pix do vendedor para voce copiar e pagar direto na conta dele. A loja nao processa o pagamento. Antes de pagar, confere o nome de quem vai receber e combina a entrega com o vendedor.'],
  [/salv|favorit/, 'Toca no coracao de um anuncio para salvar. Os salvos ficam ligados a sua conta, em Conta -> Salvos para depois, mesmo se voce sair e voltar outro dia.'],
  [/rapido|prioritario|velocidade/, 'No carrinho voce escolhe: normal gratis, pedido rapido +R$ 0,50 ou pedido prioritario +R$ 0,90. Tambem pode escolher nenhum (normal).'],
  [/login|conta|compra/, 'Com login voce ve Minhas compras, seus anuncios e seus salvos. Sem login da para olhar a vitrine, mas para comprar, salvar e anunciar precisa entrar.'],
  [/golpe|segur|senha|roub/, 'Para nao cair em golpe: nunca compartilhe senha, desconfie de preco bom demais, confere o nome no Pix antes de pagar e guarda prints da conversa. Vender/comprar contas pode ir contra as regras do jogo e a conta pode ser banida.'],
  [/instalar|aplicativo|app/, 'Desce ate a parte de baixo da pagina e toca em Instalar aplicativo. No Android pelo Chrome tambem da pelo menu (tres pontinhos) -> Instalar aplicativo.'],
  [/roblox|free fire|jogo/, 'A [LAG] STORE e so Roblox e Free Fire. Usa os filtros no topo da vitrine para separar.'],
];
function supportAnswer(q) {
  const text = q.toLowerCase();
  for (const [re, ans] of FAQ) if (re.test(text)) return ans;
  return 'Posso ajudar com: anunciar, Pix, salvos, login/compras, pedido rapido/prioritario, instalar o aplicativo e seguranca. Pergunta de outro jeito que eu tento de novo.';
}
function askSupport(q) {
  if (!q.trim()) return;
  const log = $('#support-log');
  log.insertAdjacentHTML('beforeend',
    `<div class="msg me">${esc(q)}</div><div class="msg">${esc(supportAnswer(q))}</div>`);
  log.lastElementChild.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
$('#support-form').onsubmit = (e) => { e.preventDefault(); askSupport($('#support-input').value); $('#support-input').value = ''; };
document.querySelectorAll('.faq button').forEach((b) => b.onclick = () => askSupport(b.dataset.q));

/* navegacao */
$('#btn-announce').onclick = showAnnounce;
$('#btn-announce-cover').onclick = showAnnounce;
$('#btn-cart').onclick = showCart;
$('#btn-account').onclick = () => user ? showAccount() : showAuth('login');
$('#btn-saved').onclick = async () => {
  if (!user) return showAuth('login', 'Faz login para ver seus salvos.');
  showAccount();
};
$('#btn-support').onclick = () => $('#support').scrollIntoView({ behavior: 'smooth' });
document.querySelectorAll('.tabbar button').forEach((b) => b.onclick = () => {
  const tab = b.dataset.tab;
  if (tab === 'home') window.scrollTo({ top: 0, behavior: 'smooth' });
  if (tab === 'announce') showAnnounce();
  if (tab === 'cart') showCart();
  if (tab === 'account') user ? showAccount() : showAuth('login');
  if (tab === 'saved') user ? showAccount() : showAuth('login', 'Faz login para ver seus salvos.');
});
document.querySelectorAll('#game-filters .chip').forEach((chip) => chip.onclick = () => {
  document.querySelectorAll('#game-filters .chip').forEach((c) => c.classList.remove('active'));
  chip.classList.add('active');
  gameFilter = chip.dataset.game;
  loadListings().catch((e) => toast(e.message));
});
let searchTimer;
$('#search').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(loadListings, 250); });
$('#category').onchange = loadListings;
$('#sort').onchange = loadListings;

/* instalar aplicativo (botao so na parte de baixo) */
let installPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; });
window.addEventListener('appinstalled', () => {
  $('#install-text').textContent = 'Aplicativo instalado! Abre pelo icone na tela inicial.';
  $('#btn-install').textContent = 'Aplicativo instalado';
});
if (window.matchMedia('(display-mode: standalone)').matches) {
  $('#install-text').textContent = 'Voce ja esta usando o aplicativo instalado.';
  $('#btn-install').textContent = 'Aplicativo instalado';
}
$('#btn-install').onclick = async () => {
  if (installPrompt) {
    installPrompt.prompt();
    await installPrompt.userChoice.catch(() => {});
    installPrompt = null;
  } else {
    $('#install-steps').hidden = false;
    $('#install-steps').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
};
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

saveCart();
loadMe().then(loadListings).catch((e) => toast(e.message));
