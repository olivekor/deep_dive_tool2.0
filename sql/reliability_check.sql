-- Od kiedy każda tabela daje wiarygodne dane dla jednego partnera?
-- Punkt odniesienia: Promos OKR tracker (wiarygodny w całej historii).
-- Każda kolumna *_vs_okr to stosunek do Promos OKR: ~1.00 = zgodne, a odjazd od 1 = problem.
-- Odpal w konsoli BigQuery. Zmień partnera i daty w DECLARE.

DECLARE partner STRING DEFAULT 'Pizza Hut';
DECLARE date_from DATE DEFAULT '2024-07-01';
DECLARE date_to DATE DEFAULT CURRENT_DATE();

WITH okr AS (
  SELECT DATE_TRUNC(p_creation_date, MONTH) AS month,
    SUM(total_orders) AS okr_orders,
    SUM(promo_orders) AS okr_promo_orders,
    SUM(DH_GMV) AS okr_gmv_eur
  FROM `fulfillment-dwh-production.curated_data_shared_glovo.promos_okr__promos_okr_tracker_v2`
  WHERE country_code = 'PL' AND UPPER(TRIM(store_name)) = UPPER(partner)
    AND p_creation_date BETWEEN date_from AND date_to
  GROUP BY 1
),
addresses AS (
  SELECT DISTINCT CAST(store_address_id AS STRING) AS store_address_id
  FROM `fulfillment-dwh-production.curated_data_shared_glovo.promos_okr__promos_okr_tracker_v2`
  WHERE country_code = 'PL' AND UPPER(TRIM(store_name)) = UPPER(partner)
    AND p_creation_date BETWEEN date_from AND date_to
),
od AS (
  SELECT DATE_TRUNC(DATE(order_activated_local_at), MONTH) AS month,
    COUNTIF(order_final_status = 'DeliveredStatus') AS od_orders,
    SUM(IF(order_final_status = 'DeliveredStatus', order_total_effective_purchase_eur, 0)) AS od_gmv_eff_eur,
    SUM(IF(order_final_status = 'DeliveredStatus', order_total_purchase_eur, 0)) AS od_basket_eur,
    COUNTIF(order_final_status = 'DeliveredStatus' AND order_total_effective_purchase_local IS NULL) AS od_null_effective,
    COUNT(DISTINCT IF(order_final_status = 'DeliveredStatus', customer_id, NULL)) AS od_customers
  FROM `fulfillment-dwh-production.curated_data_shared_glovo.order_descriptors__order_descriptors_v3`
  WHERE order_country_code = 'PL' AND UPPER(TRIM(store_name)) = UPPER(partner)
    AND p_creation_date BETWEEN DATE_SUB(date_from, INTERVAL 7 DAY) AND DATE_ADD(date_to, INTERVAL 1 DAY)
    AND DATE(order_activated_local_at) BETWEEN date_from AND date_to
  GROUP BY 1
),
fol AS (
  SELECT DATE_TRUNC(f.p_order_activated_local_at_date, MONTH) AS month,
    COUNT(*) AS fol_rows,
    COUNT(DISTINCT IF(SAFE_CAST(f.first_order_in_store_name_date AS DATE) = f.p_order_activated_local_at_date, f.customer_id, NULL)) AS fol_new_customers,
    COUNTIF(f.customer_is_prime) AS fol_prime_rows
  FROM `fulfillment-dwh-production.curated_data_shared_glovo.first_order_levels__first_order_levels` f
  JOIN `fulfillment-dwh-production.curated_data_shared_glovo.order_descriptors__order_descriptors_v3` o
    ON o.order_id = f.order_id_str
  WHERE f.p_order_activated_local_at_date BETWEEN date_from AND date_to
    AND o.order_country_code = 'PL' AND UPPER(TRIM(o.store_name)) = UPPER(partner)
    AND o.p_creation_date BETWEEN DATE_SUB(date_from, INTERVAL 7 DAY) AND DATE_ADD(date_to, INTERVAL 1 DAY)
    AND o.order_final_status = 'DeliveredStatus'
  GROUP BY 1
),
ns AS (
  SELECT DATE_TRUNC(DATE(p_created_date), MONTH) AS month,
    COUNTIF(is_delivered) AS ns_delivered,
    AVG(customer_delivery_time_minutes) AS ns_avg_cdt
  FROM `fulfillment-dwh-production.curated_data_shared_glovo.vendor_northstar_metrics_order_level_join__order_level_northstar_metrics_join`
  WHERE country_code = 'PL' AND UPPER(TRIM(store_name)) = UPPER(partner)
    AND DATE(p_created_date) BETWEEN date_from AND date_to
  GROUP BY 1
),
perseus AS (
  SELECT DATE_TRUNC(DATE(p_session_start_date), MONTH) AS month,
    SUM(count_events_order_created) AS perseus_orders,
    SUM(count_events_store_impression) AS perseus_impressions,
    SUM(count_events_store_accessed) AS perseus_visits
  FROM `fulfillment-dwh-production.curated_data_shared_glovo.perseus_store_metrics__store_address_metrics`
  WHERE CAST(store_address_id AS STRING) IN (SELECT store_address_id FROM addresses)
    AND DATE(p_session_start_date) BETWEEN date_from AND date_to
  GROUP BY 1
),
ads AS (
  SELECT DATE_TRUNC(DATE(p_report_date), MONTH) AS month,
    SUM(total_viewed_impressions) AS ads_impressions,
    SUM(total_clicks) AS ads_clicks,
    SUM(total_attributed_orders) AS ads_orders,
    SUM(ad_spent_clicks_eur) AS ads_spend_eur,
    SUM(ad_revenue_eur) AS ads_partner_cost_eur
  FROM `fulfillment-dwh-production.curated_data_shared_glovo.ads_campaign_performance__partner_daily_metrics`
  WHERE country_code = 'PL' AND UPPER(TRIM(chain_name)) = UPPER(partner)
    AND DATE(p_report_date) BETWEEN date_from AND date_to
  GROUP BY 1
)
SELECT
  FORMAT_DATE('%Y-%m', okr.month) AS month,
  okr.okr_orders,
  -- order_descriptors
  od.od_orders,
  ROUND(SAFE_DIVIDE(od.od_orders, okr.okr_orders), 3) AS od_orders_vs_okr,
  ROUND(SAFE_DIVIDE(od.od_basket_eur, okr.okr_gmv_eur), 3) AS od_basket_vs_okr_gmv,
  ROUND(SAFE_DIVIDE(od.od_gmv_eff_eur, od.od_basket_eur), 3) AS od_effective_share_of_basket,
  od.od_null_effective,
  -- first_order_levels (nowi klienci)
  ROUND(SAFE_DIVIDE(fol.fol_rows, od.od_orders), 3) AS fol_coverage_of_orders,
  fol.fol_new_customers,
  ROUND(SAFE_DIVIDE(fol.fol_new_customers, od.od_orders), 3) AS fol_nc_share,
  ROUND(SAFE_DIVIDE(fol.fol_prime_rows, fol.fol_rows), 3) AS fol_prime_share,
  -- Northstar
  ROUND(SAFE_DIVIDE(ns.ns_delivered, okr.okr_orders), 3) AS ns_orders_vs_okr,
  ROUND(ns.ns_avg_cdt, 1) AS ns_avg_cdt,
  -- Perseus
  ROUND(SAFE_DIVIDE(perseus.perseus_orders, okr.okr_orders), 3) AS perseus_orders_vs_okr,
  ROUND(SAFE_DIVIDE(perseus.perseus_visits, perseus.perseus_impressions), 4) AS perseus_ctr,
  -- Ads
  ads.ads_impressions,
  ads.ads_clicks,
  ROUND(SAFE_DIVIDE(ads.ads_clicks, ads.ads_impressions), 4) AS ads_ctr,
  ads.ads_orders,
  ROUND(ads.ads_spend_eur) AS ads_spend_eur,
  ROUND(ads.ads_partner_cost_eur) AS ads_partner_cost_eur
FROM okr
LEFT JOIN od USING (month)
LEFT JOIN fol USING (month)
LEFT JOIN ns USING (month)
LEFT JOIN perseus USING (month)
LEFT JOIN ads USING (month)
ORDER BY month;
