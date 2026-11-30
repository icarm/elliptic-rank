// Client side of the curve table (curveTablePage in src/pages.ts). The server
// sorts, filters and pages the table, so all this does is reload as soon as a
// control changes, under the same short query string the page's own links
// use, dimming the old rows meanwhile. Without JS the form's "apply" button
// submits it instead.
(function () {
  var form = document.querySelector('form.table-controls');
  var table = document.getElementById('curves-table');
  var rankInput = document.getElementById('rank-filter');
  var rankOp = document.getElementById('rank-op');
  var subsetSel = document.getElementById('subset-filter');
  var leaving = false;

  // The view the controls ask for, from page 1. Same query as viewHref in
  // curveTablePage: defaults are left out, and the subset's option value
  // ("torsion:2x4", "family:mordell") becomes ?torsion=2x4 or ?family=mordell.
  function go() {
    if (leaving) return;
    var q = new URLSearchParams();
    // Hidden inputs the server adds for a sort other than the default.
    var sort = form.elements.sort;
    if (sort) {
      q.set('sort', sort.value);
      if (form.elements.dir) q.set('dir', 'desc');
    }
    // Rank values are proven lower bounds. An empty box is no filter;
    // otherwise lower bound == n ("=") or >= n (">=", where 0 filters nothing).
    var hasFilter = /^[0-9]+$/.test(rankInput.value);
    var n = Number(rankInput.value);
    var eq = rankOp.value === 'eq';
    if (hasFilter && (eq || n > 0)) q.set('minrank', String(n));
    if (eq) q.set('rankmode', 'eq');
    if (subsetSel.value) {
      var i = subsetSel.value.indexOf(':');
      q.set(subsetSel.value.slice(0, i), subsetSel.value.slice(i + 1));
    }
    var qs = q.toString();
    var url = location.pathname + (qs ? '?' + qs : '');
    if (url === location.pathname + location.search) return; // already showing it
    leaving = true;
    table.classList.add('is-loading');
    table.setAttribute('aria-busy', 'true');
    location.assign(url);
  }

  subsetSel.addEventListener('change', go);
  // Fires on Enter or on leaving the box, not on every keystroke.
  rankInput.addEventListener('change', go);
  rankOp.addEventListener('change', function () {
    // "=" with an empty box means any rank; ">=" defaults to 0. Neither
    // filters, so there is nothing to reload for until a rank is typed.
    rankInput.placeholder = rankOp.value === 'eq' ? 'any' : '0';
    if (rankInput.value !== '') go();
  });
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    go();
  });
  // Coming back from the browser's back-forward cache restores the page as it
  // was left: dimmed, with the controls showing the choice that led away.
  // Undo both; the server rendered the controls for the view shown.
  window.addEventListener('pageshow', function (e) {
    if (!e.persisted) return;
    leaving = false;
    table.classList.remove('is-loading');
    table.removeAttribute('aria-busy');
    form.reset();
    rankInput.placeholder = rankOp.value === 'eq' ? 'any' : '0';
  });
})();
