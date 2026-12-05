/* hugozap.com: page behaviour. Warm = progress: the only amber on the page is what the reader has done. */
(function () {
  'use strict';
  const html = document.documentElement;
  const qs = new URLSearchParams(location.search);
  const reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } },
  };
  const City = window.HZCity;
  const Sfx = window.HZSound;

  // ---------- FX switch (footer): the GL city + CSS scanlines, on by default ----------
  const fxOn = () => qs.get('fx') !== '0' && store.get('hz.fx') !== '0';
  function applyFx(on) {
    html.classList.toggle('fx-off', !on);
    if (City) on ? City.enable() : City.disable();
    const sw = document.getElementById('fx-switch');
    if (sw) { sw.setAttribute('aria-checked', String(on)); sw.querySelector('.fx-state').textContent = on ? 'ON' : 'OFF'; }
  }
  applyFx(fxOn());
  const sw = document.getElementById('fx-switch');
  if (sw) sw.addEventListener('click', () => { const on = sw.getAttribute('aria-checked') !== 'true'; store.set('hz.fx', on ? '1' : '0'); applyFx(on); if (Sfx) Sfx.toggle(on); });

  // ---------- Sound switch (footer) ----------
  const snd = document.getElementById('sound-switch');
  function showSound(on) { if (!snd) return; snd.setAttribute('aria-checked', String(on)); snd.querySelector('.fx-state').textContent = on ? 'ON' : 'OFF'; }
  if (snd && Sfx) { snd.hidden = false; showSound(Sfx.enabled);
    snd.addEventListener('click', () => { const on = !Sfx.enabled; if (!on) Sfx.toggle(false); Sfx.set(on); showSound(on); }); }

  // ---------- Power-on: the tube warms up once per visit ----------
  try {
    if (!reduce && !sessionStorage.getItem('hz.on')) { html.classList.add('power-on'); sessionStorage.setItem('hz.on', '1');
      setTimeout(() => html.classList.remove('power-on'), 900); }
  } catch (e) { /* storage blocked */ }

  // ---------- The world answers: hovering a link wakes the dish under it (and ticks) ----------
  document.addEventListener('pointerover', (e) => {
    const a = e.target.closest && e.target.closest('a[href], button');
    if (!a || a.contains(e.relatedTarget)) return;
    if (Sfx) Sfx.hover();
    if (City && a.matches('a[href]')) { const r = a.getBoundingClientRect(); City.wake((r.left + r.width / 2) / innerWidth); }
  });
  // a click on an internal link blips, and the page leaves a beat later so the blip is heard
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a || !Sfx || !Sfx.enabled || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    Sfx.select();
    const url = new URL(a.href, location.href);
    if (url.origin !== location.origin || a.target || a.hasAttribute('download') || (url.pathname === location.pathname && url.hash)) return;
    e.preventDefault(); setTimeout(() => { location.href = url.href; }, 110);
  });

  // ---------- 404: signal lost ----------
  if (document.body.dataset.page === '404') { if (City) setTimeout(() => City.blackout(), 300); if (Sfx) setTimeout(() => Sfx.signalLost(), 300); }

  // ---------- Reading filament (posts) ----------
  const article = document.querySelector('.post-body');
  const rail = document.querySelector('.filament');
  if (article && rail) {
    const fill = rail.querySelector('.filament-fill');
    const heads = Array.from(article.querySelectorAll('h2'));
    const bulbs = [];
    const mkBulb = (label, cls) => { const b = document.createElement('span'); b.className = 'bulb ' + (cls || ''); b.textContent = label; rail.appendChild(b); return b; };
    // a terminal at the top (always live), a numbered bulb per section, a last bulb that completes the circuit
    bulbs.push({ el: mkBulb('', 'terminal lit'), h: null, at: 0 });
    heads.forEach((h, i) => bulbs.push({ el: mkBulb(String(i + 1)), h, at: 0 }));
    const end = { el: mkBulb(String(heads.length + 1), 'bulb-end'), h: null, at: 1 };
    bulbs.push(end);
    const bar = document.querySelector('.read-bar-fill');
    let done = false, scrolled = false, lastF = -1;

    function layout() {
      rail.style.top = article.offsetTop + 'px'; rail.style.height = article.offsetHeight + 'px'; // the wire spans the text
      const top = article.getBoundingClientRect().top + scrollY, hgt = article.offsetHeight || 1;
      for (const b of bulbs) {
        if (b.h) { const y = b.h.getBoundingClientRect().top + scrollY - top + b.h.offsetHeight / 2; b.at = y / hgt; }
        b.el.style.top = (b.at * 100) + '%';
      }
      update();
    }
    function update() {
      const r = article.getBoundingClientRect();
      // the filament head sits 40% down the viewport; at the bottom of the page it reaches the end
      const atBottom = innerHeight + scrollY >= document.documentElement.scrollHeight - 4;
      let f = (innerHeight * 0.4 - r.top) / r.height;
      if (atBottom && scrolled) f = 1;
      f = Math.max(0, Math.min(1, f));
      if (Math.abs(f - lastF) < 0.001) return; lastF = f;
      fill.style.height = (f * 100) + '%';
      if (bar) bar.style.transform = `scaleX(${f})`;
      let chime = -1;
      for (const [i, b] of bulbs.entries()) {
        const lit = b === bulbs[0] || f >= b.at - 0.0005;
        if (lit !== b.el.classList.contains('lit')) {
          b.el.classList.toggle('lit', lit);
          if (b.h) b.h.classList.toggle('lit', lit);
          if (lit && b !== bulbs[0]) { b.el.classList.remove('spark'); void b.el.offsetWidth; b.el.classList.add('spark'); if (scrolled && b !== end) chime = i; }
        }
      }
      if (City) City.setProgress(f);
      if (f >= 1 && scrolled && !done) { done = true; html.classList.add('circuit-done'); if (City) City.celebrate(); if (Sfx) Sfx.complete(); }
      else if (chime > 0 && Sfx) Sfx.bulb(chime - 1); // one chime per update, even on a fast scroll
    }
    let ticking = false;
    addEventListener('scroll', () => { scrolled = scrolled || scrollY > 8; if (!ticking) { ticking = true; requestAnimationFrame(() => { ticking = false; update(); }); } }, { passive: true });
    addEventListener('resize', layout);
    addEventListener('load', layout);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(layout);
    layout();
  }

  // gentle vertical parallax on every page
  if (City) addEventListener('scroll', () => { const m = document.documentElement.scrollHeight - innerHeight; City.scroll(m > 0 ? scrollY / m : 0.5); }, { passive: true });
})();
