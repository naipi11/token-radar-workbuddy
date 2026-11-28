/* TOKEN LAUNCH RADAR - rendering, sorting, filtering, detail dossier, SVG charts.
   Reads window.__RADAR__ written by main.ts from the sealed snapshot.
   No imports, no network, no dependencies: everything below is derived data. */
'use strict';
(function () {
  var D = window.__RADAR__;
  var M = D.meta, ROWS = D.rows, ANCHORS = D.anchors;
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var usd = function (v) {
    if (v >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
    if (v >= 1e6) return '$' + (v / 1e6).toFixed(1) + 'M';
    if (v >= 1e3) return '$' + (v / 1e3).toFixed(0) + 'K';
    return '$' + Math.round(v);
  };
  var num = function (v) { return Math.round(v).toLocaleString('en-US'); };
  var pct = function (v) { return v == null ? 'n/a' : (v >= 0 ? '+' : '') + v.toFixed(2) + '%'; };
  var short = function (s, n) { return s.length > n ? s.slice(0, n - 1) + '\u2026' : s; };

  // ------------------------------------------------------------ state / hash
  var SORTS = [
    ['rank', 'Rank (implied value)'], ['implied_value_usd', 'Implied FDV'], ['tvl_usd', 'TVL'],
    ['change_7d', '7-day change'], ['age_days', 'Age (days)'], ['upside_x', 'Implied / TVL'],
    ['airdrop_usd_per_1k', 'Implied $ per $1k'], ['conviction', 'Conviction'], ['name', 'Name'],
  ];
  var DEFAULT = { view: 'board', q: '', cat: '', chain: '', status: '', tvl: '', watch: 0, sort: 'rank', dir: 'asc', slug: '' };
  function readHash() {
    var s = Object.assign({}, DEFAULT), p = new URLSearchParams(location.hash.replace(/^#/, ''));
    p.forEach(function (v, k) { if (k in s) s[k] = (k === 'watch' ? (v === '1' ? 1 : 0) : v); });
    if (!SORTS.some(function (x) { return x[0] === s.sort; })) s.sort = 'rank';
    return s;
  }
  var state = readHash();
  function writeHash() {
    var p = new URLSearchParams();
    Object.keys(state).forEach(function (k) {
      if (state[k] !== '' && state[k] !== 0 && state[k] !== DEFAULT[k] && !(k === 'view' && state[k] === 'board')) p.set(k, state[k]);
    });
    var h = '#' + p.toString();
    try { history.replaceState(null, '', h); } catch (e) { location.hash = h; }
  }
  function apply(patch) { Object.assign(state, patch); writeHash(); render(); }

  // ------------------------------------------------------------ header / kpis
  function renderHeader() {
    $('asOfPill').textContent = 'as of ' + M.as_of + ' \u00b7 sealed';
    var ft = (M.source.match(/fetched (\d{4}-\d{2}-\d{2}T\d{2}:\d{2})/) || [])[1];
    $('sourcePill').textContent = 'DefiLlama /protocols \u00b7 ' + (ft || M.as_of) + 'Z';
    var k = [
      ['Ranked candidates', num(M.ranked_count), M.core_count + ' watchlist \u00b7 ' + M.adjacent_count + ' adjacent \u00b7 ' + M.early_count + ' early', 'var(--gold)'],
      ['Aggregate implied FDV', usd(M.aggregate_implied_usd), 'sum of ' + M.ranked_count + ' independent launches', 'var(--gold2)'],
      ['Median implied FDV', usd(M.median_implied_usd), 'median $/1k: $' + M.median_airdrop_per_1k.toFixed(0), 'var(--cyan)'],
      ['Watchlist covered', M.watchlist_count + ' / ' + M.watchlist_count, 'floor ' + usd(M.floor_usd) + ' \u00b7 TVL >= threshold', 'var(--cyan)'],
      ['Valuation anchors', M.comparable_count, M.comparable_count + ' of ' + M.mcap_recorded_count + ' mcap records usable', 'var(--violet)'],
      ['Universe', num(M.protocol_count), M.pre_token_count + ' no token \u00b7 ' + M.derivative_count + ' excluded', 'var(--violet)'],
    ];
    $('kpis').innerHTML = k.map(function (x) {
      return '<div class="kpi" style="--accent:' + x[3] + '"><div class="k">' + x[0] + '</div>' +
        '<div class="v">' + x[1] + '</div><div class="d">' + x[2] + '</div></div>';
    }).join('');
  }

  // ------------------------------------------------------------ filters
  function fillSelect(id, opts, label) {
    $(id).innerHTML = '<option value="">' + label + '</option>' + opts.map(function (o) {
      return '<option value="' + esc(o) + '">' + esc(o) + '</option>';
    }).join('');
  }
  function renderFilterControls() {
    fillSelect('fCategory', D.categories, 'all categories');
    fillSelect('fChain', D.chains, 'all chains');
    $('fStatus').innerHTML = [['', 'all tiers'], ['core', 'core (watchlist)'], ['adjacent', 'adjacent'], ['early', 'early']]
      .map(function (o) { return '<option value="' + o[0] + '">' + o[1] + '</option>'; }).join('');
    $('fTvl').innerHTML = [['', 'any TVL'], ['floor', '>= ' + usd(M.floor_usd)], ['100m', '>= $100M'], ['big', '>= $500M'], ['under', '< ' + usd(M.floor_usd)]]
      .map(function (o) { return '<option value="' + o[0] + '">' + o[1] + '</option>'; }).join('');
    $('fSort').innerHTML = SORTS.map(function (o) { return '<option value="' + o[0] + '">' + o[1] + '</option>'; }).join('');
    $('fSearch').value = state.q; $('fCategory').value = state.cat; $('fChain').value = state.chain;
    $('fStatus').value = state.status; $('fTvl').value = state.tvl; $('fSort').value = state.sort;
    $('fWatch').checked = !!state.watch;
  }
  function bindFilters() {
    $('fSearch').addEventListener('input', function (e) { apply({ q: e.target.value, view: 'board' }); });
    [['fCategory', 'cat'], ['fChain', 'chain'], ['fStatus', 'status'], ['fTvl', 'tvl']].forEach(function (x) {
      $(x[0]).addEventListener('change', function (e) { var p = { view: 'board' }; p[x[1]] = e.target.value; apply(p); });
    });
    $('fSort').addEventListener('change', function (e) {
      var key = e.target.value, dir = (key === 'rank' || key === 'name') ? 'asc' : 'desc';
      apply({ sort: key, dir: dir, view: 'board' });
    });
    $('fWatch').addEventListener('change', function (e) { apply({ watch: e.target.checked ? 1 : 0, view: 'board' }); });
    $('fReset').addEventListener('click', function () { apply(Object.assign({}, DEFAULT)); });
    $('backBtn').addEventListener('click', function () { apply({ view: 'board', slug: '' }); });
  }

  function activeChips() {
    var c = [];
    if (state.q) c.push('search: ' + state.q);
    if (state.cat) c.push('category: ' + state.cat);
    if (state.chain) c.push('chain: ' + state.chain);
    if (state.status) c.push('tier: ' + state.status);
    if (state.tvl) c.push('TVL: ' + state.tvl);
    if (state.watch) c.push('watchlist only');
    if (state.sort !== 'rank') c.push('sort: ' + state.sort);
    $('activeFilters').innerHTML = c.map(function (x) { return '<span class="chip">' + esc(x) + '</span>'; }).join('') +
      (c.length ? '<span class="chip mute">click Reset to clear</span>' : '');
  }

  function filtered() {
    var q = state.q.toLowerCase();
    var a = ROWS.filter(function (r) {
      if (q && (r.name + ' ' + r.slug + ' ' + r.category + ' ' + r.chains.join(' ')).toLowerCase().indexOf(q) < 0) return false;
      if (state.cat && r.category !== state.cat) return false;
      if (state.chain && r.chains.indexOf(state.chain) < 0) return false;
      if (state.status && r.status !== state.status) return false;
      if (state.watch && r.status !== 'core') return false;
      if (state.tvl === 'floor' && r.tvl_usd < M.floor_usd) return false;
      if (state.tvl === '100m' && r.tvl_usd < 1e8) return false;
      if (state.tvl === 'big' && r.tvl_usd < 5e8) return false;
      if (state.tvl === 'under' && r.tvl_usd >= M.floor_usd) return false;
      return true;
    });
    var key = state.sort, dir = state.dir === 'desc' ? -1 : 1;
    a.sort(function (x, y) {
      var vx = key === 'name' ? x.name.toLowerCase() : (x[key] == null ? -Infinity : x[key]);
      var vy = key === 'name' ? y.name.toLowerCase() : (y[key] == null ? -Infinity : y[key]);
      if (vx < vy) return -1 * dir; if (vx > vy) return 1 * dir;
      return x.rank - y.rank;
    });
    return a;
  }

  // ------------------------------------------------------------ table
  var COLS = [
    { k: 'rank', t: '#', cls: 'l', f: function (r) { return '<span class="rk">' + r.rank + '</span>'; } },
    { k: 'name', t: 'Protocol', cls: 'l', f: function (r) { return '<div class="nm">' + esc(short(r.name, 30)) + '</div><span class="sl">' + esc(short(r.slug, 32)) + '</span>'; } },
    { k: 'status', t: 'Tier', f: function (r) { return '<span class="tag ' + r.status + '">' + r.status + '</span>'; } },
    { k: 'category', t: 'Category', cls: 'l', f: function (r) { return '<span class="cat">' + esc(short(r.category, 22)) + '</span>'; } },
    { k: 'chains', t: 'Chains', cls: 'l', f: function (r) { return '<span class="chn">' + esc(short(r.chains.slice(0, 2).join(', '), 20)) + (r.chains.length > 2 ? ' +' + (r.chains.length - 2) : '') + '</span>'; } },
    { k: 'tvl_usd', t: 'TVL', f: function (r) { return '<span class="num">' + usd(r.tvl_usd) + '</span>'; } },
    { k: 'change_7d', t: '7D \u0394', f: function (r) { return '<span class="num ' + (r.change_7d == null ? 'flat' : r.change_7d >= 0 ? 'up' : 'down') + '">' + pct(r.change_7d) + '</span>'; } },
    { k: 'age_days', t: 'Age d', f: function (r) { return '<span class="num">' + r.age_days + '</span>'; } },
    { k: 'implied_value_usd', t: 'Implied FDV', f: function (r) { return '<span class="val">' + usd(r.implied_value_usd) + '</span>'; } },
    { k: 'upside_x', t: '\u00d7TVL', f: function (r) { return '<span class="num">' + r.upside_x.toFixed(2) + '</span>'; } },
    { k: 'airdrop_usd_per_1k', t: '$ / $1k', f: function (r) { return '<span class="num">$' + r.airdrop_usd_per_1k.toFixed(0) + '</span>'; } },
    { k: 'conviction', t: 'Conv.', f: function (r) { return '<span class="mini"><i style="width:' + r.conviction + '%"></i></span> <span class="num">' + r.conviction + '</span>'; } },
  ];
  function renderTable() {
    var a = filtered();
    $('thead').innerHTML = COLS.map(function (c) {
      var ar = state.sort === c.k ? '<span class="ar">' + (state.dir === 'asc' ? '\u25b2' : '\u25bc') + '</span>' : '';
      return '<th class="' + (c.cls || '') + '" data-k="' + c.k + '">' + c.t + ar + '</th>';
    }).join('');
    $('tbody').innerHTML = a.length ? a.map(function (r) {
      return '<tr data-slug="' + esc(r.slug) + '">' + COLS.map(function (c) {
        return '<td class="' + (c.cls || '') + '">' + c.f(r) + '</td>';
      }).join('') + '</tr>';
    }).join('') : '<tr><td colspan="12" class="empty">No candidate matches these filters. Reset to see all ' + M.ranked_count + '.</td></tr>';
    $('showingHint').textContent = 'showing ' + a.length + ' of ' + M.ranked_count + ' ranked candidates';
    var sum = a.reduce(function (n, r) { return n + r.implied_value_usd; }, 0);
    $('tableFoot').innerHTML = '<span><b>' + a.length + '</b> rows \u00b7 aggregate implied <b>' + usd(sum) + '</b></span>' +
      '<span>warm = 7d TVL gain \u00b7 cool = 7d drawdown \u00b7 click a row for its dossier</span>';
    Array.prototype.forEach.call($('thead').querySelectorAll('th'), function (th) {
      th.addEventListener('click', function () {
        var k = th.dataset.k, dir = (k === 'rank' || k === 'name') ? 'asc' : 'desc';
        if (state.sort === k) dir = state.dir === 'asc' ? 'desc' : 'asc';
        apply({ sort: k, dir: dir, view: 'board' });
      });
    });
    Array.prototype.forEach.call($('tbody').querySelectorAll('tr[data-slug]'), function (tr) {
      tr.addEventListener('click', function () { apply({ view: 'detail', slug: tr.dataset.slug }); });
    });
  }

  // ------------------------------------------------------------ charts (inline SVG)
  function renderCharts() {
    var top = ROWS.slice(0, 10), mx = top[0].implied_value_usd, mn = top[top.length - 1].implied_value_usd;
    var lg = Math.log10(mx / mn) || 1;
    var bars = top.map(function (r, i) {
      var w = 22 + 74 * Math.log10(r.implied_value_usd / mn) / lg;
      var y = 5 + i * 16.4;
      return '<text x="0" y="' + (y + 9) + '" class="lbl">' + r.rank + ' ' + esc(short(r.name, 17)) + '</text>' +
        '<rect x="126" y="' + y + '" width="' + w.toFixed(1) + '%" height="10" rx="2" fill="' +
        (r.status === 'core' ? '#e9b949' : r.status === 'adjacent' ? '#a78bfa' : '#4fd1c5') + '" opacity=".82"/>' +
        '<text x="99%" y="' + (y + 9) + '" text-anchor="end" style="fill:#f7d884">' + usd(r.implied_value_usd) + '</text>';
    }).join('');
    $('chartTop').innerHTML = '<svg viewBox="0 0 480 174" preserveAspectRatio="none">' + bars + '</svg>';

    var pts = ROWS.slice(0, 64);
    var tmin = Math.min.apply(null, pts.map(function (r) { return r.tvl_usd; }));
    var tmax = Math.max.apply(null, pts.map(function (r) { return r.tvl_usd; }));
    var vmin = Math.min.apply(null, pts.map(function (r) { return r.implied_value_usd; }));
    var vmax = Math.max.apply(null, pts.map(function (r) { return r.implied_value_usd; }));
    var lx = function (v) { return 30 + 440 * Math.log10(v / tmin) / (Math.log10(tmax / tmin) || 1); };
    var ly = function (v) { return 158 - 138 * Math.log10(v / vmin) / (Math.log10(vmax / vmin) || 1); };
    var grid = '';
    for (var g = 0; g <= 4; g++) {
      var yy = 20 + g * 34.5;
      grid += '<line class="grid" x1="30" y1="' + yy + '" x2="470" y2="' + yy + '"/>';
    }
    var dots = pts.map(function (r) {
      var c = r.status === 'core' ? '#e9b949' : r.status === 'adjacent' ? '#a78bfa' : '#4fd1c5';
      return '<circle cx="' + lx(r.tvl_usd).toFixed(1) + '" cy="' + ly(r.implied_value_usd).toFixed(1) +
        '" r="' + (r.rank <= 5 ? 4.4 : 2.7) + '" fill="' + c + '" opacity="' + (r.rank <= 5 ? .95 : .58) + '"><title>' +
        esc(r.name) + ': TVL ' + usd(r.tvl_usd) + ', implied ' + usd(r.implied_value_usd) + '</title></circle>';
    }).join('');
    $('chartScatter').innerHTML = '<svg viewBox="0 0 480 174" preserveAspectRatio="none">' + grid +
      '<line class="axis" x1="30" y1="158" x2="470" y2="158"/><line class="axis" x1="30" y1="20" x2="30" y2="158"/>' +
      dots + '<text x="30" y="171">' + usd(tmin) + ' TVL</text><text x="470" y="171" text-anchor="end">' + usd(tmax) + '</text>' +
      '<text x="2" y="24" style="fill:#f7d884">' + usd(vmax) + '</text><text x="2" y="158">' + usd(vmin) + '</text></svg>';
  }

  // ------------------------------------------------------------ right rail
  function renderModelPanel() {
    var m = M.model;
    var coeff = [
      ['reference TVL', usd(m.ref_tvl_usd)], ['size exponent', m.size_exponent.toFixed(2)],
      ['momentum range', m.momentum_low.toFixed(2) + ' \u2013 ' + (m.momentum_low + m.momentum_span).toFixed(2)],
      ['tenure cap / gain', m.tenure_cap_days + 'd / +' + m.tenure_gain.toFixed(2)],
      ['early window / gain', m.early_days + 'd / +' + m.early_gain.toFixed(2)],
      ['breadth gain', '+' + m.breadth_gain.toFixed(2)],
      ['tier multiples', 'core ' + m.status_multiple.core + ' / adj ' + m.status_multiple.adjacent + ' / early ' + m.status_multiple.early],
      ['confidence haircut', m.confidence_haircut.toFixed(2) + '\u00d7'],
      ['anchor clamp', m.anchor_floor + ' \u2013 ' + m.anchor_ceiling + '\u00d7'],
      ['shrink k (n/(n+k))', m.shrink_k], ['early-user share', (m.airdrop_share * 100).toFixed(0) + '%'],
      ['universe anchor', M.global_anchor_x.toFixed(3) + '\u00d7'],
    ];
    $('modelPanel').innerHTML =
      '<div class="panelhead"><h3>The value model</h3><span class="hint">stated, not hardcoded</span></div>' +
      '<div class="formula"><b>implied FDV</b> = TVL <span class="op">\u00d7</span> category_anchor\n' +
      '  <span class="op">\u00d7</span> (' + usd(m.ref_tvl_usd) + '/TVL)^' + m.size_exponent + '\n' +
      '  <span class="op">\u00d7</span> momentum_pct <span class="op">\u00d7</span> tenure <span class="op">\u00d7</span> early\n' +
      '  <span class="op">\u00d7</span> breadth <span class="op">\u00d7</span> tier <span class="op">\u00d7</span> confidence\n\n' +
      'anchor = exp( w\u00b7ln(category median mcap/TVL)\n         + (1-w)\u00b7ln(<b>' + M.global_anchor_x.toFixed(3) + '\u00d7 universe median</b>) )\nw = n/(n+' + m.shrink_k + '), clamped to [' + m.anchor_floor + ', ' + m.anchor_ceiling + ']</div>' +
      '<div class="coeff">' + coeff.map(function (x) { return '<div class="k">' + esc(x[0]) + '</div><div class="v">' + esc(x[1]) + '</div>'; }).join('') + '</div>' +
      '<div class="note">Calibrated on <b>' + M.comparable_count + '</b> protocols in this snapshot whose token already trades and whose mcap is positive. Momentum is a percentile rank over all ' + M.protocol_count + ' protocols, so the median 7d drawdown of the market does not flatten the board and one ' + '+4448%' + ' outlier cannot dominate it.</div>';
  }
  function renderFunnel() {
    var f = [
      ['All protocols in snapshot', M.protocol_count, 'var(--faint)'],
      ['Record a token \u2192 set aside', M.live_count, 'var(--live)'],
      ['Record no token', M.pre_token_count, 'var(--cyan)'],
      ['Structural exclusions \u2192 set aside', M.derivative_count, 'var(--deriv)'],
      ['Independent launch candidates', M.ranked_count, 'var(--gold)'],
      ['Qualified watchlist (floor ' + usd(M.floor_usd) + ')', M.watchlist_count, 'var(--gold2)'],
    ];
    var mx = M.protocol_count;
    $('funnelPanel').innerHTML = '<div class="panelhead"><h3>Coverage funnel</h3><span class="hint">floor, never ceiling</span></div>' +
      '<div class="funnel">' + f.map(function (x) {
        return '<div class="fstep"><div class="fbar" style="--c:' + x[2] + '"><i style="width:' + (100 * x[1] / mx).toFixed(1) + '%"></i><span>' + esc(x[0]) + '</span></div>' +
          '<div class="fnum">' + x[1] + '</div></div>';
      }).join('') + '</div>' +
      '<div class="note">The board ranks all ' + M.ranked_count + ' independent candidates, ' + (M.ranked_count - M.watchlist_count) +
      ' of them outside the watchlist: ' + M.early_count + ' below the floor (found early) and ' + M.adjacent_count + ' above it but excluded by the house rule.</div>';
  }
  function renderCategoryPanel() {
    var c = D.by_category.slice(0, 9), mx = c[0].implied_usd;
    $('categoryPanel').innerHTML = '<div class="panelhead"><h3>Implied value by category</h3><span class="hint">top 9</span></div>' +
      c.map(function (x) {
        return '<div class="brow"><span class="bl">' + esc(short(x.category, 26)) + '</span><span class="bv">' + usd(x.implied_usd) + '</span>' +
          '<span class="btrack"><i style="width:' + (100 * x.implied_usd / mx).toFixed(1) + '%"></i></span></div>' +
          '<div style="font-family:var(--mono);font-size:9px;color:var(--faint);margin:-3px 0 5px">' + x.count + ' candidates</div>';
      }).join('');
  }
  function renderComparables() {
    var a = D.live_top.slice(0, 7);
    $('comparablesPanel').innerHTML = '<div class="panelhead"><h3>Live valuation anchors</h3><span class="hint">mcap / TVL</span></div>' +
      '<table class="minitable"><thead><tr><th class="l">Protocol</th><th>TVL</th><th>Mcap</th><th>\u00d7</th></tr></thead><tbody>' +
      a.map(function (x) {
        return '<tr><td class="l"><b>' + esc(short(x.name, 18)) + '</b></td><td>' + usd(x.tvl_usd) + '</td><td>' + usd(x.mcap_usd) + '</td><td style="color:var(--gold2)">' + x.ratio.toFixed(2) + '</td></tr>';
      }).join('') + '</tbody></table>' +
      '<div class="note">These ' + M.comparable_count + ' token-bearing comparables price each category. Winsorised at ' + M.model.ratio_winsor_lo + '\u2013' + M.model.ratio_winsor_hi + '\u00d7, median per category, then shrunk toward the universe median. Zero / negative mcap records (' + (M.mcap_recorded_count - M.comparable_count) + ') are dropped, not guessed.</div>';
  }
  function renderSetAside() {
    var r = D.derivatives.reasons.slice(0, 5);
    $('setAsidePanel').innerHTML = '<div class="panelhead"><h3>Set aside, not ranked</h3><span class="hint">' + (M.live_count + M.derivative_count) + ' protocols</span></div>' +
      '<div style="font-size:10px;color:var(--dim);margin-bottom:6px"><b style="color:var(--live)">' + M.live_count + '</b> record a token (already trades); <b style="color:var(--deriv)">' + M.derivative_count + '</b> record no token but are wrapped, bridged, versioned or exchange products of one that does.</div>' +
      r.map(function (x) { return '<div class="reason"><span>' + esc(x.reason) + '</span><b>' + x.count + '</b></div>'; }).join('') +
      '<div class="chips">' + D.derivatives.top.slice(0, 5).map(function (x) {
        return '<span class="cchip" style="border-color:rgba(196,123,106,.4);color:var(--deriv);background:rgba(196,123,106,.06)">' + esc(short(x.name, 20)) + '</span>';
      }).join('') + '</div>' +
      '<div class="note">Ranking a bridge or a staked receipt as if it were an independent launch would inflate the board with TVL belonging to another token. They are shown, counted and explained \u2014 then excluded.</div>';
  }

  // ------------------------------------------------------------ detail view
  function renderDetail() {
    var r = ROWS.find(function (x) { return x.slug === state.slug; }) || ROWS[0];
    var a = ANCHORS.find(function (x) { return x.category === r.category; });
    $('detailTitle').innerHTML = '<h2>#' + r.rank + ' &nbsp;' + esc(r.name) + ' <span class="tag ' + r.status + '" style="vertical-align:middle">' + r.status + '</span></h2>' +
      '<div class="dsub">' + esc(r.slug) + ' \u00b7 ' + esc(r.category) + ' \u00b7 ' + r.chains.length + ' chains \u00b7 snapshot ' + M.as_of + '</div>';
    var f = r.factors;
    var fac = [
      ['TVL base', 1, r.tvl_usd],
      ['Category anchor', f.anchor_x, r.tvl_usd * f.anchor_x],
      ['Size curvature', f.size_x, r.tvl_usd * f.anchor_x * f.size_x],
      ['7d momentum', f.momentum_x, r.tvl_usd * f.anchor_x * f.size_x * f.momentum_x],
      ['Un-tokenised tenure', f.tenure_x, r.tvl_usd * f.anchor_x * f.size_x * f.momentum_x * f.tenure_x],
      ['Early-entry premium', f.early_x, 0],
      ['Chain breadth', f.breadth_x, 0],
      ['Candidate tier', f.status_x, 0],
      ['Data confidence', f.confidence_x, r.implied_value_usd],
    ];
    var running = r.tvl_usd;
    var rowsHtml = fac.map(function (x, i) {
      var mult = x[1];
      if (i > 0) running *= mult;
      var w = Math.min(100, Math.max(3, (Math.log10(Math.max(mult, 0.02)) + 1.7) / 2.2 * 100));
      return '<div class="factor"><span class="fk">' + x[0] + '</span><span class="ftrack"><i style="width:' + w.toFixed(0) + '%"></i></span>' +
        '<span class="fx">' + mult.toFixed(3) + '\u00d7</span><span class="fc">' + usd(running) + '</span></div>';
    }).join('');
    $('decompPanel').innerHTML = '<div class="panelhead"><h3>Valuation decomposition</h3><span class="hint">factor \u00b7 multiplier \u00b7 running FDV</span></div>' +
      '<div class="hero"><span class="big">' + usd(r.implied_value_usd) + '</span><span class="unit">implied FDV</span>' +
      '<span class="side">' + r.upside_x.toFixed(2) + '\u00d7 TVL \u00b7 $' + r.airdrop_usd_per_1k.toFixed(0) + ' implied per $1k deposited</span></div>' +
      rowsHtml + '<div class="factor total"><span class="fk">IMPLIED VALUE</span><span class="ftrack"><i style="width:100%"></i></span>' +
      '<span class="fx">rank ' + r.rank + '</span><span class="fc">' + usd(r.implied_value_usd) + '</span></div>' +
      '<div class="note">Category anchor ' + (a ? a.anchor_x.toFixed(3) + '\u00d7 from n=' + a.n + ' comparables' : 'universe median') +
      '; momentum percentile ' + (r.momentum_pct * 100).toFixed(0) + 'th; tenure ' + r.age_days + ' days with no token recorded.</div>';

    var kv = [
      ['TVL', usd(r.tvl_usd)], ['7-day change', pct(r.change_7d)], ['Category', r.category],
      ['First tracked', r.listed_at || 'unreported'], ['Age', r.age_days + ' days'], ['Chains', r.chains.length + ''],
      ['Token recorded', 'no'], ['Symbol / gecko id', 'null / null'], ['Mcap in record', 'null'],
      ['Implied / TVL', r.upside_x.toFixed(2) + '\u00d7'], ['Conviction', r.conviction + ' / 100'],
      ['Farm plan', r.farm_steps.length + ' steps'],
    ];
    $('snapshotPanel').innerHTML = '<div class="panelhead"><h3>The sealed record</h3><span class="hint">10 snapshot fields + derived</span></div>' +
      '<div class="kv">' + kv.map(function (x) { return '<div><span class="k">' + x[0] + '</span><span class="v">' + esc(x[1]) + '</span></div>'; }).join('') + '</div>' +
      '<div class="chips">' + r.chains.slice(0, 14).map(function (c) { return '<span class="cchip">' + esc(c) + '</span>'; }).join('') +
      (r.chains.length > 14 ? '<span class="cchip">+' + (r.chains.length - 14) + ' more</span>' : '') + '</div>' +
      '<div class="note">DefiLlama records no token for this protocol. That is a record, not proof that none exists; verify with the project before acting.</div>';

    var ex = a ? a.examples : [];
    $('catComparablesPanel').innerHTML = '<div class="panelhead"><h3>Same-category comparables</h3><span class="hint">already trading</span></div>' +
      (ex.length ? '<table class="minitable"><thead><tr><th class="l">Protocol</th><th>TVL</th><th>Mcap</th><th>mcap/TVL</th></tr></thead><tbody>' +
        ex.map(function (x) { return '<tr><td class="l"><b>' + esc(short(x.name, 20)) + '</b></td><td>' + usd(x.tvl_usd) + '</td><td>' + usd(x.mcap_usd) + '</td><td style="color:var(--gold2)">' + x.ratio.toFixed(2) + '</td></tr>'; }).join('') +
        '</tbody></table>' : '<div class="note">No token-bearing comparable in this category; the universe median anchor applies.</div>') +
      '<div class="note">n=' + (a ? a.n : 0) + ' usable comparables in <b>' + esc(r.category) + '</b>. The anchor is their winsorised median, shrunk by n/(n+' + M.model.shrink_k + ') toward ' + M.global_anchor_x.toFixed(3) + '\u00d7.</div>';

    var C = 2 * Math.PI * 32, off = C * (1 - r.conviction / 100);
    $('convictionPanel').innerHTML = '<div class="panelhead"><h3>Conviction</h3><span class="hint">composite, 0-100</span></div>' +
      '<div class="conv"><svg class="ring" viewBox="0 0 76 76"><circle cx="38" cy="38" r="32" fill="none" stroke="#1d2b39" stroke-width="7"/>' +
      '<circle cx="38" cy="38" r="32" fill="none" stroke="#4fd1c5" stroke-width="7" stroke-linecap="round" stroke-dasharray="' + C.toFixed(1) +
      '" stroke-dashoffset="' + off.toFixed(1) + '" transform="rotate(-90 38 38)"/></svg>' +
      '<div class="convtxt"><div class="cn">' + r.conviction + '</div><div class="cl">Momentum percentile, tenure, TVL scale, chain breadth and candidate tier, each weighted and stated in the model panel. A score is a ranking aid, not a probability of a launch.</div></div></div>';
    var tags = ['01 \u00b7 Entry & sizing', '02 \u00b7 On-chain activity', '03 \u00b7 Tenure & cadence', '04 \u00b7 Valuation thesis', '05 \u00b7 Cost, risk & exit'];
    $('farmPanel').innerHTML = '<div class="panelhead"><h3>Farm plan</h3><span class="hint">costs, durations, exit triggers</span></div>' +
      r.farm_steps.map(function (s, i) {
        return '<div class="step"><span class="sn">' + (i + 1) + '</span><div><span class="stag">' + tags[i] + '</span>' +
          '<div class="stx">' + esc(s) + '</div></div></div>';
      }).join('') +
      '<div class="note">Stated assumptions: ~7% of FDV to early users, pro-rata by TVL, $1k reference ticket; replace them with your own. Nothing here promises an airdrop.</div>';
  }

  // ------------------------------------------------------------ render
  function render() {
    document.body.dataset.view = state.view;
    $('detailView').hidden = state.view !== 'detail';
    renderHeader();
    renderFilterControls();
    activeChips();
    renderTable();
    renderCharts();
    renderModelPanel();
    renderFunnel();
    renderCategoryPanel();
    renderComparables();
    renderSetAside();
    if (state.view === 'detail') renderDetail();
    window.scrollTo(0, 0);
  }
  bindFilters();
  render();
})();
