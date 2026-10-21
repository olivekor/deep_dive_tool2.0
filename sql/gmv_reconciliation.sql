-- Skąd różnica GMV: Deep Dive vs Manager Portal ("Sprzedaż")?
-- Liczy kilka możliwych definicji GMV dla jednego adresu i okresu. Szukamy kolumny,
-- która daje dokładnie liczbę z Manager Portalu. Ustaw SAID i daty jak w portalu.

DECLARE said STRING DEFAULT '128045';
DECLARE date_from DATE DEFAULT '2026-10-01';
DECLARE date_to DATE DEFAULT '2026-10-20';

-- 1) Definicje GMV z order_descriptors (data lokalna vs UTC, różne kolumny kwot)
WITH o AS (
  SELECT *
  FROM `fulfillment-dwh-production.curated_data_shared_glovo.order_descriptors__order_descriptors_v3`
  WHERE CAST(store_address_id AS STRING) = said
    AND p_creation_date BETWEEN DATE_SUB(date_from, INTERVAL 7 DAY) AND DATE_ADD(date_to, INTERVAL 1 DAY)
),
bp AS (
  SELECT SUM(products_value_delivered) AS products_value, COUNT(DISTINCT delivered_order_id) AS orders
  FROM `fulfillment-dwh-production.curated_data_shared_glovo.bought_products_looker__bought_products`
  WHERE CAST(store_address_id AS STRING) = said
    AND DATE(CAST(p_creation_date AS TIMESTAMP)) BETWEEN date_from AND date_to
)
SELECT
  -- data lokalna, tylko dostarczone (tak liczy Deep Dive)
  COUNTIF(final_ok AND local_in) AS orders_delivered_local,
  ROUND(SUM(IF(final_ok AND local_in, order_total_effective_purchase_local, 0)), 2) AS effective_local_DEEP_DIVE,
  ROUND(SUM(IF(final_ok AND local_in, order_total_purchase_local, 0)), 2) AS basket_local,
  ROUND(SUM(IF(final_ok AND local_in, order_estimated_purchase_local, 0)), 2) AS estimated_local,
  ROUND(SUM(IF(final_ok AND local_in, order_transacted_value_local, 0)), 2) AS transacted_local,
  ROUND(SUM(IF(final_ok AND local_in, order_total_effective_purchase_local + COALESCE(order_balance_discount_local, 0), 0)), 2) AS effective_plus_balance_discount,
  ROUND(SUM(IF(final_ok AND local_in, order_total_effective_purchase_local + COALESCE(order_delivery_fee_local, 0) + COALESCE(order_service_fee_local, 0), 0)), 2) AS effective_plus_fees,
  ROUND(SUM(IF(final_ok AND local_in, order_total_purchase_local - COALESCE(order_balance_discount_local, 0), 0)), 2) AS basket_minus_balance_discount,
  -- data UTC zamiast lokalnej
  COUNTIF(final_ok AND utc_in) AS orders_delivered_utc,
  ROUND(SUM(IF(final_ok AND utc_in, order_total_effective_purchase_local, 0)), 2) AS effective_utc,
  ROUND(SUM(IF(final_ok AND utc_in, order_total_purchase_local, 0)), 2) AS basket_utc,
  -- data utworzenia zamiast aktywacji
  ROUND(SUM(IF(final_ok AND DATE(order_created_local_at) BETWEEN date_from AND date_to, order_total_effective_purchase_local, 0)), 2) AS effective_created_local,
  -- wszystkie statusy (także anulowane)
  COUNTIF(local_in) AS orders_all_statuses,
  ROUND(SUM(IF(local_in, order_total_effective_purchase_local, 0)), 2) AS effective_all_statuses,
  ROUND(SUM(IF(local_in, order_total_purchase_local, 0)), 2) AS basket_all_statuses,
  -- wartość produktów z tabeli menu
  ANY_VALUE((SELECT products_value FROM bp)) AS bought_products_value,
  ANY_VALUE((SELECT orders FROM bp)) AS bought_products_orders
FROM (
  SELECT *,
    order_final_status = 'DeliveredStatus' AS final_ok,
    DATE(order_activated_local_at) BETWEEN date_from AND date_to AS local_in,
    DATE(order_activated_at) BETWEEN date_from AND date_to AS utc_in
  FROM o
);

-- 2) Rozbicie po statusie (czy portal liczy też inne statusy niż DeliveredStatus?)
SELECT order_final_status, COUNT(*) AS orders,
  ROUND(SUM(order_total_effective_purchase_local), 2) AS effective_local,
  ROUND(SUM(order_total_purchase_local), 2) AS basket_local
FROM `fulfillment-dwh-production.curated_data_shared_glovo.order_descriptors__order_descriptors_v3`
WHERE CAST(store_address_id AS STRING) = said
  AND p_creation_date BETWEEN DATE_SUB(date_from, INTERVAL 7 DAY) AND DATE_ADD(date_to, INTERVAL 1 DAY)
  AND DATE(order_activated_local_at) BETWEEN date_from AND date_to
GROUP BY 1 ORDER BY orders DESC;

-- 3) Dziennie: do porównania z dziennym wykresem w Manager Portalu
SELECT DATE(order_activated_local_at) AS day,
  COUNTIF(order_final_status = 'DeliveredStatus') AS orders,
  ROUND(SUM(IF(order_final_status = 'DeliveredStatus', order_total_effective_purchase_local, 0)), 2) AS effective_local,
  ROUND(SUM(IF(order_final_status = 'DeliveredStatus', order_total_purchase_local, 0)), 2) AS basket_local
FROM `fulfillment-dwh-production.curated_data_shared_glovo.order_descriptors__order_descriptors_v3`
WHERE CAST(store_address_id AS STRING) = said
  AND p_creation_date BETWEEN DATE_SUB(date_from, INTERVAL 7 DAY) AND DATE_ADD(date_to, INTERVAL 1 DAY)
  AND DATE(order_activated_local_at) BETWEEN date_from AND date_to
GROUP BY 1 ORDER BY 1;
