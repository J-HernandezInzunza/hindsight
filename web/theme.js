// Applies the theme chosen with the header's button (D123) before the page first paints, so a light or dark choice
// never flashes the system's theme first. A plain script, run in the head; app.js does the switching. The names
// match THEMES in model.js.
try {
  const t = localStorage.getItem('hindsight.theme');
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
} catch { /* storage blocked: follow the system */ }
