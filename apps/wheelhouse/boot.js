/* Chooses the mode: the foreman's hut by default, the older walk with ?walk=1.
   (No inline scripts: the page's CSP only allows files.) */
(() => {
  const walk = /(?:^|[?&])walk=(?:1|true|yes)(?:&|$)/.test(location.search);
  const css = (href) => {
    const l = document.createElement('link');
    l.rel = 'stylesheet';
    l.href = href;
    document.head.appendChild(l);
  };
  const js = (src, module) =>
    new Promise((ok, no) => {
      const s = document.createElement('script');
      s.src = src;
      if (module) s.type = 'module';
      s.onload = ok;
      s.onerror = no;
      document.body.appendChild(s);
    });
  if (walk) {
    css('style.css');
    document.getElementById('hut')?.remove();
    document.body.appendChild(document.getElementById('walk-tpl').content.cloneNode(true));
    /* classic scripts must run in order; scene.js is a module and waits for them */
    js('content.js')
      .then(() => js('geo.js'))
      .then(() => js('app.js'))
      .then(() => js('scene.js', true));
  } else {
    css('hut.css');
    js('content.js').then(() => js('hut.js', true));
  }
})();
