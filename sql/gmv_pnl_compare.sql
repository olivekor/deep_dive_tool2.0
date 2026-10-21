-- GMV z Lookera P&L (pnl_order_level) vs order_descriptors (Deep Dive), per zamówienie.
-- Te same tabele i joiny co Looker "pnl_order_level". Domyślnie: poprzedni pełny miesiąc,
-- data = order_started_local_at (jak w Lookerze).

DECLARE said INT64 DEFAULT 128045;
DECLARE date_from DATE DEFAULT DATE_TRUNC(DATE_SUB(CURRENT_DATE(), INTERVAL 1 MONTH), MONTH);
DECLARE date_to DATE DEFAULT LAST_DAY(DATE_SUB(CURRENT_DATE(), INTERVAL 1 MONTH));

CREATE TEMP TABLE cmp AS
WITH pnl AS (
  SELECT CAST(p.order_id AS STRING) AS order_id,
    ANY_VALUE(DATE(p.order_started_local_at)) AS day,
    SUM(k.GMVALU_local_currency) AS gmvalu_local,
    SUM(e.gmv_dh_local) AS gmv_dh_local,
    SUM(p.dhegmv_eur * p.fxrate) AS dhegmv_local
  FROM `fulfillment-dwh-production.curated_data_shared_glovo.financial_reports_pnl__pnl_order_level` p
  JOIN `fulfillment-dwh-production.curated_data_shared_glovo.financial_metrics__financial_order_metrics` f
    ON p.order_id = f.order_id AND DATE(p.p_creation_date) = f.p_creation_date
  JOIN `fulfillment-dwh-production.curated_data_shared_glovo.pnl_order_level_looker_enriched__pnl_order_level_looker_enriched` e
    ON p.order_id = e.order_id AND DATE(p.p_creation_date) = DATE(e.p_creation_date)
  JOIN `fulfillment-dwh-production.curated_data_shared_glovo.financial_reports_pnl__kpis_order_level` k
    ON p.order_id = k.order_id AND DATE(p.p_creation_date) = DATE(k.p_creation_date)
  WHERE p.order_country_code = 'PL'
    AND f.store_address_id = said
    AND DATE(p.p_creation_date) BETWEEN DATE_SUB(date_from, INTERVAL 7 DAY) AND DATE_ADD(date_to, INTERVAL 1 DAY)
    AND DATE(p.order_started_local_at) BETWEEN date_from AND date_to
  GROUP BY 1
),
od AS (
  SELECT CAST(order_id AS STRING) AS order_id, order_final_status AS status,
    DATE(order_activated_local_at) AS day,
    order_total_effective_purchase_local AS effective_local,
    order_total_purchase_local AS basket_local,
    order_delivery_fee_local AS delivery_fee, order_service_fee_local AS service_fee,
    order_balance_discount_local AS balance_discount
  FROM `fulfillment-dwh-production.curated_data_shared_glovo.order_descriptors__order_descriptors_v3`
  WHERE CAST(store_address_id AS STRING) = CAST(said AS STRING)
    AND p_creation_date BETWEEN DATE_SUB(date_from, INTERVAL 7 DAY) AND DATE_ADD(date_to, INTERVAL 1 DAY)
)
SELECT COALESCE(pnl.order_id, od.order_id) AS order_id, pnl.day AS pnl_day, od.day AS od_day, od.status,
  pnl.gmvalu_local, pnl.gmv_dh_local, pnl.dhegmv_local,
  od.effective_local, od.basket_local, od.delivery_fee, od.service_fee, od.balance_discount,
  pnl.order_id IS NOT NULL AS in_pnl,
  (od.status = 'DeliveredStatus' AND od.day BETWEEN date_from AND date_to) AS in_deep_dive
FROM pnl FULL OUTER JOIN od ON pnl.order_id = od.order_id
WHERE pnl.order_id IS NOT NULL OR (od.day BETWEEN date_from AND date_to);

-- 1) Sumy: który GMV z P&L = Manager Portal i jak ma się do Deep Dive
SELECT
  COUNTIF(in_pnl) AS orders_pnl,
  COUNTIF(in_deep_dive) AS orders_deep_dive,
  COUNTIF(in_pnl AND NOT in_deep_dive) AS orders_only_pnl,
  COUNTIF(in_deep_dive AND NOT in_pnl) AS orders_only_deep_dive,
  ROUND(SUM(IF(in_pnl, gmvalu_local, 0)), 2) AS pnl_gmvalu_local,
  ROUND(SUM(IF(in_pnl, gmv_dh_local, 0)), 2) AS pnl_gmv_dh_local,
  ROUND(SUM(IF(in_pnl, dhegmv_local, 0)), 2) AS pnl_dhegmv_local,
  ROUND(SUM(IF(in_deep_dive, effective_local, 0)), 2) AS deep_dive_effective,
  ROUND(SUM(IF(in_deep_dive, basket_local, 0)), 2) AS deep_dive_basket,
  -- te same zamówienia w obu źródłach: różnica wynika z definicji, nie z listy zamówień
  ROUND(SUM(IF(in_pnl AND in_deep_dive, gmvalu_local, 0)), 2) AS both_gmvalu,
  ROUND(SUM(IF(in_pnl AND in_deep_dive, effective_local, 0)), 2) AS both_effective,
  ROUND(SUM(IF(in_pnl AND in_deep_dive, basket_local, 0)), 2) AS both_basket,
  ROUND(SUM(IF(in_pnl AND in_deep_dive, effective_local + COALESCE(delivery_fee, 0) + COALESCE(service_fee, 0), 0)), 2) AS both_effective_plus_fees,
  ROUND(SUM(IF(in_pnl AND in_deep_dive, effective_local + COALESCE(balance_discount, 0), 0)), 2) AS both_effective_plus_balance
FROM cmp;

-- 2) Zamówienia, które są tylko w jednym źródle (status / dzień tłumaczą różnicę w liczbie)
SELECT order_id, in_pnl, in_deep_dive, status, pnl_day, od_day, ROUND(gmvalu_local, 2) AS gmvalu_local, ROUND(effective_local, 2) AS effective_local
FROM cmp WHERE in_pnl != in_deep_dive
ORDER BY COALESCE(gmvalu_local, effective_local) DESC LIMIT 50;

-- 3) Największe różnice na tych samych zamówieniach (co dokłada P&L do kwoty)
SELECT order_id, status, ROUND(gmvalu_local, 2) AS gmvalu_local, ROUND(gmv_dh_local, 2) AS gmv_dh_local,
  ROUND(effective_local, 2) AS effective_local, ROUND(basket_local, 2) AS basket_local,
  delivery_fee, service_fee, balance_discount,
  ROUND(gmvalu_local - effective_local, 2) AS diff_gmvalu_vs_effective
FROM cmp WHERE in_pnl AND in_deep_dive
ORDER BY ABS(gmvalu_local - effective_local) DESC LIMIT 50;
