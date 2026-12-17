// ================================================================
// Heritage Luxury Finds — shopping bag + order submission
// Orders are sent to a Google Apps Script web app (see _backend/).
// No payment is taken on the site: a PayPal invoice is emailed later.
// ================================================================
(function () {
  // Paste the Apps Script web-app URL here after deployment.
  var ORDER_ENDPOINT = '';
  var IG_HANDLE = 'heritage_luxury_finds';

  var KEY = 'hlf_cart_v1';
  var TIERS = [{ qty: 5, pct: 25 }, { qty: 3, pct: 15 }, { qty: 2, pct: 10 }];

  function load() {
    try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch (e) { return []; }
  }
  function save(cart) {
    try { localStorage.setItem(KEY, JSON.stringify(cart)); } catch (e) {}
    renderBadge();
    document.dispatchEvent(new CustomEvent('cart:change'));
  }
  function product(id) {
    return (window.PRODUCTS || []).find(function (p) { return p.id === id; });
  }
  function count(cart) {
    return (cart || load()).reduce(function (n, i) { return n + i.qty; }, 0);
  }
  function isTbd(p) { return p === null || p === undefined || p === '' || isNaN(Number(p)); }
  function fmtMoney(x, hasTbd) {
    if (isTbd(x)) return '???';
    if (hasTbd) return Number(x) > 0 ? '$' + Number(x).toFixed(2) + ' + ???' : '???';
    return '$' + Number(x).toFixed(2);
  }
  function lines(cart) {
    // Prices always come from the current catalog, never from storage.
    return (cart || load()).map(function (i) {
      var p = product(i.id);
      if (!p) return null;
      var tbd = isTbd(p.price);
      return { key: i.key, id: i.id, name: p.name, image: p.image, options: i.options,
               qty: i.qty, unitPrice: tbd ? null : Number(p.price), lineTotal: tbd ? null : Math.round(Number(p.price) * i.qty * 100) / 100 };
    }).filter(Boolean);
  }
  function totals(cart) {
    var ls = lines(cart);
    var hasTbd = ls.some(function (l) { return isTbd(l.unitPrice); });
    var sub = ls.reduce(function (s, l) { return s + (isTbd(l.lineTotal) ? 0 : l.lineTotal); }, 0);
    var n = ls.reduce(function (s, l) { return s + l.qty; }, 0);
    var tier = TIERS.find(function (t) { return n >= t.qty; });
    var pct = tier ? tier.pct : 0;
    var disc = Math.round(sub * pct) / 100;
    return { lines: ls, count: n, hasTbd: hasTbd, subtotal: round(sub), discountPct: pct, discount: disc, total: round(sub - disc) };
  }
  function round(x) { return Math.round(x * 100) / 100; }

  function add(id, options, qty) {
    var p = product(id);
    if (!p) return;
    var cart = load();
    var key = id + '|' + JSON.stringify(options || {});
    var ex = cart.find(function (i) { return i.key === key; });
    if (ex) ex.qty += qty || 1;
    else cart.push({ key: key, id: id, options: options || {}, qty: qty || 1 });
    save(cart);
    toast(p.name);
  }
  function setQty(key, qty) {
    var cart = load();
    var it = cart.find(function (i) { return i.key === key; });
    if (!it) return;
    if (qty <= 0) cart = cart.filter(function (i) { return i.key !== key; });
    else it.qty = qty;
    save(cart);
  }
  function clear() { save([]); }

  function renderBadge() {
    var n = count();
    document.querySelectorAll('.nav-cart-num').forEach(function (el) { el.textContent = '(' + n + ')'; });
  }

  var toastTimer;
  function toast(name) {
    var t = document.getElementById('cartToast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'cartToast';
      t.className = 'cart-toast';
      t.setAttribute('role', 'status');
      document.body.appendChild(t);
    }
    t.innerHTML = '<span>Added to your bag: <strong></strong></span><a href="cart.html">View bag &rarr;</a>';
    t.querySelector('strong').textContent = name;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, 3200);
  }

  function newOrderId() {
    var d = new Date();
    var ymd = String(d.getFullYear()).slice(2) + ('0' + (d.getMonth() + 1)).slice(-2) + ('0' + d.getDate()).slice(-2);
    var rnd = Math.random().toString(36).slice(2, 6).toUpperCase();
    return 'HLF-' + ymd + '-' + rnd;
  }

  function optionText(opts) {
    return Object.keys(opts || {}).map(function (k) { return k + ': ' + opts[k]; }).join(', ');
  }

  function orderText(order) {
    var c = order.customer;
    var hasTbd = (order.items || []).some(function (i) { return isTbd(i.lineTotal); });
    return [
      'Order ' + order.orderId,
      '',
      order.items.map(function (i) {
        return i.qty + ' x ' + i.name + (optionText(i.options) ? ' (' + optionText(i.options) + ')' : '') + ' - ' + (isTbd(i.lineTotal) ? '???' : '$' + i.lineTotal.toFixed(2));
      }).join('\n'),
      '',
      'Subtotal: ' + fmtMoney(order.subtotal, hasTbd) + (order.discountPct && order.discount > 0 ? '  |  ' + order.discountPct + '% off: -$' + order.discount.toFixed(2) : ''),
      'Total before shipping: ' + fmtMoney(order.total, hasTbd),
      '',
      c.name + ' | ' + c.email + (c.instagram ? ' | IG ' + c.instagram : ''),
      [c.address1, c.address2, c.city, c.state, c.zip, c.country].filter(Boolean).join(', '),
      c.note ? 'Note: ' + c.note : ''
    ].join('\n').trim();
  }

  // Sends the order. Resolves {ok:true} or {ok:false}.
  function submit(order) {
    if (!ORDER_ENDPOINT) return Promise.resolve({ ok: false, reason: 'no-endpoint' });
    return fetch(ORDER_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // avoids CORS preflight
      body: JSON.stringify(order)
    }).then(function (r) { return r.json(); })
      .then(function (res) { return res && res.ok ? { ok: true } : { ok: false, reason: (res && res.error) || 'server' }; })
      .catch(function () { return { ok: false, reason: 'network' }; });
  }

  window.Cart = {
    load: load, add: add, setQty: setQty, clear: clear, count: count, totals: totals,
    newOrderId: newOrderId, optionText: optionText, orderText: orderText, submit: submit,
    igHandle: IG_HANDLE, tiers: TIERS
  };

  function wireNav() {
    document.querySelectorAll('.nav-cart, .nav-cart-mobile').forEach(function (b) {
      b.removeAttribute('onclick');
      b.addEventListener('click', function () { window.location.href = 'cart.html'; });
    });
    renderBadge();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wireNav);
  else wireNav();
  window.addEventListener('storage', function (e) { if (e.key === KEY) renderBadge(); });
})();
