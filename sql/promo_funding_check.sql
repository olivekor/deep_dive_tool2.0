-- Dlaczego "% funded by partner" != ustawione 50/50? Partner 479129, wrzesień 2026.
-- sid może być Store ID albo Store Address ID: filtr łapie oba.

DECLARE sid STRING DEFAULT '479129';
DECLARE date_from DATE DEFAULT '2026-09-01';
DECLARE date_to DATE DEFAULT '2026-09-30';

-- 1) Promos OKR tracker (z tego liczy Deep Dive): podział kosztu, Prime vs reszta, dziennie.
--    other_eur = koszt, który nie jest ani partner, ani Glovo (np. 3rd party).
SELECT p_creation_date AS day,
  SUM(promo_orders) AS promo_orders,
  ROUND(SUM(total_promotool_discounts), 2) AS total_eur,
  ROUND(SUM(total_promotool_discounts_partner_funded), 2) AS partner_eur,
  ROUND(SUM(total_promotool_discounts_glovo_funded), 2) AS glovo_eur,
  ROUND(SUM(total_promotool_discounts - total_promotool_discounts_partner_funded - total_promotool_discounts_glovo_funded), 2) AS other_eur,
  ROUND(SUM(total_promotool_discounts_prime_partner), 2) AS prime_partner_eur,
  ROUND(SUM(total_promotool_discounts_prime_glovo), 2) AS prime_glovo_eur,
  ROUND(SUM(total_promotool_discounts_prime_3rd_party), 2) AS prime_3rd_party_eur,
  ROUND(SAFE_DIVIDE(SUM(total_promotool_discounts_partner_funded),
    SUM(total_promotool_discounts_partner_funded + total_promotool_discounts_glovo_funded)), 3) AS partner_share
FROM `fulfillment-dwh-production.curated_data_shared_glovo.promos_okr__promos_okr_tracker_v2`
WHERE country_code = 'PL'
  AND (CAST(store_id AS STRING) = sid OR CAST(store_address_id AS STRING) = sid)
  AND p_creation_date BETWEEN date_from AND date_to
GROUP BY ROLLUP(1)
ORDER BY day NULLS LAST;

-- 2) Które promocje faktycznie zadziałały na zamówieniach tego partnera we wrześniu?
--    Jeśli obok promo 50/50 działała druga (np. Prime albo 100% partnera), to ona podbija udział partnera.
SELECT pp.partner_promotion_id, pp.partner_promotion_type, pp.partner_promotion_pct, pp.partner_promotion_is_prime,
  DATE(pp.partner_promotion_started_at) AS started, DATE(pp.partner_promotion_ended_at) AS ended,
  COUNT(DISTINCT pd.order_id) AS orders
FROM `fulfillment-dwh-production.curated_data_shared_glovo.pricing_discounts__pricing_discounts` pd
JOIN `fulfillment-dwh-production.curated_data_shared_glovo.discounts__discounts_partner_promotions` pp
  ON pd.partner_promotion_id = pp.partner_promotion_id
JOIN `fulfillment-dwh-production.curated_data_shared_glovo.order_descriptors__order_descriptors_v3` od
  ON CAST(od.order_id AS STRING) = CAST(pd.order_id AS STRING)
WHERE od.order_country_code = 'PL'
  AND (CAST(od.store_id AS STRING) = sid OR CAST(od.store_address_id AS STRING) = sid)
  AND od.p_creation_date BETWEEN DATE_SUB(date_from, INTERVAL 7 DAY) AND DATE_ADD(date_to, INTERVAL 1 DAY)
  AND DATE(od.order_activated_local_at) BETWEEN date_from AND date_to
  AND od.order_final_status = 'DeliveredStatus'
GROUP BY 1, 2, 3, 4, 5, 6
ORDER BY orders DESC;

-- 3) Kolumny z kwotami rabatu per zamówienie (szukamy podziału partner / Glovo na poziomie promocji).
--    Wystarczy kilka wierszy: zobaczymy, jakie pola są w tabeli i jak rozkłada się koszt.
SELECT pd.*
FROM `fulfillment-dwh-production.curated_data_shared_glovo.pricing_discounts__pricing_discounts` pd
JOIN `fulfillment-dwh-production.curated_data_shared_glovo.order_descriptors__order_descriptors_v3` od
  ON CAST(od.order_id AS STRING) = CAST(pd.order_id AS STRING)
WHERE od.order_country_code = 'PL'
  AND (CAST(od.store_id AS STRING) = sid OR CAST(od.store_address_id AS STRING) = sid)
  AND od.p_creation_date BETWEEN DATE_SUB(date_from, INTERVAL 7 DAY) AND DATE_ADD(date_to, INTERVAL 1 DAY)
  AND DATE(od.order_activated_local_at) BETWEEN date_from AND date_to
  AND pd.partner_promotion_id IS NOT NULL
LIMIT 20;
