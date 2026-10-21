-- Audyt źródeł Deep Dive: to samo co zakładka Data Health, do odpalenia ręcznie w konsoli BigQuery.
-- Każde zapytanie osobno. Wygenerowane z DataHealth.gs.
DECLARE country STRING DEFAULT 'PL';
DECLARE since DATE DEFAULT '2024-07-01';

-- orders
SELECT FORMAT_DATE('%Y-%m', DATE(o.order_activated_at)) AS month,
  COUNT(DISTINCT DATE(o.order_activated_at)) AS days,
  CAST(MIN(DATE(o.order_activated_at)) AS STRING) AS first_day,
  COUNT(*) AS row_count,
  COUNTIF(o.order_final_status = 'DeliveredStatus') AS delivered_orders,
  SUM(IF(o.order_final_status = 'DeliveredStatus', o.order_total_purchase_local, 0)) AS gmv_pln,
  COUNTIF(o.store_name IS NULL) AS null_store_name,
  COUNTIF(o.order_city_code IS NULL) AS null_city
FROM `fulfillment-dwh-production.curated_data_shared_glovo.order_descriptors__order_descriptors_v3` o
WHERE o.order_country_code = country AND o.order_vertical = 'Food'
  AND DATE(o.order_activated_at) >= since
GROUP BY 1 ORDER BY 1;

-- first_orders
SELECT FORMAT_DATE('%Y-%m', f.p_order_activated_local_at_date) AS month,
  COUNT(DISTINCT f.p_order_activated_local_at_date) AS days,
  CAST(MIN(f.p_order_activated_local_at_date) AS STRING) AS first_day,
  COUNT(*) AS row_count,
  COUNTIF(SAFE_CAST(f.first_order_in_glovo_app_date AS DATE) = f.p_order_activated_local_at_date) AS new_to_glovo,
  COUNTIF(f.customer_is_prime) AS prime_rows
FROM `fulfillment-dwh-production.curated_data_shared_glovo.first_order_levels__first_order_levels` f
WHERE f.p_order_activated_local_at_date >= since
GROUP BY 1 ORDER BY 1;

-- promo
SELECT FORMAT_DATE('%Y-%m', t.p_creation_date) AS month,
  COUNT(DISTINCT t.p_creation_date) AS days,
  CAST(MIN(t.p_creation_date) AS STRING) AS first_day,
  COUNT(*) AS row_count,
  SUM(t.total_orders) AS total_orders,
  SUM(t.promo_orders) AS promo_orders,
  SUM(t.DH_GMV) AS dh_gmv_eur,
  SUM(t.total_promotool_discounts) AS discounts_eur
FROM `fulfillment-dwh-production.curated_data_shared_glovo.promos_okr__promos_okr_tracker_v2` t
WHERE t.country_code = country AND t.p_creation_date >= since
GROUP BY 1 ORDER BY 1;

-- ads
SELECT FORMAT_DATE('%Y-%m', DATE(a.p_report_date)) AS month,
  COUNT(DISTINCT DATE(a.p_report_date)) AS days,
  CAST(MIN(DATE(a.p_report_date)) AS STRING) AS first_day,
  CAST(MIN(IF(a.total_viewed_impressions > 0, DATE(a.p_report_date), NULL)) AS STRING) AS first_day_with_impressions,
  COUNT(*) AS row_count,
  COUNT(DISTINCT a.chain_id) AS chains,
  SUM(a.total_viewed_impressions) AS impressions,
  SUM(a.total_clicks) AS clicks,
  COUNTIF(a.total_viewed_impressions IS NULL OR a.total_viewed_impressions = 0) AS rows_without_impressions,
  SUM(a.total_attributed_orders) AS ad_orders,
  SUM(a.ad_spent_clicks_eur) AS spend_eur,
  SUM(a.ad_revenue_eur) AS partner_cost_eur
FROM `fulfillment-dwh-production.curated_data_shared_glovo.ads_campaign_performance__partner_daily_metrics` a
WHERE a.country_code = country AND DATE(a.p_report_date) >= since
GROUP BY 1 ORDER BY 1;

-- funnel
SELECT FORMAT_DATE('%Y-%m', DATE(m.p_session_start_date)) AS month,
  COUNT(DISTINCT DATE(m.p_session_start_date)) AS days,
  CAST(MIN(DATE(m.p_session_start_date)) AS STRING) AS first_day,
  COUNT(*) AS row_count,
  COUNT(DISTINCT m.store_address_id) AS addresses,
  SUM(m.count_events_store_impression) AS impressions,
  SUM(m.count_events_store_accessed) AS store_visits,
  SUM(m.count_events_order_created) AS orders_created
FROM `fulfillment-dwh-production.curated_data_shared_glovo.perseus_store_metrics__store_address_metrics` m
JOIN (SELECT DISTINCT CAST(store_address_id AS STRING) AS sa FROM `fulfillment-dwh-production.curated_data_shared_glovo.promos_okr__promos_okr_tracker_v2`
      WHERE country_code = country AND p_creation_date >= since) pl
  ON CAST(m.store_address_id AS STRING) = pl.sa
WHERE DATE(m.p_session_start_date) >= since
GROUP BY 1 ORDER BY 1;

-- ops
SELECT FORMAT_DATE('%Y-%m', DATE(o.p_created_date)) AS month,
  COUNT(DISTINCT DATE(o.p_created_date)) AS days,
  CAST(MIN(DATE(o.p_created_date)) AS STRING) AS first_day,
  COUNT(*) AS row_count,
  COUNTIF(o.is_delivered) AS delivered_orders,
  AVG(o.customer_delivery_time_minutes) AS avg_cdt,
  AVG(o.prep_time_minutes) AS avg_prep,
  COUNTIF(o.avoidable_wait_time_pickup_minutes IS NULL) AS null_awtp
FROM `fulfillment-dwh-production.curated_data_shared_glovo.vendor_northstar_metrics_order_level_join__order_level_northstar_metrics_join` o
WHERE o.country_code = country AND DATE(o.p_created_date) >= since
GROUP BY 1 ORDER BY 1;

-- kolumny tabel (szukamy kolumn w PLN i metryk sesyjnych Perseusa)
SELECT table_name, column_name, data_type
FROM `fulfillment-dwh-production.curated_data_shared_glovo.INFORMATION_SCHEMA.COLUMNS`
WHERE table_name IN ('order_descriptors__order_descriptors_v3', 'promos_okr__promos_okr_tracker_v2', 'ads_campaign_performance__partner_daily_metrics', 'perseus_store_metrics__store_address_metrics', 'vendor_northstar_metrics_order_level_join__order_level_northstar_metrics_join', 'first_order_levels__first_order_levels')
ORDER BY table_name, ordinal_position;
