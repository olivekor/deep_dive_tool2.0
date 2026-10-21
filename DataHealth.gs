/**
 * DATA HEALTH: audyt tabel źródłowych.
 * Dla każdego źródła: miesięczne sumy na poziomie kraju od @since, liczba dni z danymi
 * i pierwszy dzień z niezerową metryką. Dzięki temu widać, od kiedy dane z Delty mają sens
 * i czy źródła zgadzają się ze sobą (np. zamówienia z 4 tabel obok siebie).
 */

function healthQueries_() {
  var month = function(expr) { return "FORMAT_DATE('%Y-%m', " + expr + ")"; };
  return {
    orders:
      "SELECT " + month('DATE(o.order_activated_local_at)') + " AS month,\n" +
      "  COUNT(DISTINCT DATE(o.order_activated_local_at)) AS days,\n" +
      "  CAST(MIN(DATE(o.order_activated_local_at)) AS STRING) AS first_day,\n" +
      "  COUNT(*) AS row_count,\n" +
      "  COUNTIF(o.order_final_status = 'DeliveredStatus') AS delivered_orders,\n" +
      "  COUNTIF(o.order_final_status = 'DeliveredStatus' AND o.order_vertical = 'Food') AS delivered_food,\n" +
      "  SUM(IF(o.order_final_status = 'DeliveredStatus' AND o.order_vertical = 'Food', o." + DD_GMV_COLUMN + ", 0)) AS gmv_food_pln,\n" +
      "  COUNTIF(o.store_name IS NULL) AS null_store_name,\n" +
      "  COUNTIF(o.order_city_code IS NULL) AS null_city\n" +
      "FROM " + tbl_('orders') + " o\n" +
      "WHERE o.order_country_code = @country\n" +
      "  AND o.p_creation_date >= DATE_SUB(@since, INTERVAL 7 DAY)\n" +
      "  AND DATE(o.order_activated_local_at) >= @since\n" +
      "GROUP BY 1 ORDER BY 1",
    first_orders:
      "SELECT " + month('f.p_order_activated_local_at_date') + " AS month,\n" +
      "  COUNT(DISTINCT f.p_order_activated_local_at_date) AS days,\n" +
      "  CAST(MIN(f.p_order_activated_local_at_date) AS STRING) AS first_day,\n" +
      "  COUNT(*) AS row_count,\n" +
      "  COUNTIF(SAFE_CAST(f.first_order_in_glovo_app_date AS DATE) = f.p_order_activated_local_at_date) AS new_to_glovo,\n" +
      "  COUNTIF(f.customer_is_prime) AS prime_rows\n" +
      "FROM `" + DD_DATASET + ".first_order_levels__first_order_levels` f\n" +
      "WHERE f.p_order_activated_local_at_date >= @since\n" +
      "GROUP BY 1 ORDER BY 1",
    promo:
      "SELECT " + month('t.p_creation_date') + " AS month,\n" +
      "  COUNT(DISTINCT t.p_creation_date) AS days,\n" +
      "  CAST(MIN(t.p_creation_date) AS STRING) AS first_day,\n" +
      "  COUNT(*) AS row_count,\n" +
      "  SUM(t.total_orders) AS total_orders,\n" +
      "  SUM(t.promo_orders) AS promo_orders,\n" +
      "  SUM(t.DH_GMV) AS dh_gmv_eur,\n" +
      "  SUM(t.total_promotool_discounts) AS discounts_eur\n" +
      "FROM " + tbl_('promo') + " t\n" +
      "WHERE t.country_code = @country AND t.p_creation_date >= @since\n" +
      "GROUP BY 1 ORDER BY 1",
    ads:
      "SELECT " + month('DATE(a.p_report_date)') + " AS month,\n" +
      "  COUNT(DISTINCT DATE(a.p_report_date)) AS days,\n" +
      "  CAST(MIN(DATE(a.p_report_date)) AS STRING) AS first_day,\n" +
      "  CAST(MIN(IF(a.total_viewed_impressions > 0, DATE(a.p_report_date), NULL)) AS STRING) AS first_day_with_impressions,\n" +
      "  COUNT(*) AS row_count,\n" +
      "  COUNT(DISTINCT a.chain_id) AS chains,\n" +
      "  SUM(a.total_viewed_impressions) AS impressions,\n" +
      "  SUM(a.total_clicks) AS clicks,\n" +
      "  COUNTIF(a.total_viewed_impressions IS NULL OR a.total_viewed_impressions = 0) AS rows_without_impressions,\n" +
      "  SUM(a.total_attributed_orders) AS ad_orders,\n" +
      "  SUM(a.ad_spent_clicks_eur) AS spend_eur,\n" +
      "  SUM(a.ad_revenue_eur) AS partner_cost_eur\n" +
      "FROM " + tbl_('ads') + " a\n" +
      "WHERE a.country_code = @country AND DATE(a.p_report_date) >= @since\n" +
      "GROUP BY 1 ORDER BY 1",
    funnel:
      "SELECT " + month('DATE(m.p_session_start_date)') + " AS month,\n" +
      "  COUNT(DISTINCT DATE(m.p_session_start_date)) AS days,\n" +
      "  CAST(MIN(DATE(m.p_session_start_date)) AS STRING) AS first_day,\n" +
      "  COUNT(*) AS row_count,\n" +
      "  COUNT(DISTINCT m.store_address_id) AS addresses,\n" +
      "  SUM(m.count_events_store_impression) AS impressions,\n" +
      "  SUM(m.count_events_store_accessed) AS store_visits,\n" +
      "  SUM(m.count_events_order_created) AS orders_created\n" +
      "FROM " + tbl_('funnel') + " m\n" +
      "JOIN (SELECT DISTINCT CAST(store_address_id AS STRING) AS sa FROM " + tbl_('promo') + "\n" +
      "      WHERE country_code = @country AND p_creation_date >= @since) pl\n" +
      "  ON CAST(m.store_address_id AS STRING) = pl.sa\n" +
      "WHERE DATE(m.p_session_start_date) >= @since\n" +
      "GROUP BY 1 ORDER BY 1",
    ops:
      "SELECT " + month('DATE(o.p_created_date)') + " AS month,\n" +
      "  COUNT(DISTINCT DATE(o.p_created_date)) AS days,\n" +
      "  CAST(MIN(DATE(o.p_created_date)) AS STRING) AS first_day,\n" +
      "  COUNT(*) AS row_count,\n" +
      "  COUNTIF(o.is_delivered) AS delivered_orders,\n" +
      "  AVG(o.customer_delivery_time_minutes) AS avg_cdt,\n" +
      "  AVG(o.prep_time_minutes) AS avg_prep,\n" +
      "  COUNTIF(o.avoidable_wait_time_pickup_minutes IS NULL) AS null_awtp\n" +
      "FROM " + tbl_('ops') + " o\n" +
      "WHERE o.country_code = @country AND DATE(o.p_created_date) >= @since\n" +
      "GROUP BY 1 ORDER BY 1",
    menu:
      "SELECT " + month('DATE(CAST(b.p_creation_date AS TIMESTAMP))') + " AS month,\n" +
      "  COUNT(DISTINCT DATE(CAST(b.p_creation_date AS TIMESTAMP))) AS days,\n" +
      "  CAST(MIN(DATE(CAST(b.p_creation_date AS TIMESTAMP))) AS STRING) AS first_day,\n" +
      "  COUNT(*) AS row_count,\n" +
      "  COUNT(DISTINCT b.delivered_order_id) AS orders_with_products,\n" +
      "  COUNT(DISTINCT b.product_name) AS products,\n" +
      "  SUM(b.products_value_delivered) AS value_pln\n" +
      "FROM " + tbl_('menu') + " b\n" +
      "WHERE DATE(CAST(b.p_creation_date AS TIMESTAMP)) >= @since\n" +
      "  AND b.order_city_code IN (SELECT city_code FROM `" + DD_DATASET + ".geography__cities_v2` WHERE country_code = @country)\n" +
      "GROUP BY 1 ORDER BY 1",
    // Rozbicie zamówień z ostatniego pełnego miesiąca po statusie i wertykale:
    // wyjaśnia, czemu order_descriptors (delivered) jest niżej niż Promos OKR na poziomie kraju.
    orders_status:
      "SELECT o.order_final_status AS status, o.order_vertical AS vertical,\n" +
      "  COUNT(*) AS orders, COUNT(DISTINCT o.store_id) AS stores\n" +
      "FROM " + tbl_('orders') + " o\n" +
      "WHERE o.order_country_code = @country\n" +
      "  AND o.p_creation_date >= DATE_SUB(DATE_TRUNC(DATE_SUB(CURRENT_DATE(), INTERVAL 1 MONTH), MONTH), INTERVAL 7 DAY)\n" +
      "  AND DATE(o.order_activated_local_at) BETWEEN DATE_TRUNC(DATE_SUB(CURRENT_DATE(), INTERVAL 1 MONTH), MONTH)\n" +
      "      AND LAST_DAY(DATE_SUB(CURRENT_DATE(), INTERVAL 1 MONTH))\n" +
      "GROUP BY 1, 2 ORDER BY orders DESC",
    // Wszystkie tabele w datasecie z datą ostatniej modyfikacji: szukamy następców
    // tabel, które przestały się odświeżać (np. Northstar).
    tables:
      "SELECT table_id, row_count, ROUND(size_bytes / POW(1024, 3), 1) AS size_gb,\n" +
      "  FORMAT_TIMESTAMP('%Y-%m-%d', TIMESTAMP_MILLIS(last_modified_time)) AS last_modified\n" +
      "FROM `" + DD_DATASET + ".__TABLES__`\n" +
      "WHERE REGEXP_CONTAINS(LOWER(table_id), r'northstar|perseus|ads_|order_desc|first_order|promos_okr|vendor_|operations|ops_')\n" +
      "ORDER BY table_id",
    columns:
      "SELECT table_name, column_name, data_type\n" +
      "FROM `" + DD_DATASET + ".INFORMATION_SCHEMA.COLUMNS`\n" +
      "WHERE table_name IN UNNEST(@tables)\n" +
      "ORDER BY table_name, ordinal_position"
  };
}

/**
 * Wywoływane z zakładki Data Health. Wynik cache'owany na 6 h.
 */
function getDataHealth(since, forceRefresh) {
  since = since || '2024-07-01';
  var cacheKey = 'health_' + since;
  var cache = CacheService.getScriptCache();
  if (!forceRefresh) {
    var cached = cacheGetLarge_(cache, cacheKey);
    if (cached) return cached;
  }

  var tables = Object.keys(DD_SOURCES).map(function(k) { return DD_SOURCES[k].table; })
    .concat(['first_order_levels__first_order_levels']);
  var base = [bqParam_('country', 'STRING', DD_COUNTRY), bqParam_('since', 'DATE', since)];
  var sqls = healthQueries_();
  var queries = {};
  Object.keys(sqls).forEach(function(name) {
    queries[name] = {
      sql: sqls[name],
      params: name === 'columns' ? [bqParam_('tables', 'STRING', tables, true)] : (name === 'tables' ? [] : base)
    };
  });

  var run = bqRunAll_(queries);
  var out = {
    since: since,
    generatedAt: new Date().toISOString(),
    results: run.results,
    // kolejność kolumn wg schematu BigQuery (kolejność kluczy w obiektach nie przeżywa transportu do UI)
    columnOrder: Object.keys(run.results).reduce(function(acc, k) {
      acc[k] = run.results[k].length ? Object.keys(run.results[k][0]) : [];
      return acc;
    }, {}),
    errors: run.errors,
    sources: getSourcesConfig()
  };
  cachePutLarge_(cache, cacheKey, out, 21600);
  return out;
}
