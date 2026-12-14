/* Rat Factory storefront enhancements. Everything works without JavaScript too. */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  // ---- mobile menu ----
  var toggle = $('[data-menu-toggle]');
  var nav = $('#site-menu');
  if (toggle && nav) {
    toggle.addEventListener('click', function () {
      var open = nav.classList.toggle('is-open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && nav.classList.contains('is-open')) { nav.classList.remove('is-open'); toggle.setAttribute('aria-expanded', 'false'); toggle.focus(); }
    });
  }

  // ---- toast ----
  var toastEl = $('[data-toast]');
  var toastTimer;
  function toast(msg, isError, withLink) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    if (withLink) {
      var a = document.createElement('a');
      a.href = '/basket'; a.textContent = 'View basket →';
      toastEl.appendChild(a);
    }
    toastEl.classList.toggle('toast--error', !!isError);
    toastEl.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('is-on'); }, 4200);
  }

  function setCount(n) {
    $$('[data-basket-count]').forEach(function (el) { el.textContent = n; });
    $$('[data-basket-badge]').forEach(function (el) { el.textContent = n; el.hidden = !n; });
    var btn = $('.basket-btn');
    if (btn) btn.setAttribute('aria-label', 'Basket, ' + n + (n === 1 ? ' item' : ' items'));
  }

  // ---- add to basket without leaving the page ----
  $$('form[data-ajax-add]').forEach(function (form) {
    form.addEventListener('submit', function (e) {
      if (!window.fetch || !window.FormData) return;
      var variant = form.querySelector('[name="variant"]:checked') || form.querySelector('input[type="hidden"][name="variant"]');
      if (!variant) {
        e.preventDefault();
        var hint = form.querySelector('[data-buy-hint]');
        if (hint) hint.textContent = 'Please choose a ' + (form.dataset.optionName || 'option').toLowerCase() + ' first.';
        return;
      }
      e.preventDefault();
      var btn = form.querySelector('button[type="submit"]');
      if (btn) btn.disabled = true;
      fetch(form.action, {
        method: 'POST',
        headers: { 'Accept': 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(new FormData(form)).toString(),
        credentials: 'same-origin'
      }).then(function (r) { return r.json(); }).then(function (data) {
        setCount(data.count || 0);
        toast(data.message, !data.ok, data.ok);
      }).catch(function () {
        form.removeAttribute('data-ajax-add');
        form.submit();
      }).then(function () { if (btn) btn.disabled = false; });
    });
  });

  // ---- product page: options, quantity, gallery ----
  var buy = $('form.buy');
  if (buy) {
    var variants = [];
    try { variants = JSON.parse(buy.dataset.variants || '[]'); } catch (e) { /* ignore */ }
    var qty = buy.querySelector('[data-qty]');
    var priceEl = $('[data-price]');
    var stockEl = $('[data-stock]');
    var hint = buy.querySelector('[data-buy-hint]');
    var fmt = function (p) { return '£' + (p / 100).toFixed(2); };
    function current() {
      var r = buy.querySelector('[name="variant"]:checked') || buy.querySelector('input[type="hidden"][name="variant"]');
      if (!r) return null;
      return variants.filter(function (v) { return String(v.id) === r.value; })[0] || null;
    }
    function update() {
      var v = current();
      if (!v) return;
      if (qty) {
        qty.max = v.stock;
        if (+qty.value > v.stock) qty.value = v.stock;
        if (+qty.value < 1) qty.value = 1;
      }
      if (priceEl) priceEl.textContent = fmt(v.price);
      if (stockEl) stockEl.textContent = v.stock + ' in stock' + (v.label ? ' (' + v.label + ')' : '');
      if (hint) hint.textContent = '';
    }
    buy.addEventListener('change', update);
    $$('[data-step]', buy).forEach(function (b) {
      b.addEventListener('click', function () {
        var max = +qty.max || 1;
        var n = Math.min(max, Math.max(1, (+qty.value || 1) + (+b.dataset.step)));
        if ((+qty.value || 1) + (+b.dataset.step) > max && hint) hint.textContent = 'Only ' + max + ' in stock.';
        qty.value = n;
      });
    });
    if (qty) qty.addEventListener('change', function () {
      var max = +qty.max || 1;
      if (+qty.value > max) { qty.value = max; if (hint) hint.textContent = 'Only ' + max + ' in stock.'; }
      if (+qty.value < 1) qty.value = 1;
    });
    if (current() && buy.querySelector('[name="variant"]:checked')) update();
  }

  var track = $('[data-gallery-track]');
  if (track) {
    var thumbs = $$('[data-gallery-thumb]');
    thumbs.forEach(function (t) {
      t.addEventListener('click', function (e) {
        e.preventDefault();
        var i = +t.dataset.galleryThumb;
        track.scrollTo({ left: track.clientWidth * i, behavior: 'smooth' });
      });
    });
    var raf;
    track.addEventListener('scroll', function () {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(function () {
        var i = Math.round(track.scrollLeft / track.clientWidth);
        thumbs.forEach(function (t, j) { t.setAttribute('aria-current', j === i ? 'true' : 'false'); });
      });
    });
  }

  // ---- basket: typing a quantity submits it ----
  $$('[data-qty-autosubmit]').forEach(function (input) {
    input.addEventListener('change', function () { input.form.requestSubmit ? input.form.requestSubmit() : input.form.submit(); });
  });

  // ---- shop sort ----
  $$('[data-autosubmit]').forEach(function (el) {
    el.addEventListener('change', function () { el.form.submit(); });
  });

  // ---- checkout: show postage for the chosen country, live total ----
  var co = $('[data-checkout]');
  if (co) {
    var country = co.querySelector('[data-country]');
    var shipTotal = co.querySelector('[data-ship-total]');
    var grand = co.querySelector('[data-grand-total]');
    var sub = grand ? +grand.dataset.subtotal : 0;
    function priceOf(opt) {
      var t = opt.querySelector('.ship__price').textContent.replace(/[£,]/g, '');
      return t === 'Free' ? 0 : Math.round(parseFloat(t) * 100);
    }
    function refresh() {
      var zone = !country || country.value === 'GB' ? 'UK' : 'INTL';
      var opts = $$('.ship__opt', co);
      var firstVisible = null;
      opts.forEach(function (o) {
        var show = o.dataset.zone === zone;
        o.hidden = !show;
        var r = o.querySelector('input');
        r.disabled = !show;
        if (!show && r.checked) r.checked = false;
        if (show && !firstVisible) firstVisible = r;
      });
      var none = co.querySelector('[data-ship-none]');
      if (none) none.hidden = !!firstVisible;
      var checked = co.querySelector('[name="shipping"]:checked');
      if (!checked && firstVisible) { firstVisible.checked = true; checked = firstVisible; }
      if (checked && shipTotal && grand) {
        var p = priceOf(checked.closest('.ship__opt'));
        shipTotal.textContent = p ? '£' + (p / 100).toFixed(2) : 'Free';
        grand.textContent = '£' + ((sub + p) / 100).toFixed(2);
      }
    }
    co.addEventListener('input', function (e) {
      var f = e.target.closest('.field--err');
      if (!f) return;
      f.classList.remove('field--err');
      var m = f.querySelector('.field__err'); if (m) m.remove();
      e.target.removeAttribute('aria-invalid');
    });
    co.addEventListener('change', function (e) {
      if (e.target.name === 'shipping' || e.target === country) refresh();
    });
    refresh();
    co.addEventListener('submit', function () {
      var b = co.querySelector('button[type="submit"]');
      if (b) { setTimeout(function () { b.disabled = true; b.textContent = 'Opening payment…'; }, 0); }
    });
  }
})();
