/*!
 * Widget de reservas de IAEVA.
 *
 * En línea (el calendario dentro de la página):
 *   <div data-iaeva-booking="mi-clinica"></div>
 *   <script src="https://app.iaeva.com/widget.js" async></script>
 *
 * Botón flotante (abre la reserva en una ventana):
 *   <script src="https://app.iaeva.com/widget.js" data-clinic="mi-clinica" data-mode="popup"
 *           data-label="Reservar cita" async></script>
 *
 * Cualquier enlace o botón con data-iaeva-open="mi-clinica" abre también la ventana.
 * Opcional: data-service="<id>" para entrar con un servicio ya elegido.
 *
 * La página que lo incrusta recibe un evento "iaeva:booked" en window al reservar.
 */
(function () {
  'use strict';
  if (window.__iaevaBookingWidget) return;
  window.__iaevaBookingWidget = true;

  var script = document.currentScript || document.querySelector('script[src*="/widget.js"]');
  var ORIGIN = (function () {
    try { return new URL(script.src).origin; } catch (e) { return 'https://app.iaeva.com'; }
  })();
  var SLUG = /^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/;

  function bookingUrl(slug, service, popup) {
    var u = ORIGIN + '/c/' + encodeURIComponent(slug) + '?embed=1' + (popup ? '&popup=1' : '');
    if (service) u += '&servicio=' + encodeURIComponent(service);
    return u;
  }

  function makeFrame(slug, service, popup) {
    var f = document.createElement('iframe');
    f.src = bookingUrl(slug, service, popup);
    f.title = 'Reservar cita';
    f.loading = 'lazy';
    f.setAttribute('allow', 'clipboard-write');
    f.style.cssText = 'display:block;width:100%;border:0;background:transparent;color-scheme:light;';
    return f;
  }

  // ── En línea ──────────────────────────────────────────────────────────────
  var frames = [];
  function mountInline(el) {
    if (el.__iaevaMounted) return;
    var slug = (el.getAttribute('data-iaeva-booking') || '').trim().toLowerCase();
    if (!SLUG.test(slug)) return;
    el.__iaevaMounted = true;
    var f = makeFrame(slug, el.getAttribute('data-service'));
    f.style.height = (el.getAttribute('data-height') || '640') + 'px';
    f.style.transition = 'height .15s ease';
    el.appendChild(f);
    frames.push(f);
  }

  window.addEventListener('message', function (e) {
    if (e.origin !== ORIGIN || !e.data || e.data.source !== 'iaeva-booking') return;
    if (e.data.type === 'resize' && typeof e.data.height === 'number') {
      for (var i = 0; i < frames.length; i++) {
        if (frames[i].contentWindow === e.source) frames[i].style.height = Math.max(420, e.data.height) + 'px';
      }
    }
    if (e.data.type === 'booked') {
      try { window.dispatchEvent(new CustomEvent('iaeva:booked', { detail: { start: e.data.start, service: e.data.service } })); } catch (err) { /* navegadores antiguos */ }
    }
  });

  // ── Ventana ───────────────────────────────────────────────────────────────
  var overlay = null;
  var lastFocus = null;

  function close() {
    if (!overlay) return;
    overlay.remove();
    overlay = null;
    document.documentElement.style.overflow = '';
    document.removeEventListener('keydown', onKey);
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }
  function onKey(e) { if (e.key === 'Escape') close(); }

  function open(slug, service) {
    if (!SLUG.test(slug)) return;
    close();
    lastFocus = document.activeElement;
    overlay = document.createElement('div');
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'Reservar cita');
    overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483646;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;padding:16px;';
    overlay.addEventListener('click', function (e) { if (e.target === overlay) close(); });

    var box = document.createElement('div');
    var narrow = window.innerWidth < 640;
    box.style.cssText = 'position:relative;width:100%;max-width:1060px;height:' + (narrow ? '100%' : 'min(720px,92vh)') +
      ';background:#fff;border-radius:' + (narrow ? '12px' : '16px') + ';overflow:hidden;box-shadow:0 24px 60px -12px rgba(15,23,42,.45);';

    var x = document.createElement('button');
    x.type = 'button';
    x.setAttribute('aria-label', 'Cerrar');
    x.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';
    x.style.cssText = 'position:absolute;top:10px;right:10px;z-index:2;width:36px;height:36px;border-radius:999px;border:0;background:rgba(255,255,255,.92);color:#0F172A;display:grid;place-items:center;cursor:pointer;box-shadow:0 1px 4px rgba(15,23,42,.18);';
    x.addEventListener('click', close);

    var f = makeFrame(slug, service, true);
    f.loading = 'eager';
    f.style.height = '100%';

    box.appendChild(x);
    box.appendChild(f);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
    document.documentElement.style.overflow = 'hidden';
    document.addEventListener('keydown', onKey);
    x.focus();
  }

  window.IAEVABooking = { open: open, close: close };

  document.addEventListener('click', function (e) {
    var t = e.target && e.target.closest ? e.target.closest('[data-iaeva-open]') : null;
    if (!t) return;
    e.preventDefault();
    open((t.getAttribute('data-iaeva-open') || '').trim().toLowerCase(), t.getAttribute('data-service'));
  });

  // ── Botón flotante ────────────────────────────────────────────────────────
  function floatingButton(slug) {
    var label = script.getAttribute('data-label') || 'Reservar cita';
    var color = script.getAttribute('data-color');
    if (!/^#[0-9a-fA-F]{6}$/.test(color || '')) color = '#0369A1';
    var side = script.getAttribute('data-position') === 'left' ? 'left' : 'right';
    var b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.style.cssText = 'position:fixed;bottom:20px;' + side + ':20px;z-index:2147483645;height:50px;padding:0 22px;border:0;border-radius:999px;' +
      'background:' + color + ';color:' + textOn(color) + ';font:600 15px/1 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;cursor:pointer;' +
      'box-shadow:0 10px 24px -8px rgba(15,23,42,.45);';
    b.addEventListener('click', function () { open(slug, script.getAttribute('data-service')); });
    document.body.appendChild(b);
  }

  function textOn(hex) {
    var n = parseInt(hex.slice(1), 16);
    var c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(function (v) {
      v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    var L = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    return 1.05 / (L + 0.05) >= (L + 0.05) / 0.0603 ? '#FFFFFF' : '#0F172A';
  }

  function init() {
    var nodes = document.querySelectorAll('[data-iaeva-booking]');
    for (var i = 0; i < nodes.length; i++) mountInline(nodes[i]);
    var slug = (script && script.getAttribute('data-clinic') || '').trim().toLowerCase();
    if (slug && SLUG.test(slug)) {
      if (script.getAttribute('data-mode') === 'popup') floatingButton(slug);
      else if (!nodes.length) {
        // Sin contenedor: el calendario va justo donde está el script.
        var holder = document.createElement('div');
        holder.setAttribute('data-iaeva-booking', slug);
        if (script.getAttribute('data-service')) holder.setAttribute('data-service', script.getAttribute('data-service'));
        script.parentNode.insertBefore(holder, script.nextSibling);
        mountInline(holder);
      }
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
