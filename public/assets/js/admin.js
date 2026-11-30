/* Rat Factory admin helpers */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var csrf = document.body.dataset.csrf;

  // Install as an app (Add to Home Screen)
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('/admin/sw.js', { scope: '/admin' }).catch(function () {});
  }

  // Confirm before destructive / customer-facing actions
  $$('form[data-confirm]').forEach(function (f) {
    f.addEventListener('submit', function (e) { if (!confirm(f.dataset.confirm)) e.preventDefault(); });
  });
  $$('[data-confirm-click]').forEach(function (b) {
    b.addEventListener('click', function (e) { if (!confirm(b.dataset.confirmClick)) e.preventDefault(); });
  });
  // Stop double submits
  $$('form').forEach(function (f) {
    f.addEventListener('submit', function (e) {
      if (e.defaultPrevented) return;
      setTimeout(function () { $$('button', f).forEach(function (b) { if (!b.name) b.disabled = true; }); }, 0);
    });
  });

  // Copy address
  $$('[data-copy]').forEach(function (b) {
    b.addEventListener('click', function () {
      var el = $(b.dataset.copy);
      if (!el || !navigator.clipboard) return;
      navigator.clipboard.writeText(el.textContent).then(function () {
        var t = b.textContent; b.textContent = 'Copied ✓'; setTimeout(function () { b.textContent = t; }, 1500);
      });
    });
  });

  // Product form: options on/off, extra option rows
  var toggle = $('[data-toggle-options]');
  if (toggle) {
    toggle.addEventListener('change', function () {
      $('[data-options]').hidden = !toggle.checked;
      $('[data-single]').hidden = toggle.checked;
    });
  }
  var addRow = $('[data-add-vrow]');
  if (addRow) {
    addRow.addEventListener('click', function () {
      var body = $('[data-vrows]');
      var count = $('[data-vcount]');
      var i = +count.value;
      var tr = document.createElement('tr');
      tr.innerHTML = '<td><input name="v_label_' + i + '" aria-label="Option"></td>' +
        '<td><input name="v_stock_' + i + '" type="number" min="0" inputmode="numeric" value="0" aria-label="Stock"></td>' +
        '<td><input name="v_price_' + i + '" inputmode="decimal" aria-label="Price"></td>' +
        '<td><input name="v_sku_' + i + '" aria-label="SKU"></td><td></td>';
      body.appendChild(tr);
      count.value = i + 1;
      tr.querySelector('input').focus();
    });
  }

  // Photo uploads: shrink on the phone first (fast on mobile data), then send
  function loadImage(file) {
    if (window.createImageBitmap) {
      return createImageBitmap(file, { imageOrientation: 'from-image' }).catch(function () { return viaImg(file); });
    }
    return viaImg(file);
  }
  function viaImg(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error('This phone/browser can’t read that file type. Try a JPEG or PNG.')); };
      img.src = url;
    });
  }
  function resize(img, max, quality) {
    var w = img.width, h = img.height;
    var scale = Math.min(1, max / Math.max(w, h));
    var c = document.createElement('canvas');
    c.width = Math.round(w * scale); c.height = Math.round(h * scale);
    var g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, c.width, c.height);
    return { data: c.toDataURL('image/jpeg', quality), width: c.width, height: c.height };
  }
  $$('[data-upload]').forEach(function (input) {
    var status = input.closest('.card').querySelector('[data-upload-status]');
    input.addEventListener('change', function () {
      var files = Array.prototype.slice.call(input.files || []);
      if (!files.length) return;
      if (input.hasAttribute('data-single')) files = files.slice(0, 1);
      var done = 0, failed = [];
      var next = function () {
        if (!files.length) {
          status.textContent = failed.length ? 'Uploaded ' + done + '. Problems: ' + failed.join('; ') : 'Uploaded ' + done + ' photo' + (done === 1 ? '' : 's') + '. Refreshing…';
          if (done) setTimeout(function () { location.reload(); }, 600);
          return;
        }
        var f = files.shift();
        status.textContent = 'Preparing ' + f.name + '…';
        loadImage(f).then(function (img) {
          var main = resize(img, 1600, 0.86);
          var thumb = resize(img, 640, 0.82);
          status.textContent = 'Uploading ' + f.name + '…';
          return fetch(input.dataset.upload, {
            method: 'POST', credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'Accept': 'application/json' },
            body: JSON.stringify({ main: main.data, thumb: thumb.data, width: main.width, height: main.height })
          }).then(function (r) { return r.json(); }).then(function (j) {
            if (j.ok) done++; else failed.push(f.name + ': ' + j.error);
          });
        }).catch(function (err) { failed.push(f.name + ': ' + err.message); }).then(next);
      };
      next();
    });
  });

  // Live preview of headings in the reference lettering
  $$('[data-lettering-preview]').forEach(function (input) {
    var target = $(input.dataset.letteringPreview);
    var t;
    var run = function () {
      fetch('/admin/lettering-preview?text=' + encodeURIComponent(input.value), { credentials: 'same-origin' })
        .then(function (r) { return r.json(); })
        .then(function (j) { target.innerHTML = j.html + (j.unsupported.length ? '<p class="hint">Not in your lettering (left out): ' + j.unsupported.join(' ').replace(/</g, '&lt;') + '</p>' : ''); });
    };
    input.addEventListener('input', function () { clearTimeout(t); t = setTimeout(run, 250); });
    run();
  });
})();
