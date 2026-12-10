/* ============================================================
   app.js — slide engine (vanilla, works from file://)
   Keys: → ␣ PgDn next · ← PgUp back · Home / End · G index
         F fullscreen · T timer · R reset timer · B blank screen · ? help
   URL : #12 jumps to slide 12
   ============================================================ */
(function () {
  'use strict';

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var REDUCED = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  var BUDGET = 20 * 60;                       /* 20 minutes */
  var WIPE_MS = 780, EASE = 'cubic-bezier(.77,0,.18,1)';

  /* ---------- word-by-word reveal for big headlines ---------- */
  function splitText(el) {
    var idx = 0;
    el.setAttribute('aria-label', el.textContent.replace(/\s+/g, ' ').trim());
    (function walk(node) {
      Array.prototype.slice.call(node.childNodes).forEach(function (ch) {
        if (ch.nodeType === 3) {
          var frag = document.createDocumentFragment();
          ch.textContent.split(/(\s+)/).forEach(function (tok) {
            if (!tok) return;
            if (/^\s+$/.test(tok)) { frag.appendChild(document.createTextNode(' ')); return; }
            var w = document.createElement('span'); w.className = 'w'; w.setAttribute('aria-hidden', 'true');
            var s = document.createElement('span'); s.className = 'ch'; s.style.setProperty('--i', idx++); s.textContent = tok;
            w.appendChild(s); frag.appendChild(w);
          });
          ch.parentNode.replaceChild(frag, ch);
        } else if (ch.nodeType === 1 && !ch.classList.contains('w')) walk(ch);
      });
    })(el);
  }

  /* ---------- state ---------- */
  var slides = $$('.slide'), N = slides.length;
  var info, cur = -1, busy = false, queued = null, overviewOpen = false;
  var startedAt = null, clockTimer = null;

  function buildInfo() {
    info = slides.map(function (s, k) {
      return { el: s, vids: $$('video[data-bg]', s), title: s.getAttribute('data-title') || ('Slide ' + (k + 1)) };
    });
  }

  /* background videos only play while their slide is on screen.
     (Played even when the OS asks for reduced motion: it is a silent, slow, decorative loop.) */
  function mountVideos() {
    $$('video[data-bg]').forEach(function (v) {
      v.muted = true; v.defaultMuted = true; v.playsInline = true;
      var show = function () { v.classList.add('ready'); };
      if (v.readyState >= 2) show(); else v.addEventListener('loadeddata', show, { once: true });
    });
  }
  function startVids(n) {
    info[n].vids.forEach(function (v) { var p = v.play(); if (p && p.catch) p.catch(function () { /* blocked or offline: the light background stays */ }); });
  }
  function stopVids(n) { info[n].vids.forEach(function (v) { v.pause(); }); }

  /* ---------- counters ---------- */
  function runCounters(root) {
    $$('[data-count]', root).forEach(function (el) {
      var to = parseFloat(el.getAttribute('data-count')), dec = +(el.getAttribute('data-dec') || 0), dur = +(el.getAttribute('data-dur') || 1600);
      var fmt = function (v) { return dec ? v.toFixed(dec) : Math.round(v).toLocaleString('en-US'); };
      cancelAnimationFrame(el._raf);
      if (REDUCED) { el.textContent = fmt(to); return; }
      var t0 = performance.now(); el.textContent = fmt(0);
      (function tick(now) {
        var p = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - p, 4);
        el.textContent = fmt(to * e);
        if (p < 1) el._raf = requestAnimationFrame(tick);
      })(t0);
    });
  }

  /* ---------- transitions: the new slide is unmasked over the old one ---------- */
  function activate(n) {
    var i = info[n];
    i.el.classList.add('is-active');
    runCounters(i.el);
    try { history.replaceState(null, '', '#' + (n + 1)); } catch (e) { /* file:// quirks */ }
    $('#announce').textContent = 'Slide ' + (n + 1) + ' of ' + N + ': ' + i.title;
    if (n >= 1 && !startedAt) { startedAt = Date.now(); }
  }

  function go(n, dir) {
    if (n < 0 || n >= N || n === cur) return Promise.resolve();
    var from = cur;
    cur = n;
    if (from < 0 || REDUCED) {
      if (from >= 0) { info[from].el.classList.remove('is-active'); stopVids(from); }
      activate(n); startVids(n);
      return Promise.resolve();
    }
    busy = true;
    var out = info[from].el, inn = info[n].el;
    out.classList.remove('is-active'); out.classList.add('is-leaving');
    stopVids(from);
    activate(n); startVids(n);
    var hide = dir > 0 ? 'inset(0 0 0 100%)' : 'inset(0 100% 0 0)';
    var a1 = inn.animate([{ clipPath: hide }, { clipPath: 'inset(0 0 0 0)' }], { duration: WIPE_MS, easing: EASE, fill: 'both' });
    var a2 = out.animate([{ transform: 'translate3d(0,0,0)' }, { transform: 'translate3d(' + (-9 * dir) + '%,0,0)' }], { duration: WIPE_MS, easing: EASE, fill: 'both' });
    return Promise.all([a1.finished, a2.finished]).then(function () {
      a1.cancel(); a2.cancel();
      out.classList.remove('is-leaving');
      busy = false;
      if (queued) { var q = queued; queued = null; if (q === 'next') next(); else prev(); }
    }, function () { busy = false; });
  }

  function next() { if (busy) { queued = 'next'; return; } go(cur + 1, 1); }
  function prev() { if (busy) { queued = 'prev'; return; } go(cur - 1, -1); }

  /* ---------- index ---------- */
  function buildOverview() {
    var ov = $('#overview'), grid = document.createElement('div'); grid.className = 'ov-grid';
    slides.forEach(function (s, i) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'tile-btn';
      b.innerHTML = '<b>' + String(i + 1).padStart(2, '0') + '</b><span></span>';
      b.children[1].textContent = info[i].title;
      b.addEventListener('click', function () { toggleOverview(false); go(i, i > cur ? 1 : -1); });
      grid.appendChild(b);
    });
    ov.appendChild(grid);
  }
  function toggleOverview(force) {
    overviewOpen = force === undefined ? !overviewOpen : force;
    var ov = $('#overview'); ov.hidden = !overviewOpen;
    if (overviewOpen) { var cb = $$('.tile-btn', ov)[cur]; if (cb) cb.focus(); }
  }

  /* ---------- clock ---------- */
  function fmt(sec) { var m = Math.floor(sec / 60), s = Math.floor(sec % 60); return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0'); }
  function tickClock() {
    var el = $('#clock'); if (el.hidden) return;
    var e = startedAt ? (Date.now() - startedAt) / 1000 : 0;
    el.textContent = fmt(e) + ' / ' + fmt(BUDGET); el.classList.toggle('over', e > BUDGET);
  }
  function toggleClock() {
    var el = $('#clock'); el.hidden = !el.hidden; tickClock();
    clearInterval(clockTimer); if (!el.hidden) clockTimer = setInterval(tickClock, 500);
  }

  function fullscreen() {
    if (document.fullscreenElement) document.exitFullscreen(); else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen();
  }

  function bindEvents() {
    document.addEventListener('keydown', function (e) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      var t = e.target; if (t && (t.isContentEditable || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
      var k = e.key;
      if (overviewOpen) { if (k === 'Escape' || k === 'g' || k === 'G') { e.preventDefault(); toggleOverview(false); } return; }
      var onBtn = t && t.tagName === 'BUTTON';
      switch (k) {
        case 'ArrowRight': case 'ArrowDown': case 'PageDown': e.preventDefault(); next(); break;
        case ' ': case 'Enter': if (onBtn) return; e.preventDefault(); next(); break;
        case 'ArrowLeft': case 'ArrowUp': case 'PageUp': case 'Backspace': e.preventDefault(); prev(); break;
        case 'Home': e.preventDefault(); go(0, -1); break;
        case 'End': e.preventDefault(); go(N - 1, 1); break;
        case 'f': case 'F': fullscreen(); break;
        case 'g': case 'G': case 'Escape': toggleOverview(true); break;
        case 't': case 'T': toggleClock(); break;
        case 'r': case 'R': startedAt = cur >= 1 ? Date.now() : null; tickClock(); break;
        case 'b': case 'B': $('#blank').hidden = !$('#blank').hidden; break;
        case '?': $('#hint').classList.add('show'); setTimeout(function () { $('#hint').classList.remove('show'); }, 6000); break;
      }
    });
    $('#btnNext').addEventListener('click', function (e) { e.currentTarget.blur(); next(); });
    $('#btnPrev').addEventListener('click', function (e) { e.currentTarget.blur(); prev(); });
    $('#btnIndex').addEventListener('click', function (e) { e.currentTarget.blur(); toggleOverview(true); });
    document.addEventListener('click', function (e) {          /* on-slide button that moves to the next slide */
      var b = e.target.closest && e.target.closest('[data-next]');
      if (b) { b.blur(); next(); }
    });

    var idle; function wake() { document.body.classList.remove('idle'); clearTimeout(idle); idle = setTimeout(function () { document.body.classList.add('idle'); }, 2200); }
    document.addEventListener('mousemove', wake); wake();

    var sx = 0, sy = 0;
    document.addEventListener('pointerdown', function (e) { if (e.pointerType === 'touch') { sx = e.clientX; sy = e.clientY; } });
    document.addEventListener('pointerup', function (e) {
      if (e.pointerType !== 'touch') return;
      var dx = e.clientX - sx, dy = e.clientY - sy;
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) { if (dx < 0) next(); else prev(); }
    });

    window.addEventListener('hashchange', function () {
      var n = parseInt(location.hash.slice(1), 10) - 1;
      if (!isNaN(n) && n !== cur && n >= 0 && n < N) go(n, n > cur ? 1 : -1);
    });
  }

  /* ---------- init ---------- */
  function init() {
    $$('[data-split]').forEach(splitText);
    buildInfo(); mountVideos(); buildOverview(); bindEvents();
    var n = parseInt(location.hash.slice(1), 10) - 1;
    go(isNaN(n) || n < 0 || n >= N ? 0 : n, 1);
    document.body.classList.add('idle');   /* nav buttons stay hidden until the mouse moves */
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
