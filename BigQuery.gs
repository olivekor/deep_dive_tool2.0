/**
 * Pomocnicze funkcje BigQuery: uruchamianie kilku zapytań równolegle,
 * czekanie na wyniki i zamiana wierszy na obiekty.
 */
var DD_MAX_WAIT_MS = 300000; // 5 min, poniżej limitu wykonania Apps Script
var DD_POLL_MS = 1500;

/**
 * Parametr nazwany dla BigQuery. type: STRING | DATE | FLOAT64 | INT64, array = true dla ARRAY<type>.
 */
function bqParam_(name, type, value, array) {
  if (array) {
    return {
      name: name,
      parameterType: { type: 'ARRAY', arrayType: { type: type } },
      parameterValue: { arrayValues: (value || []).map(function(v) { return { value: String(v) }; }) }
    };
  }
  return {
    name: name,
    parameterType: { type: type },
    parameterValue: { value: value === null || value === undefined ? null : String(value) }
  };
}

function bqStartJob_(sql, params) {
  var job = {
    configuration: {
      query: {
        query: sql,
        useLegacySql: false,
        parameterMode: 'NAMED',
        queryParameters: params || []
      }
    }
  };
  var inserted = BigQuery.Jobs.insert(job, DD_PROJECT_ID);
  return inserted.jobReference.jobId;
}

/**
 * Uruchamia mapę {nazwa: {sql, params}} równolegle i zwraca {nazwa: [wiersze]}.
 * Błąd jednego zapytania nie zabija reszty: trafia do errors[nazwa].
 */
function bqRunAll_(queries) {
  var jobs = {};
  var errors = {};
  Object.keys(queries).forEach(function(name) {
    try {
      jobs[name] = bqStartJob_(queries[name].sql, queries[name].params);
    } catch (e) {
      errors[name] = String(e.message || e);
    }
  });

  var pending = Object.keys(jobs);
  var started = Date.now();
  while (pending.length) {
    pending = pending.filter(function(name) {
      var job = BigQuery.Jobs.get(DD_PROJECT_ID, jobs[name]);
      if (!job.status || job.status.state !== 'DONE') return true;
      if (job.status.errorResult) {
        errors[name] = job.status.errorResult.message || JSON.stringify(job.status.errorResult);
        delete jobs[name];
      }
      return false;
    });
    if (!pending.length) break;
    if (Date.now() - started > DD_MAX_WAIT_MS) {
      pending.forEach(function(name) { errors[name] = 'Timeout (job ' + jobs[name] + ')'; delete jobs[name]; });
      break;
    }
    Utilities.sleep(DD_POLL_MS);
  }

  var results = {};
  Object.keys(jobs).forEach(function(name) {
    results[name] = bqFetchRows_(jobs[name]);
  });
  return { results: results, errors: errors };
}

function bqFetchRows_(jobId) {
  var rows = [];
  var schema = null;
  var pageToken = null;
  do {
    var opts = { maxResults: 10000 };
    if (pageToken) opts.pageToken = pageToken;
    var page = BigQuery.Jobs.getQueryResults(DD_PROJECT_ID, jobId, opts);
    if (!schema && page.schema) schema = page.schema.fields;
    (page.rows || []).forEach(function(r) {
      var obj = {};
      schema.forEach(function(field, i) {
        obj[field.name] = bqCast_(r.f[i] ? r.f[i].v : null, field.type);
      });
      rows.push(obj);
    });
    pageToken = page.pageToken || null;
  } while (pageToken);
  return rows;
}

function bqCast_(v, type) {
  if (v === null || v === undefined) return null;
  if (type === 'INTEGER' || type === 'INT64' || type === 'FLOAT' || type === 'FLOAT64' ||
      type === 'NUMERIC' || type === 'BIGNUMERIC') return Number(v);
  if (type === 'BOOLEAN' || type === 'BOOL') return v === 'true';
  return v;
}
