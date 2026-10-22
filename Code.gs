/**
 * Deep Dive Tool 2.0: główny punkt wejścia aplikacji webowej
 */
function doGet() {
  // Przy "Execute as: User accessing" wymusza okno zgody, jeśli ktoś nie zaznaczył BigQuery
  ScriptApp.requireAllScopes(ScriptApp.AuthMode.FULL);
  return HtmlService.createTemplateFromFile('Index')
      .evaluate()
      .setTitle('Deep Dive 2.0')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/**
 * Uruchom raz z edytora, jeśli pojawia się błąd "You do not have permission to call
 * bigquery.jobs.insert": wymusza ponowne okno zgody na wszystkie uprawnienia.
 */
function authorize() {
  ScriptApp.requireAllScopes(ScriptApp.AuthMode.FULL);
  Logger.log('OK, all scopes granted.');
}

/**
 * Dane startowe dla UI: lista partnerów, konfiguracja źródeł, kurs, tryb admina.
 */
function getAppInit() {
  return {
    partners: getPartnerList_(),
    sources: getSourcesConfig(),
    eurPln: getEurPln_(),
    isAdmin: isAdmin_(),
    metricReliableFrom: DD_METRIC_RELIABLE_FROM,
    tiers: DD_TIER_ORDER,
    tierCities: DD_TIERS
  };
}

function getPartnerList_() {
  var cache = CacheService.getScriptCache();
  var cached = cacheGetLarge_(cache, 'partners_v1');
  if (cached) return cached;

  var run = bqRunAll_({
    partners: { sql: partnerListQuery_(), params: [bqParam_('country', 'STRING', DD_COUNTRY)] }
  });
  if (run.errors.partners) throw new Error('Partner list: ' + run.errors.partners);
  var list = run.results.partners.map(function(r) {
    return { name: r.store_name, segmentation: r.segmentation, orders90d: r.orders_90d, addresses: r.addresses };
  });
  cachePutLarge_(cache, 'partners_v1', list, 21600);
  return list;
}

function getSourcesConfig() {
  var out = {};
  Object.keys(DD_SOURCES).forEach(function(key) {
    out[key] = {
      label: DD_SOURCES[key].label,
      table: DD_SOURCES[key].table,
      reliableFrom: getReliableFrom_(key),
      defaultReliableFrom: DD_SOURCES[key].reliableFrom
    };
  });
  return out;
}

/**
 * Główne zapytanie Deep Dive.
 * req = {filterMode: 'name'|'store_id'|'address_id', values: [..],
 *        curFrom, curTo, cmpFrom, cmpTo: 'YYYY-MM-DD', forceRefresh: bool}
 */
function getDeepDive(req) {
  validateRequest_(req);
  var values = req.values.map(function(v) { return String(v).trim(); }).filter(String);

  var cache = CacheService.getScriptCache();
  var cacheKey = 'dd5_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(
    Utilities.DigestAlgorithm.MD5,
    JSON.stringify([req.filterMode, values, req.curFrom, req.curTo, req.cmpFrom, req.cmpTo])));
  if (!req.forceRefresh) {
    var cached = cacheGetLarge_(cache, cacheKey);
    if (cached) return withCurrency_(cached);
  }

  var params = [
    bqParam_('country', 'STRING', DD_COUNTRY),
    bqParam_('cur_from', 'DATE', req.curFrom),
    bqParam_('cur_to', 'DATE', req.curTo),
    bqParam_('cmp_from', 'DATE', req.cmpFrom),
    bqParam_('cmp_to', 'DATE', req.cmpTo),
    bqParam_('filter_mode', 'STRING', req.filterMode),
    bqParam_('filter_values', 'STRING', values, true)
  ];

  var run = bqRunAll_({
    orders: { sql: ordersQuery_(), params: params },
    fx: { sql: fxQuery_(), params: params },
    promo: { sql: promoQuery_(), params: params },
    ads: { sql: adsQuery_(), params: params },
    funnel: { sql: funnelQuery_(), params: params },
    ops: { sql: opsQuery_(), params: params },
    menu: { sql: menuQuery_(), params: params },
    branch_orders: { sql: branchOrdersQuery_(), params: params },
    branch_promo: { sql: branchPromoQuery_(), params: params },
    branch_ops: { sql: branchOpsQuery_(), params: params },
    customers: { sql: customersQuery_(), params: params }
  });

  var periods = {
    current: { from: req.curFrom, to: req.curTo },
    comparison: { from: req.cmpFrom, to: req.cmpTo }
  };

  // Kwoty EUR -> PLN kursem z tego samego dnia (fallback: kurs z Settings)
  var fxByDay = {};
  (run.results.fx || []).forEach(function(r) { if (r.eur_pln) fxByDay[r.d] = r.eur_pln; });
  ['promo', 'ads'].forEach(function(key) { convertRowsDaily_(run.results[key], fxByDay, getEurPln_()); });

  var sections = {};
  Object.keys(DD_SOURCES).forEach(function(key) {
    var rows = run.results[key];
    // Menu nie ma wierszy dziennych: oddajemy produkty per okres
    var data = !rows ? null : (key === 'menu' ? { products: rows } : aggregate_(rows));
    var avail = availability_(key, periods);
    // Brak jakichkolwiek wierszy w okresie = "no data", a nie 0 (np. tabela przestała się odświeżać)
    if (data) {
      Object.keys(avail).forEach(function(p) {
        var has = key === 'menu' ? rows.some(function(r) { return r.period === p; }) : !!data.totals[p];
        if (avail[p].status !== 'unavailable' && !has) avail[p].status = 'nodata';
      });
    }
    sections[key] = { availability: avail, error: run.errors[key] || null, data: data };
  });

  var branches = mergeBranches_(run, periods, fxByDay);
  // Sekcje pochodne (bez danych dziennych): unikalni klienci i aktywne sklepy
  sections.customers = {
    availability: JSON.parse(JSON.stringify(sections.orders.availability)),
    error: run.errors.customers || null,
    data: run.results.customers ? periodTotals_(run.results.customers) : null
  };
  sections.stores = {
    availability: JSON.parse(JSON.stringify(sections.orders.availability)),
    error: run.errors.branch_orders || null,
    data: run.results.branch_orders ? storeCounts_(branches) : null
  };

  var fxDays = Object.keys(fxByDay).filter(function(d) { return d >= req.curFrom && d <= req.curTo; });
  var out = {
    request: { filterMode: req.filterMode, values: values, periods: periods },
    generatedAt: new Date().toISOString(),
    sections: sections,
    branches: branches,
    fx: {
      daily: !run.errors.fx && fxDays.length > 0,
      avgCurrent: fxDays.length ? fxDays.reduce(function(a, d) { return a + fxByDay[d]; }, 0) / fxDays.length : null,
      error: run.errors.fx || null
    }
  };
  cachePutLarge_(cache, cacheKey, out, 3600);
  return withCurrency_(out);
}

/**
 * Wiersze per okres (tier = null -> suma) -> kształt jak aggregate_ (totals, tiers), bez dziennych.
 */
function periodTotals_(rows) {
  var totals = {}, tiers = {};
  rows.forEach(function(r) {
    var vals = {};
    Object.keys(r).forEach(function(k) { if (typeof r[k] === 'number') vals[k] = r[k]; });
    if (r.tier === null || r.tier === undefined) totals[r.period] = vals;
    else { tiers[r.period] = tiers[r.period] || {}; tiers[r.period][r.tier] = vals; }
  });
  return { totals: totals, tiers: tiers, daily: {} };
}

function tierOfCity_(code) {
  for (var t in DD_TIERS) if (DD_TIERS[t].indexOf(code) !== -1) return t;
  return 'SMALL';
}

/**
 * Aktywne sklepy = adresy z >= 1 dostarczonym zamówieniem w okresie.
 * New = aktywne teraz, nieaktywne w porównaniu; churned = odwrotnie (tylko dla okresu bieżącego).
 */
function storeCounts_(branches) {
  var active = {};
  ['current', 'comparison'].forEach(function(p) {
    active[p] = {};
    (branches[p] || []).forEach(function(b) { if (b.orders > 0) active[p][b.address_id] = tierOfCity_(b.city_code); });
  });
  var totals = {}, tiers = {};
  var bump = function(p, tier, k) {
    totals[p] = totals[p] || {}; tiers[p] = tiers[p] || {}; tiers[p][tier] = tiers[p][tier] || {};
    totals[p][k] = (totals[p][k] || 0) + 1;
    tiers[p][tier][k] = (tiers[p][tier][k] || 0) + 1;
  };
  Object.keys(active.current).forEach(function(a) {
    bump('current', active.current[a], 'active_stores');
    if (!active.comparison[a]) bump('current', active.current[a], 'new_stores');
  });
  Object.keys(active.comparison).forEach(function(a) {
    bump('comparison', active.comparison[a], 'active_stores');
    if (!active.current[a]) bump('current', active.comparison[a], 'churned_stores');
  });
  ['current', 'comparison'].forEach(function(p) {
    totals[p] = totals[p] || {};
    ['active_stores', 'new_stores', 'churned_stores'].forEach(function(k) { if (p === 'current' && !totals[p][k]) totals[p][k] = 0; });
  });
  return { totals: totals, tiers: tiers, daily: {} };
}

/**
 * Łączy zamówienia, promo i operacje per oddział: {current: [..], comparison: [..], errors: {..}}.
 * Kwoty promo (EUR) przeliczane średnim dziennym kursem z okresu.
 */
function mergeBranches_(run, periods, fxByDay) {
  var out = { errors: {} };
  ['branch_orders', 'branch_promo', 'branch_ops'].forEach(function(k) { if (run.errors[k]) out.errors[k] = run.errors[k]; });
  Object.keys(periods).forEach(function(p) {
    var days = Object.keys(fxByDay).filter(function(d) { return d >= periods[p].from && d <= periods[p].to; });
    var fx = days.length ? days.reduce(function(a, d) { return a + fxByDay[d]; }, 0) / days.length : getEurPln_();
    var map = {};
    var merge = function(rows) {
      (rows || []).forEach(function(r) {
        if (r.period !== p) return;
        var b = map[r.address_id] = map[r.address_id] || { address_id: r.address_id };
        Object.keys(r).forEach(function(k) {
          if (k === 'period' || k === 'address_id') return;
          if (/_eur$/.test(k)) b[k.replace(/_eur$/, '_pln')] = (r[k] || 0) * fx;
          else b[k] = r[k];
        });
      });
    };
    merge(run.results.branch_orders);
    merge(run.results.branch_promo);
    merge(run.results.branch_ops);
    out[p] = Object.keys(map).map(function(k) { return map[k]; });
  });
  return out;
}

function validateRequest_(req) {
  if (!req) throw new Error('Missing request.');
  if (['name', 'store_id', 'address_id'].indexOf(req.filterMode) === -1) throw new Error('Invalid filter mode.');
  if (!req.values || !req.values.length) throw new Error('Select a partner or paste IDs.');
  ['curFrom', 'curTo', 'cmpFrom', 'cmpTo'].forEach(function(k) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(req[k] || '')) throw new Error('Invalid date: ' + k);
  });
  if (req.curFrom > req.curTo || req.cmpFrom > req.cmpTo) throw new Error('"From" date is after "To" date.');
}

/**
 * Czy dane źródła są wiarygodne w danym okresie:
 * 'ok' | 'partial' (okres zaczyna się przed reliableFrom) | 'unavailable' (cały okres przed).
 * getDeepDive dodatkowo ustawia 'nodata', gdy źródło nie zwróciło żadnego wiersza w okresie.
 */
function availability_(key, periods) {
  var from = getReliableFrom_(key);
  var out = {};
  Object.keys(periods).forEach(function(p) {
    var per = periods[p];
    var status = 'ok';
    if (from && per.to < from) status = 'unavailable';
    else if (from && per.from < from) status = 'partial';
    out[p] = { status: status, reliableFrom: from };
  });
  return out;
}

/**
 * Wiersze dzienne (period, d, tier, metryki...) -> sumy per okres, per tier i serie dzienne.
 */
function aggregate_(rows) {
  var totals = {}, tiers = {}, daily = {};
  var add = function(target, row) {
    Object.keys(row).forEach(function(k) {
      if (k === 'period' || k === 'd' || k === 'tier') return;
      if (typeof row[k] !== 'number') return;
      target[k] = (target[k] || 0) + row[k];
    });
  };
  rows.forEach(function(r) {
    var p = r.period;
    totals[p] = totals[p] || {};
    tiers[p] = tiers[p] || {};
    tiers[p][r.tier] = tiers[p][r.tier] || {};
    daily[p] = daily[p] || {};
    daily[p][r.d] = daily[p][r.d] || { d: r.d };
    add(totals[p], r);
    add(tiers[p][r.tier], r);
    add(daily[p][r.d], r);
  });
  Object.keys(daily).forEach(function(p) {
    daily[p] = Object.keys(daily[p]).sort().map(function(d) { return daily[p][d]; });
  });
  return { totals: totals, tiers: tiers, daily: daily };
}

/**
 * Wiersze dzienne: dla każdego pola *_eur dopisuje *_pln kursem z danego dnia
 * (dzień bez kursu -> kurs z Settings).
 */
function convertRowsDaily_(rows, fxByDay, fallback) {
  (rows || []).forEach(function(r) {
    var fx = fxByDay[r.d] || fallback;
    Object.keys(r).forEach(function(k) {
      if (typeof r[k] === 'number' && /_eur$/.test(k)) r[k.replace(/_eur$/, '_pln')] = r[k] * fx;
    });
  });
}

/**
 * Fallback: tam, gdzie brakuje *_pln (brak kursu dziennego), liczy je kursem z Settings.
 */
function withCurrency_(out) {
  var fx = getEurPln_();
  var convert = function(obj) {
    if (!obj || typeof obj !== 'object') return;
    if (Array.isArray(obj)) { obj.forEach(convert); return; }
    Object.keys(obj).forEach(function(k) {
      var v = obj[k];
      var plnKey = k.replace(/_eur$/, '_pln');
      if (typeof v === 'number' && /_eur$/.test(k)) { if (obj[plnKey] === undefined) obj[plnKey] = v * fx; }
      else if (v && typeof v === 'object') convert(v);
    });
  };
  Object.keys(out.sections || {}).forEach(function(k) { convert(out.sections[k].data); });
  out.eurPln = fx;
  return out;
}

/**
 * Ustawienia (tylko admin): kurs EUR/PLN i daty reliableFrom per źródło.
 * settings = {eurPln: 4.27, reliableFrom: {ads: '2026-01-15', promo: 'none', ...}}
 */
function saveSettings(settings) {
  if (!isAdmin_()) throw new Error('Only admins can change settings.');
  var props = PropertiesService.getScriptProperties();
  if (settings.eurPln !== undefined && settings.eurPln !== '') {
    var fx = parseFloat(settings.eurPln);
    if (isNaN(fx) || fx < 3 || fx > 6) throw new Error('EUR/PLN looks wrong: ' + settings.eurPln);
    props.setProperty('EUR_PLN', String(fx));
  }
  Object.keys(settings.reliableFrom || {}).forEach(function(key) {
    if (!DD_SOURCES[key]) return;
    var v = settings.reliableFrom[key];
    if (v === '' || v === null) props.deleteProperty('RELIABLE_FROM_' + key);
    else if (v === 'none' || /^\d{4}-\d{2}-\d{2}$/.test(v)) props.setProperty('RELIABLE_FROM_' + key, v);
    else throw new Error('Invalid date for ' + key + ': ' + v);
  });
  return { sources: getSourcesConfig(), eurPln: getEurPln_() };
}

/**
 * CacheService ma limit 100 KB na klucz: dzielimy JSON na kawałki.
 */
function cachePutLarge_(cache, key, obj, ttl) {
  try {
    var json = JSON.stringify(obj);
    var size = 90000;
    var n = Math.ceil(json.length / size);
    if (n > 50) return;
    var map = {};
    map[key] = String(n);
    for (var i = 0; i < n; i++) map[key + '_' + i] = json.substr(i * size, size);
    cache.putAll(map, ttl);
  } catch (e) {
    // cache jest tylko optymalizacją
  }
}

function cacheGetLarge_(cache, key) {
  try {
    var n = parseInt(cache.get(key), 10);
    if (!n) return null;
    var keys = [];
    for (var i = 0; i < n; i++) keys.push(key + '_' + i);
    var parts = cache.getAll(keys);
    var json = '';
    for (var j = 0; j < n; j++) {
      if (parts[keys[j]] === undefined) return null;
      json += parts[keys[j]];
    }
    return JSON.parse(json);
  } catch (e) {
    return null;
  }
}
