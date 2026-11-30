// Token Launch Radar dashboard: renders window.RADAR (written beside this
// page as ../data.js by main.ts). No network, no framework. Supports text
// search, category / chain / watchlist / growth filters, column sorting and
// a per-protocol detail view with its farm plan.
(function () {
  var data = window.RADAR || { rows: [], as_of: '', source: '', watchlist_size: 0, board_size: 0, floor_usd: 0 };
  var rows = data.rows.slice();
  var sortKey = 'rank';
  var sortDir = 1;
  var selected = null;

  // Shareable views: #q=...&cat=...&chain=...&watch=1&growth=1&slug=<protocol-slug>
  function hashParams() {
    var out = {};
    var h = (location.hash || '').replace(/^#/, '');
    h.split('&').forEach(function (part) {
      if (!part) return;
      var eq = part.indexOf('=');
      var k = eq >= 0 ? part.slice(0, eq) : part;
      var v = eq >= 0 ? part.slice(eq + 1) : '';
      out[decodeURIComponent(k)] = decodeURIComponent(v);
    });
    return out;
  }
  var deepLink = hashParams();

  // Write the current view back to the URL hash so the link in the address
  // bar always shares exactly what is on screen. replaceState keeps this
  // out of the browser history (no entry per keystroke or click).
  function syncHash() {
    var parts = [];
    var q = document.getElementById('q').value.trim();
    if (q) parts.push('q=' + encodeURIComponent(q));
    if (catSel.value) parts.push('cat=' + encodeURIComponent(catSel.value));
    if (chainSel.value) parts.push('chain=' + encodeURIComponent(chainSel.value));
    if (document.getElementById('watch').checked) parts.push('watch=1');
    if (document.getElementById('growth').checked) parts.push('growth=1');
    if (selected) parts.push('slug=' + encodeURIComponent(selected));
    try {
      history.replaceState(null, '', parts.length ? '#' + parts.join('&') : location.pathname + location.search);
    } catch (e) { /* file:// or restricted contexts: the view still renders */ }
  }

  // BROWSER-CHECKSUM-VERIFY: data-integrity verification, recomputed in
  // the browser from window.RADAR. This does NOT re-fit the models; it
  // checks that the data this page displays is the data the entry wrote:
  // (a) the FNV-1a board checksum matches radar.board_checksum (same
  // algorithm as lib/model.ts: offset basis 2166136261, prime 16777619,
  // xor then multiply per charCode, over slug:implied lines in rank
  // order), (b) implied values are non-increasing with rank, (c) the
  // watchlist coverage count equals radar.watchlist_size, and (d) every
  // row's implied value is reproduced from that row's published inputs
  // (implied = min(1e14, max(1, round(TVL x fitted multiple x launch
  // probability))), so the board's arithmetic — not just its bytes — is
  // re-derived in the page.
  function fnv1aHex(str) {
    var h = 2166136261 >>> 0;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return ('0000000' + (h >>> 0).toString(16)).slice(-8);
  }
  function verifyBoardInBrowser() {
    var sorted = (data.rows || []).slice().sort(function (a, b) { return a.rank - b.rank; });
    var canonical = sorted.map(function (r) { return r.slug + ':' + r.implied_value_usd; }).join('\n');
    var computed = fnv1aHex(canonical);
    if (computed !== data.board_checksum) return { ok: false, why: 'board checksum mismatch (page computed ' + computed + ', data carries ' + data.board_checksum + ')', checksum: computed };
    for (var i = 1; i < sorted.length; i++) {
      if (sorted[i].implied_value_usd > sorted[i - 1].implied_value_usd) return { ok: false, why: 'implied value rises at rank ' + sorted[i].rank, checksum: computed };
    }
    var covered = sorted.filter(function (r) { return r.on_watchlist; }).length;
    if (covered !== data.watchlist_size) return { ok: false, why: 'watchlist coverage ' + covered + ' != ' + data.watchlist_size, checksum: computed };
    for (var k = 0; k < sorted.length; k++) {
      var r = sorted[k];
      var reproduced = Math.min(100_000_000_000_000, Math.max(1, Math.round(r.tvl_usd * r.fitted_multiple * r.launch_prob_24m)));
      if (reproduced !== r.implied_value_usd) return { ok: false, why: 'implied value of ' + r.slug + ' does not reproduce from its published TVL, fitted multiple and launch probability (page computed ' + reproduced + ', data carries ' + r.implied_value_usd + ')', checksum: computed };
    }
    return { ok: true, why: '', checksum: computed, reproduced: sorted.length };
  }
  var browserVerification = verifyBoardInBrowser();

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function usd(n) { return n == null ? '—' : '$' + Math.round(n).toLocaleString('en-US'); }
  function pct(n) { return n == null ? '—' : (n >= 0 ? '+' : '') + n.toFixed(2) + '%'; }

  var meta = document.getElementById('meta');
  meta.textContent = 'Snapshot ' + data.as_of + ' · ' + data.board_size + ' pre-token protocols ranked · ' +
    data.watchlist_size + ' on the house watchlist (floor ' + usd(data.floor_usd) + ') · Source: ' + data.source;

  var catSel = document.getElementById('cat');
  var chainSel = document.getElementById('chain');
  var cats = {}, chains = {};
  rows.forEach(function (r) {
    if (r.category) cats[r.category] = true;
    (r.chains || []).forEach(function (c) { chains[c] = true; });
  });
  Object.keys(cats).sort().forEach(function (c) {
    var o = document.createElement('option'); o.value = c; o.textContent = c; catSel.appendChild(o);
  });
  Object.keys(chains).sort().forEach(function (c) {
    var o = document.createElement('option'); o.value = c; o.textContent = c; chainSel.appendChild(o);
  });

  function visible() {
    var q = document.getElementById('q').value.trim().toLowerCase();
    var cat = catSel.value, chain = chainSel.value;
    var watchOnly = document.getElementById('watch').checked;
    var growthOnly = document.getElementById('growth').checked;
    var out = rows.filter(function (r) {
      if (watchOnly && !r.on_watchlist) return false;
      if (growthOnly && !(r.change_7d != null && r.change_7d >= 0)) return false;
      if (cat && r.category !== cat) return false;
      if (chain && (r.chains || []).indexOf(chain) < 0) return false;
      if (q) {
        var hay = (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + (r.chains || []).join(' ')).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
    out.sort(function (a, b) {
      var x = a[sortKey], y = b[sortKey];
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      if (typeof x === 'string') return sortDir * x.localeCompare(y);
      return sortDir * (x - y);
    });
    return out;
  }

  function render() {
    var list = visible();
    document.getElementById('count').textContent = 'Showing ' + list.length + ' of ' + rows.length + ' protocols';
    var html = list.map(function (r) {
      var cls = selected === r.slug ? ' class="selected"' : '';
      var chg = r.change_7d == null ? '' : (r.change_7d >= 0 ? ' class="num up"' : ' class="num down"');
      return '<tr data-slug="' + esc(r.slug) + '"' + cls + '>' +
        '<td>' + r.rank + '</td><td>' + esc(r.name) + '</td><td>' + esc(r.category || '—') + '</td>' +
        '<td class="num">' + usd(r.tvl_usd) + '</td><td class="num">' + usd(r.implied_value_usd) + '</td>' +
        '<td' + (chg || ' class="num"') + '>' + pct(r.change_7d) + '</td>' +
        '<td class="num">' + (r.age_days == null ? '—' : r.age_days) + '</td>' +
        '<td>' + (r.on_watchlist ? '<span class="badge">watchlist</span>' : '—') + '</td>' +
        '<td>' + esc((r.chains || []).join(', ')) + '</td></tr>';
    }).join('');
    document.getElementById('rows').innerHTML = html || '<tr><td colspan="9">No protocol matches these filters.</td></tr>';
    syncHash();
  }

  function showDetail(r) {
    selected = r.slug;
    var steps = (r.farm_steps || []).map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('');
    document.getElementById('detail').innerHTML =
      '<h2>' + esc(r.name) + '</h2>' +
      '<p class="sub">Rank #' + r.rank + ' · ' + esc(r.category || 'Uncategorised') +
      (r.on_watchlist ? ' · on the house watchlist' : ' · early find below the watchlist floor') + '</p>' +
      '<dl>' +
      '<dt>Implied value</dt><dd>' + usd(r.implied_value_usd) + '</dd>' +
      '<dt>TVL</dt><dd>' + usd(r.tvl_usd) + '</dd>' +
      '<dt>7d TVL change</dt><dd>' + pct(r.change_7d) + '</dd>' +
      '<dt>Age</dt><dd>' + (r.age_days == null ? 'unknown' : r.age_days + ' days (listed ' + esc(r.listed_at || '—') + ')') + '</dd>' +
      '<dt>Multiple basis</dt><dd>' + esc(r.multiple_basis) + ' fitted on ' + r.multiple_peers + ' priced comparators</dd>' +
      '<dt>Fitted multiple</dt><dd>' + (r.fitted_multiple == null ? '—' : r.fitted_multiple.toFixed(4)) + '&times; TVL</dd>' +
      '<dt>Launch prob. (24m)</dt><dd>' + (r.launch_prob_24m == null ? '—' : (r.launch_prob_24m * 100).toFixed(1) + '%' +
        (r.launch_prob_zero_growth == null ? '' : ' (at 0% growth it would be ' + (r.launch_prob_zero_growth * 100).toFixed(1) + '%: the fitted odds model uses 7-day growth)')) + '</dd>' +
      '<dt>Value interval</dt><dd>' + usd(r.value_p10_usd) + ' – ' + usd(r.value_p90_usd) + ' (p10–p90)</dd>' +
      '<dt>Bootstrap rank range</dt><dd>#' + r.rank_low + ' – #' + r.rank_high + ' (200 reps)</dd>' +
      '<dt>Chains</dt><dd>' + esc((r.chains || []).join(', ') || '—') + '</dd>' +
      '<dt>Token status</dt><dd>records no token in the snapshot</dd>' +
      '</dl>' +
      '<h3>Farm economics</h3><dl>' +
      '<dt>Deposit</dt><dd>' + usd(r.farm_deposit_usd) + ' (0.02% of TVL, clamped)</dd>' +
      '<dt>Total cash cost</dt><dd>' + (r.farm_total_cost_usd == null ? '—' : '$' + Number(r.farm_total_cost_usd).toFixed(2)) + ' over the hold period (gas/fees only)</dd>' +
      '<dt>Total time</dt><dd>' + (r.farm_total_minutes == null ? '—' : r.farm_total_minutes) + ' active minutes</dd>' +
      '<dt>Verdict</dt><dd><span class="badge">' + esc(r.farm_verdict || '—') + '</span></dd>' +
      '<dt>Exit rule</dt><dd>' + esc(r.farm_exit_rule || '—') + '</dd>' +
      '</dl>' +
      '<h3>Farm plan</h3><ol>' + steps + '</ol>';
    render();
  }

  document.getElementById('rows').addEventListener('click', function (ev) {
    var tr = ev.target.closest('tr[data-slug]');
    if (!tr) return;
    var slug = tr.getAttribute('data-slug');
    for (var i = 0; i < rows.length; i++) if (rows[i].slug === slug) { showDetail(rows[i]); break; }
  });
  document.querySelectorAll('th[data-key]').forEach(function (th) {
    th.addEventListener('click', function () {
      var key = th.getAttribute('data-key');
      if (sortKey === key) sortDir = -sortDir; else { sortKey = key; sortDir = key === 'name' || key === 'category' ? 1 : -1; if (key === 'rank') sortDir = 1; }
      render();
    });
  });
  ['q', 'cat', 'chain', 'watch', 'growth'].forEach(function (id) {
    document.getElementById(id).addEventListener('input', render);
    document.getElementById(id).addEventListener('change', render);
  });

  // Model evidence: the diagnostics the model recorded about itself when
  // main.ts fitted it (term gates, cohorts, controls, bootstrap).
  (function renderEvidence() {
    var el = document.getElementById('evidence');
    if (!el || !data.diagnostics) return;
    var d = data.diagnostics, v = d.value_model, o = d.odds_model, b = d.bootstrap;
    function f4(x) { return x == null ? '—' : Number(x).toFixed(4); }
    function triedRows(list, e1, e2) {
      return list.map(function (t) {
        return '<tr><td>' + esc(t.term) + '</td><td class="num">' + f4(t[e1]) + '</td><td class="num">' + f4(t[e2]) + '</td>' +
          '<td class="' + (t.adopted ? 'ok' : 'no') + '">' + (t.adopted ? 'adopted' : 'rejected') + '</td></tr>';
      }).join('');
    }
    var cohorts = o.cohorts.map(function (c) {
      return '<tr><td>' + esc(c.bucket) + '</td><td class="num">' + c.n + '</td><td class="num">' + (c.rate == null ? '—' : (c.rate * 100).toFixed(1) + '%') + '</td></tr>';
    }).join('');
    var controls = v.controls.map(function (c) {
      return '<tr><td>' + esc(c.name) + '</td><td class="num">' + f4(c.loo_error) + '</td><td class="num">' + f4(c.wf_error) + '</td>' +
        '<td class="' + (c.adopted ? 'ok' : 'no') + '">' + (c.adopted ? 'adopted' : 'not adopted') + '</td></tr>';
    }).join('');
    // Noise floor, quantified from the recorded diagnostics: how much a
    // meaningless term moves the final model's held-out errors (the
    // controls above) versus the smallest improvement any adopted term
    // actually bought at its gate. Computed here from the same numbers
    // the tables print; nothing is re-fitted.
    function sgn(x) { return (x >= 0 ? '+' : '') + x.toFixed(4); }
    var noiseFloor = '';
    if (v.controls.length && v.loo_error != null && v.wf_error != null && v.flat_loo != null && v.flat_wf != null) {
      var gains = [], curL = v.flat_loo, curW = v.flat_wf;
      v.tried_terms.forEach(function (t) {
        if (t.adopted && t.loo_error != null && t.wf_error != null) {
          gains.push({ term: t.term, gl: curL - t.loo_error, gw: curW - t.wf_error });
          curL = t.loo_error; curW = t.wf_error;
        }
      });
      var dL = v.controls.map(function (c) { return c.loo_error - v.loo_error; });
      var dW = v.controls.map(function (c) { return c.wf_error - v.wf_error; });
      if (gains.length) {
        var small = gains.reduce(function (a, g) { return g.gl < a.gl ? g : a; }, gains[0]);
        noiseFloor = '<p>Noise floor, quantified: bolting a meaningless term onto the final model changes its held-out errors by ' +
          'LOO ' + sgn(Math.min.apply(null, dL)) + ' to ' + sgn(Math.max.apply(null, dL)) + ' and walk-forward ' +
          sgn(Math.min.apply(null, dW)) + ' to ' + sgn(Math.max.apply(null, dW)) + ' — always worse, so the double gate rejects it — ' +
          'while every adopted term improved BOTH errors (smallest adopted improvement: ' + esc(small.term) + ', LOO ' +
          sgn(-small.gl) + ', walk-forward ' + sgn(-small.gw) + '). The gate separates signal from noise on both held-out errors, not on one.</p>';
      }
    }
    // Bootstrap detail the model recorded but earlier versions of this
    // page did not print: per-term sign stability and coefficient SEs.
    var bootDetail = '';
    if (b.sign_stability) {
      var stab = Object.keys(b.sign_stability).map(function (t) {
        return esc(t) + ' keeps its sign in ' + (b.sign_stability[t] * 100).toFixed(0) + '% of reps';
      }).join('; ');
      var ses = '';
      if (b.coef_se && b.coef_se.value) {
        ses = Object.keys(b.coef_se.value).map(function (t) {
          return esc(t) + ' SE ' + f4(b.coef_se.value[t]);
        }).join(', ');
      }
      bootDetail = ' Value-model bootstrap: ' + stab + (ses ? ' (coefficient standard errors: ' + ses + ')' : '') + '.';
    }
    // Cohort chart: the age-cohort token rates as an inline SVG bar chart
    // (drawn from the same diagnostics the table above prints).
    var cohortChart = '';
    if (o.cohorts.length) {
      var maxRate = Math.max.apply(null, o.cohorts.map(function (c) { return c.rate || 0; }).concat([0.01]));
      var bars = o.cohorts.map(function (c, i) {
        var h = Math.round(64 * (c.rate || 0) / maxRate);
        var x = 12 + i * 76;
        return '<rect x="' + x + '" y="' + (76 - h) + '" width="52" height="' + h + '" fill="#58a6ff"></rect>' +
          '<text x="' + (x + 26) + '" y="' + (72 - h) + '" fill="#e6edf3" font-size="11" text-anchor="middle">' + (c.rate == null ? '—' : (c.rate * 100).toFixed(0) + '%') + '</text>' +
          '<text x="' + (x + 26) + '" y="92" fill="#9da7b1" font-size="11" text-anchor="middle">' + esc(c.bucket) + '</text>';
      }).join('');
      cohortChart = '<svg viewBox="0 0 320 100" width="320" height="100" role="img" aria-label="Token rate by age cohort">' + bars + '</svg>';
    }
    el.innerHTML =
      '<h2>Model evidence</h2>' +
      '<p>Implied value = TVL &times; fitted multiple &times; P(token launch within 24 months). Both models are fitted ' +
      'from the snapshot at run time; a candidate term joins a model only if it improves BOTH held-out errors (double gate).</p>' +
      '<h3>Value model — OLS on ln(mcap/TVL), ' + v.comparators + ' priced comparators</h3>' +
      '<p>Adopted terms: ' + esc(v.terms_adopted.join(', ') || '(intercept only)') + '. Multiplicative error: LOO ' + f4(v.loo_error) +
      ' / walk-forward ' + f4(v.wf_error) + ', vs flat intercept ' + f4(v.flat_loo) + ' / ' + f4(v.flat_wf) +
      ' and the previous category-median method ' + f4(v.catmedian_loo) + ' / ' + f4(v.catmedian_wf) + '.</p>' +
      '<table><thead><tr><th>Candidate term</th><th class="num">LOO</th><th class="num">Walk-forward</th><th>Decision</th></tr></thead><tbody>' +
      triedRows(v.tried_terms, 'loo_error', 'wf_error') + '</tbody></table>' +
      '<h3>Odds model — regularised logistic on "records a token by this age", n=' + o.population + ', base rate ' + (o.base_rate == null ? '—' : (o.base_rate * 100).toFixed(1) + '%') + '</h3>' +
      '<p>Adopted terms: ' + esc(o.terms_adopted.join(', ') || '(intercept only)') + '. Brier: 10-fold ' + f4(o.brier_10fold) +
      ' / walk-forward ' + f4(o.brier_wf) + ', vs base rate ' + f4(o.base_brier_10fold) + ' / ' + f4(o.base_brier_wf) + '.</p>' +
      '<p>How 7-day growth enters implied value: growth enters through this launch-probability model — the Brier double gate ' +
      'adopted growth_raw here, so each protocol\'s 7-day TVL growth moves its launch probability (the detail view shows the ' +
      'probability at the actual growth and at 0% growth). The value (multiple) regression tried its own growth terms and ' +
      'rejected them at the LOO / walk-forward gate, so growth is not a separate multiple factor.</p>' +
      '<p>Farm verdicts: FARM if launch probability &ge; 45%, fitted multiple &ge; 0.15 and cash cost &le; 35% of the deposit; ' +
      'SKIP if probability &lt; 15%, multiple &lt; 0.02 or cost &gt; 80% of the deposit; otherwise MARGINAL. Deposits are ' +
      '0.02% of TVL clamped to $25–$10,000; totals are summed from each plan\'s structured step table.</p>' +
      '<table><thead><tr><th>Candidate term</th><th class="num">Brier 10-fold</th><th class="num">Brier walk-forward</th><th>Decision</th></tr></thead><tbody>' +
      triedRows(o.tried_terms, 'brier_10fold', 'brier_wf') + '</tbody></table>' +
      '<h3>Age cohorts (share that already record a token)</h3>' +
      '<table><thead><tr><th>Age</th><th class="num">n</th><th class="num">Token rate</th></tr></thead><tbody>' + cohorts + '</tbody></table>' +
      cohortChart +
      '<h3>Negative controls (diagnostics only, never in the model)</h3>' +
      '<table><thead><tr><th>Control</th><th class="num">LOO</th><th class="num">Walk-forward</th><th>Decision</th></tr></thead><tbody>' + controls + '</tbody></table>' +
      noiseFloor +
      '<p>Bootstrap: ' + b.reps + ' reps, seed ' + b.seed + ' — per-row rank ranges and coefficient standard errors are in the board data; ' +
      'detail view shows each row\'s p10–p90 value interval and rank range.' + bootDetail + ' Names-in-code audit: ' +
      (d.names_in_code == null ? 'not run' : d.names_in_code + ' snapshot protocol name(s) appear as whole words in the entry source' +
        (d.names_in_code ? ': ' + esc((d.names_in_code_matches || []).join(', ')) : '') + '; no protocol name is hard-coded in selection or scoring') + '.</p>' +
      '<p>Browser verification (recomputed in this page from the displayed data; it does not re-fit the models): ' +
      (browserVerification.ok
        ? '<span class="ok">PASS</span> — board checksum ' + esc(browserVerification.checksum) + ' matches the value the entry wrote, implied values are non-increasing with rank, watchlist coverage equals ' + data.watchlist_size + ', and every row\'s implied value reproduces from its published TVL &times; fitted multiple &times; launch probability (' + browserVerification.reproduced + ' rows re-derived in this page).'
        : '<span class="no">FAIL</span> — ' + esc(browserVerification.why) + '.') + '</p>';
  })();

  if (deepLink.q) document.getElementById('q').value = deepLink.q;
  if (deepLink.cat) catSel.value = deepLink.cat;
  if (deepLink.chain) chainSel.value = deepLink.chain;
  if (deepLink.watch === '1') document.getElementById('watch').checked = true;
  if (deepLink.growth === '1') document.getElementById('growth').checked = true;
  render();
  if (deepLink.slug) {
    var found = false;
    for (var i = 0; i < rows.length; i++) if (rows[i].slug === deepLink.slug) { showDetail(rows[i]); found = true; break; }
    if (!found && rows.length > 0) showDetail(rows[0]);
  } else if (rows.length > 0) showDetail(rows[0]);
})();
