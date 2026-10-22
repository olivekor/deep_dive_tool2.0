/**
 * Zapytania Deep Dive. Wszystkie wartości od użytkownika idą jako parametry BigQuery,
 * nigdy przez sklejanie stringów.
 *
 * Parametry wspólne:
 *   @country, @cur_from, @cur_to, @cmp_from, @cmp_to  (DATE)
 *   @filter_mode  'name' | 'store_id' | 'address_id'
 *   @filter_values ARRAY<STRING>
 *
 * Każde zapytanie zwraca dane dzienne (albo per okres) z podziałem na tier miasta,
 * a agregacje robi Code.gs. Kwoty z tabel w EUR zostają w EUR, przeliczenie na PLN jest w Code.gs.
 */

function tbl_(key) {
  return '`' + DD_DATASET + '.' + DD_SOURCES[key].table + '`';
}

function sqlList_(codes) {
  return codes.map(function(c) { return "'" + c + "'"; }).join(', ');
}

function tierCase_(cityCol) {
  return "CASE WHEN " + cityCol + " IN (" + sqlList_(DD_TIERS.WARSAW) + ") THEN 'WARSAW'" +
         " WHEN " + cityCol + " IN (" + sqlList_(DD_TIERS.LARGE) + ") THEN 'LARGE'" +
         " WHEN " + cityCol + " IN (" + sqlList_(DD_TIERS.MEDIUM) + ") THEN 'MEDIUM'" +
         " ELSE 'SMALL' END";
}

function periodsCte_() {
  return "periods AS (\n" +
         "  SELECT 'current' AS period, @cur_from AS date_from, @cur_to AS date_to\n" +
         "  UNION ALL SELECT 'comparison', @cmp_from, @cmp_to\n" +
         ")";
}

// Jawny filtr dat (zamiast JOIN z periods), żeby BigQuery mógł przyciąć partycje.
function dateFilter_(expr) {
  return "(" + expr + " BETWEEN @cur_from AND @cur_to OR " + expr + " BETWEEN @cmp_from AND @cmp_to)";
}

/**
 * GMV z P&L per zamówienie (GMVALU = Manager Portal). Doklejany LEFT JOINem po order_id.
 */
function gmvCte_() {
  return "gmv_pnl AS (\n" +
    "  SELECT CAST(order_id AS STRING) AS order_id, SUM(GMVALU_local_currency) AS gmv\n" +
    "  FROM `" + DD_DATASET + "." + DD_GMV_TABLE + "`\n" +
    "  WHERE DATE(p_creation_date) BETWEEN DATE_SUB(LEAST(@cur_from, @cmp_from), INTERVAL 7 DAY)\n" +
    "    AND DATE_ADD(GREATEST(@cur_to, @cmp_to), INTERVAL 1 DAY)\n" +
    "  GROUP BY 1\n" +
    ")";
}

/**
 * Filtr partycji order_descriptors (p_creation_date = dzień utworzenia zamówienia).
 * 7 dni zapasu wstecz na zamówienia zaplanowane z wyprzedzeniem, 1 dzień w przód na strefę czasową.
 */
function ordersPartitionFilter_(alias) {
  return alias + ".p_creation_date BETWEEN DATE_SUB(LEAST(@cur_from, @cmp_from), INTERVAL 7 DAY)" +
         " AND DATE_ADD(GREATEST(@cur_to, @cmp_to), INTERVAL 1 DAY)";
}

/**
 * Filtr partnera. Nazwa: dopasowanie 1:1 (bez wielkości liter), a dla McDonald's
 * elastycznie (ignoruje znaki specjalne), tak jak w starym Deep Dive.
 */
function storeFilter_(nameCol, storeIdCol, addressIdCol) {
  return "(\n" +
    "  (@filter_mode = 'name' AND EXISTS (\n" +
    "     SELECT 1 FROM UNNEST(@filter_values) v\n" +
    "     WHERE UPPER(TRIM(" + nameCol + ")) = UPPER(TRIM(v))\n" +
    "        OR (UPPER(v) LIKE '%MCDONALD%' AND REGEXP_REPLACE(UPPER(" + nameCol + "), r'[^A-Z0-9]', '')\n" +
    "            LIKE CONCAT('%', REGEXP_REPLACE(UPPER(v), r'[^A-Z0-9]', ''), '%'))))\n" +
    "  OR (@filter_mode = 'store_id' AND CAST(" + storeIdCol + " AS STRING) IN UNNEST(@filter_values))\n" +
    "  OR (@filter_mode = 'address_id' AND CAST(" + addressIdCol + " AS STRING) IN UNNEST(@filter_values))\n" +
    ")";
}

/**
 * Zamówienia, GMV effective (PLN), wartość koszyka, nowi klienci, Prime. Tylko zamówienia dostarczone.
 * Dzień = data lokalna aktywacji zamówienia (jak w Lookerach).
 */
function ordersQuery_() {
  return "WITH " + periodsCte_() + ",\n" +
    "fol AS (\n" +
    "  SELECT order_id_str, customer_id, customer_is_prime, p_order_activated_local_at_date,\n" +
    "    first_order_in_store_name_date, first_order_in_glovo_app_date\n" +
    "  FROM `" + DD_DATASET + ".first_order_levels__first_order_levels`\n" +
    "  WHERE " + dateFilter_('p_order_activated_local_at_date') + "\n" +
    "),\n" + gmvCte_() + ",\n" +
    "daily AS (\n" +
    "  SELECT\n" +
    "    DATE(o.order_activated_local_at) AS d,\n" +
    "    " + tierCase_('o.order_city_code') + " AS tier,\n" +
    "    COUNTIF(o.order_final_status = 'DeliveredStatus') AS orders,\n" +
    "    COUNTIF(o.order_final_status != 'DeliveredStatus') AS not_delivered_orders,\n" +
    "    SUM(IF(o.order_final_status = 'DeliveredStatus', gmv_pnl.gmv, 0)) AS gmv_pln,\n" +
    "    SUM(IF(o.order_final_status = 'DeliveredStatus', o." + DD_GMV_COLUMN + ", 0)) AS paid_pln,\n" +
    "    SUM(IF(o.order_final_status = 'DeliveredStatus', o.order_total_purchase_local, 0)) AS basket_pln,\n" +
    "    COUNT(DISTINCT IF(o.order_final_status = 'DeliveredStatus'\n" +
    "      AND SAFE_CAST(fol.first_order_in_store_name_date AS DATE) = fol.p_order_activated_local_at_date, fol.customer_id, NULL)) AS nc_store,\n" +
    "    COUNT(DISTINCT IF(o.order_final_status = 'DeliveredStatus'\n" +
    "      AND SAFE_CAST(fol.first_order_in_glovo_app_date AS DATE) = fol.p_order_activated_local_at_date, fol.customer_id, NULL)) AS nc_glovo,\n" +
    "    COUNT(DISTINCT IF(o.order_final_status = 'DeliveredStatus' AND fol.customer_is_prime, o.order_id, NULL)) AS prime_orders\n" +
    "  FROM " + tbl_('orders') + " o\n" +
    "  LEFT JOIN fol ON o.order_id = fol.order_id_str\n" +
    "  LEFT JOIN gmv_pnl ON gmv_pnl.order_id = CAST(o.order_id AS STRING)\n" +
    "  WHERE o.order_country_code = @country\n" +
    "    AND o.order_vertical = 'Food'\n" +
    "    AND " + ordersPartitionFilter_('o') + "\n" +
    "    AND " + dateFilter_('DATE(o.order_activated_local_at)') + "\n" +
    "    AND " + storeFilter_('o.store_name', 'o.store_id', 'o.store_address_id') + "\n" +
    "  GROUP BY 1, 2\n" +
    ")\n" +
    "SELECT p.period, CAST(daily.d AS STRING) AS d, daily.* EXCEPT (d)\n" +
    "FROM daily JOIN periods p ON daily.d BETWEEN p.date_from AND p.date_to\n" +
    "ORDER BY d";
}

/**
 * Promocje z Promos OKR trackera. Kwoty w EUR.
 */
function promoQuery_() {
  return "WITH " + periodsCte_() + ",\n" +
    "daily AS (\n" +
    "  SELECT\n" +
    "    t.p_creation_date AS d,\n" +
    "    " + tierCase_('t.city_code') + " AS tier,\n" +
    "    SUM(t.total_orders) AS total_orders,\n" +
    "    SUM(t.promo_orders) AS promo_orders,\n" +
    "    SUM(t.non_promoted_orders) AS non_promo_orders,\n" +
    "    SUM(t.DH_GMV) AS dh_gmv_eur,\n" +
    "    SUM(t.theoretical_gmv_promoted_orders - t.total_promotool_discounts) AS gmv_promo_eur,\n" +
    "    SUM(t.theoretical_gmv_non_promoted_orders) AS gmv_non_promo_eur,\n" +
    "    SUM(t.total_promotool_discounts) AS discounts_eur,\n" +
    "    SUM(t.total_promotool_discounts_partner_funded) AS discounts_partner_eur,\n" +
    "    SUM(t.total_promotool_discounts_glovo_funded) AS discounts_glovo_eur\n" +
    "  FROM " + tbl_('promo') + " t\n" +
    "  WHERE t.country_code = @country\n" +
    "    AND " + dateFilter_('t.p_creation_date') + "\n" +
    "    AND " + storeFilter_('t.store_name', 't.store_id', 't.store_address_id') + "\n" +
    "  GROUP BY 1, 2\n" +
    ")\n" +
    "SELECT p.period, CAST(daily.d AS STRING) AS d, daily.* EXCEPT (d)\n" +
    "FROM daily JOIN periods p ON daily.d BETWEEN p.date_from AND p.date_to\n" +
    "ORDER BY d";
}

/**
 * Ads. chain_id = Store ID, vendor_id = Store Address ID. Kwoty w EUR.
 */
function adsQuery_() {
  return "WITH " + periodsCte_() + ",\n" +
    "daily AS (\n" +
    "  SELECT\n" +
    "    DATE(a.p_report_date) AS d,\n" +
    "    " + tierCase_('a.city_code') + " AS tier,\n" +
    "    SUM(a.total_viewed_impressions) AS impressions,\n" +
    "    SUM(a.total_clicks) AS clicks,\n" +
    "    SUM(a.total_attributed_orders) AS ad_orders,\n" +
    "    SUM(a.total_sponsored_gmv_eur) AS ad_gmv_eur,\n" +
    "    SUM(a.ad_spent_clicks_eur) AS spend_eur,\n" +
    "    SUM(a.ad_credits_consumed_eur) AS credits_eur,\n" +
    "    SUM(a.ad_revenue_eur) AS partner_cost_eur,\n" +
    "    SUM(a.total_customers_acquired_direct + a.total_customers_acquired_indirect) AS new_customers,\n" +
    "    SUM(a.total_customers_reactivated_direct + a.total_customers_reactivated_indirect) AS reactivated_customers\n" +
    "  FROM " + tbl_('ads') + " a\n" +
    "  WHERE a.country_code = @country\n" +
    "    AND " + dateFilter_('DATE(a.p_report_date)') + "\n" +
    "    AND " + storeFilter_('a.chain_name', 'a.chain_id', 'a.vendor_id') + "\n" +
    "  GROUP BY 1, 2\n" +
    ")\n" +
    "SELECT p.period, CAST(daily.d AS STRING) AS d, daily.* EXCEPT (d)\n" +
    "FROM daily JOIN periods p ON daily.d BETWEEN p.date_from AND p.date_to\n" +
    "ORDER BY d";
}

/**
 * Funnel z Perseusa. Tabela nie ma nazwy sklepu, więc adresy partnera bierzemy
 * z Promos OKR (wiarygodna historycznie). count_events_* to ZDARZENIA, nie unikalne sesje.
 */
function funnelQuery_() {
  return "WITH " + periodsCte_() + ",\n" +
    "addresses AS (\n" +
    "  SELECT CAST(t.store_address_id AS STRING) AS store_address_id, ANY_VALUE(t.city_code) AS city_code\n" +
    "  FROM " + tbl_('promo') + " t\n" +
    "  WHERE t.country_code = @country\n" +
    "    AND " + dateFilter_('t.p_creation_date') + "\n" +
    "    AND " + storeFilter_('t.store_name', 't.store_id', 't.store_address_id') + "\n" +
    "  GROUP BY 1\n" +
    "),\n" +
    "daily AS (\n" +
    "  SELECT\n" +
    "    DATE(m.p_session_start_date) AS d,\n" +
    "    " + tierCase_('a.city_code') + " AS tier,\n" +
    "    SUM(m.count_events_store_impression) AS impressions,\n" +
    "    SUM(m.count_events_store_accessed) AS store_visits,\n" +
    "    SUM(m.count_events_add_to_cart) AS add_to_cart,\n" +
    "    SUM(m.count_events_checkout_template_received) AS checkouts,\n" +
    "    SUM(m.count_events_order_created) AS orders_created\n" +
    "  FROM " + tbl_('funnel') + " m\n" +
    "  JOIN addresses a ON CAST(m.store_address_id AS STRING) = a.store_address_id\n" +
    "  WHERE " + dateFilter_('DATE(m.p_session_start_date)') + "\n" +
    "  GROUP BY 1, 2\n" +
    ")\n" +
    "SELECT p.period, CAST(daily.d AS STRING) AS d, daily.* EXCEPT (d)\n" +
    "FROM daily JOIN periods p ON daily.d BETWEEN p.date_from AND p.date_to\n" +
    "ORDER BY d";
}

/**
 * Operacje z Northstara. Zwracamy sumy i liczniki (nie średnie), żeby dało się
 * poprawnie zsumować tiery i dni w Code.gs.
 */
function opsQuery_() {
  return "WITH " + periodsCte_() + ",\n" +
    "daily AS (\n" +
    "  SELECT\n" +
    "    DATE(o.p_created_date) AS d,\n" +
    "    " + tierCase_('o.city_code') + " AS tier,\n" +
    "    COUNT(DISTINCT o.order_id) AS all_orders,\n" +
    "    COUNTIF(o.is_delivered) AS delivered_orders,\n" +
    "    COUNTIF(o.is_cancelled_due_to_partner) AS cancelled_by_partner,\n" +
    "    COUNTIF(o.is_wrong_missing_items_aggregated_clean) AS wmi_orders,\n" +
    "    SUM(o.avoidable_wait_time_pickup_minutes) AS awtp_sum,\n" +
    "    COUNT(o.avoidable_wait_time_pickup_minutes) AS awtp_n,\n" +
    "    SUM(o.customer_delivery_time_minutes) AS cdt_sum,\n" +
    "    COUNT(o.customer_delivery_time_minutes) AS cdt_n,\n" +
    "    SUM(o.prep_time_minutes) AS prep_sum,\n" +
    "    COUNT(o.prep_time_minutes) AS prep_n\n" +
    "  FROM " + tbl_('ops') + " o\n" +
    "  WHERE o.country_code = @country\n" +
    "    AND " + dateFilter_('DATE(o.p_created_date)') + "\n" +
    "    AND " + storeFilter_('o.store_name', 'o.store_id', 'o.store_address_id') + "\n" +
    "  GROUP BY 1, 2\n" +
    ")\n" +
    "SELECT p.period, CAST(daily.d AS STRING) AS d, daily.* EXCEPT (d)\n" +
    "FROM daily JOIN periods p ON daily.d BETWEEN p.date_from AND p.date_to\n" +
    "ORDER BY d";
}

/**
 * Oddziały (store_address_id) per okres: zamówienia, GMV effective, nowi klienci.
 * Z tego UI liczy też tabelę per miasto.
 */
function branchOrdersQuery_() {
  return "WITH " + periodsCte_() + ",\n" +
    "fol AS (\n" +
    "  SELECT order_id_str, customer_id, p_order_activated_local_at_date, first_order_in_store_name_date\n" +
    "  FROM `" + DD_DATASET + ".first_order_levels__first_order_levels`\n" +
    "  WHERE " + dateFilter_('p_order_activated_local_at_date') + "\n" +
    "),\n" + gmvCte_() + "\n" +
    "SELECT p.period, CAST(o.store_address_id AS STRING) AS address_id,\n" +
    "  ANY_VALUE(o.order_city_name) AS city, ANY_VALUE(o.order_city_code) AS city_code,\n" +
    "  COUNTIF(o.order_final_status = 'DeliveredStatus') AS orders,\n" +
    "  SUM(IF(o.order_final_status = 'DeliveredStatus', gmv_pnl.gmv, 0)) AS gmv_pln,\n" +
    "  SUM(IF(o.order_final_status = 'DeliveredStatus', o." + DD_GMV_COLUMN + ", 0)) AS paid_pln,\n" +
    "  SUM(IF(o.order_final_status = 'DeliveredStatus', o.order_total_purchase_local, 0)) AS basket_pln,\n" +
    "  COUNT(DISTINCT IF(o.order_final_status = 'DeliveredStatus'\n" +
    "    AND SAFE_CAST(fol.first_order_in_store_name_date AS DATE) = fol.p_order_activated_local_at_date, fol.customer_id, NULL)) AS nc_store\n" +
    "FROM " + tbl_('orders') + " o\n" +
    "JOIN periods p ON DATE(o.order_activated_local_at) BETWEEN p.date_from AND p.date_to\n" +
    "LEFT JOIN fol ON o.order_id = fol.order_id_str\n" +
    "LEFT JOIN gmv_pnl ON gmv_pnl.order_id = CAST(o.order_id AS STRING)\n" +
    "WHERE o.order_country_code = @country\n" +
    "  AND o.order_vertical = 'Food'\n" +
    "  AND " + ordersPartitionFilter_('o') + "\n" +
    "  AND " + storeFilter_('o.store_name', 'o.store_id', 'o.store_address_id') + "\n" +
    "GROUP BY 1, 2";
}

function branchPromoQuery_() {
  return "WITH " + periodsCte_() + "\n" +
    "SELECT p.period, CAST(t.store_address_id AS STRING) AS address_id,\n" +
    "  SUM(t.promo_orders) AS promo_orders, SUM(t.non_promoted_orders) AS non_promo_orders,\n" +
    "  SUM(t.total_promotool_discounts) AS discounts_eur,\n" +
    "  SUM(t.total_promotool_discounts_partner_funded) AS discounts_partner_eur\n" +
    "FROM " + tbl_('promo') + " t\n" +
    "JOIN periods p ON t.p_creation_date BETWEEN p.date_from AND p.date_to\n" +
    "WHERE t.country_code = @country\n" +
    "  AND " + dateFilter_('t.p_creation_date') + "\n" +
    "  AND " + storeFilter_('t.store_name', 't.store_id', 't.store_address_id') + "\n" +
    "GROUP BY 1, 2";
}

function branchOpsQuery_() {
  return "WITH " + periodsCte_() + "\n" +
    "SELECT p.period, CAST(o.store_address_id AS STRING) AS address_id,\n" +
    "  COUNT(DISTINCT o.order_id) AS all_orders, COUNTIF(o.is_delivered) AS delivered_orders,\n" +
    "  COUNTIF(o.is_cancelled_due_to_partner) AS cancelled_by_partner,\n" +
    "  COUNTIF(o.is_wrong_missing_items_aggregated_clean) AS wmi_orders,\n" +
    "  SUM(o.customer_delivery_time_minutes) AS cdt_sum, COUNT(o.customer_delivery_time_minutes) AS cdt_n,\n" +
    "  SUM(o.prep_time_minutes) AS prep_sum, COUNT(o.prep_time_minutes) AS prep_n\n" +
    "FROM " + tbl_('ops') + " o\n" +
    "JOIN periods p ON DATE(o.p_created_date) BETWEEN p.date_from AND p.date_to\n" +
    "WHERE o.country_code = @country\n" +
    "  AND " + dateFilter_('DATE(o.p_created_date)') + "\n" +
    "  AND " + storeFilter_('o.store_name', 'o.store_id', 'o.store_address_id') + "\n" +
    "GROUP BY 1, 2";
}

/**
 * Menu: sprzedaż produktów per okres (bought_products_looker, kwoty w PLN).
 * days_sold / first_sold / last_sold pozwalają w UI rozpoznać LTO i nowości.
 */
function menuQuery_() {
  return "WITH " + periodsCte_() + ",\n" +
    "bp AS (\n" +
    "  SELECT DATE(CAST(b.p_creation_date AS TIMESTAMP)) AS d, b.product_name, b.delivered_order_id,\n" +
    "    b.quantity_delivered_decimal AS qty, b.products_value_delivered AS value\n" +
    "  FROM " + tbl_('menu') + " b\n" +
    "  WHERE " + dateFilter_('DATE(CAST(b.p_creation_date AS TIMESTAMP))') + "\n" +
    "    AND b.order_city_code IN (SELECT city_code FROM `" + DD_DATASET + ".geography__cities_v2` WHERE country_code = @country)\n" +
    "    AND " + storeFilter_('b.store_name', 'b.store_id', 'b.store_address_id') + "\n" +
    ")\n" +
    "SELECT p.period, bp.product_name AS product,\n" +
    "  COUNT(DISTINCT bp.delivered_order_id) AS orders,\n" +
    "  COALESCE(SUM(bp.qty), 0) AS quantity,\n" +
    "  COALESCE(SUM(bp.value), 0) AS value_pln,\n" +
    "  COUNT(DISTINCT bp.d) AS days_sold,\n" +
    "  CAST(MIN(bp.d) AS STRING) AS first_sold,\n" +
    "  CAST(MAX(bp.d) AS STRING) AS last_sold\n" +
    "FROM bp JOIN periods p ON bp.d BETWEEN p.date_from AND p.date_to\n" +
    "WHERE bp.product_name IS NOT NULL\n" +
    "GROUP BY 1, 2\n" +
    "HAVING orders > 0";
}

/**
 * Unikalni klienci i zamówienia per okres (cały okres naraz, bo unikalnych klientów
 * nie da się zsumować z dni). tier = NULL to wiersz łączny. Frequency = orders / customers.
 */
function customersQuery_() {
  return "WITH " + periodsCte_() + ",\n" +
    "cust AS (\n" +
    "  SELECT p.period, " + tierCase_('o.order_city_code') + " AS tier, o.customer_id\n" +
    "  FROM " + tbl_('orders') + " o\n" +
    "JOIN periods p ON DATE(o.order_activated_local_at) BETWEEN p.date_from AND p.date_to\n" +
    "WHERE o.order_country_code = @country\n" +
    "  AND o.order_vertical = 'Food'\n" +
    "  AND o.order_final_status = 'DeliveredStatus'\n" +
    "  AND " + ordersPartitionFilter_('o') + "\n" +
    "  AND " + storeFilter_('o.store_name', 'o.store_id', 'o.store_address_id') + "\n" +
    ")\n" +
    "SELECT period, tier, COUNT(DISTINCT customer_id) AS customers, COUNT(*) AS orders\n" +
    "FROM cust\n" +
    "GROUP BY GROUPING SETS ((period, tier), (period))";
}

/**
 * Dzienny kurs EUR -> PLN z zamówień w kraju (suma PLN / suma EUR). Tabele Ads i Promos OKR
 * trzymają kwoty w EUR; przeliczamy je kursem z tego samego dnia zamiast jednym stałym kursem.
 */
function fxQuery_() {
  return "SELECT CAST(DATE(o.order_activated_local_at) AS STRING) AS d,\n" +
    "  SAFE_DIVIDE(SUM(o.order_total_purchase_local), SUM(o.order_total_purchase_eur)) AS eur_pln\n" +
    "FROM " + tbl_('orders') + " o\n" +
    "WHERE o.order_country_code = @country\n" +
    "  AND o.order_final_status = 'DeliveredStatus'\n" +
    "  AND " + ordersPartitionFilter_('o') + "\n" +
    "  AND " + dateFilter_('DATE(o.order_activated_local_at)') + "\n" +
    "GROUP BY 1";
}

/**
 * Lista partnerów do wyszukiwarki: aktywni w ostatnich 90 dniach wg Promos OKR.
 */
function partnerListQuery_() {
  return "SELECT t.store_name, ANY_VALUE(t.segmentation) AS segmentation, SUM(t.total_orders) AS orders_90d,\n" +
    "  COUNT(DISTINCT t.store_address_id) AS addresses\n" +
    "FROM " + tbl_('promo') + " t\n" +
    "WHERE t.country_code = @country\n" +
    "  AND t.p_creation_date >= DATE_SUB(CURRENT_DATE(), INTERVAL 90 DAY)\n" +
    "  AND t.segmentation <> 'Q-Commerce'\n" +
    "GROUP BY 1\n" +
    "HAVING orders_90d > 0\n" +
    "ORDER BY orders_90d DESC";
}
