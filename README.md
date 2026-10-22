# Deep Dive 2.0

Web app (Google Apps Script + BigQuery) to replace the old "Automated Deep Dive per Partner" sheet.
Same Apps Script setup as Promo Log 2.0, with its own UI: `doGet` serves `Index.html`, and the server reads BigQuery through the
Advanced Service in the `dhub-glovo` project.

## What it shows

Pick a partner (name, Store ID or Store Address ID), a current period and a comparison period.

| Tab | Source table | Metrics |
|---|---|---|
| Overview | all | orders, GMV (= Manager Portal), AOV, paid by customers, basket value, customers, order frequency, active stores, new customers, % promo, % Prime, partner ad investment, ROAS, CVR, delivery time |
| Promo & Prime | `promos_okr__promos_okr_tracker_v2`, `order_descriptors_v3` | promo / non-promo orders and GMV, discounts (partner / Glovo), cost per promo order, Prime |
| Ads | `ads_campaign_performance__partner_daily_metrics` | impressions, clicks, CTR, ad orders, CVR, ad GMV, spend, credits, partner investment, ROAS, new / reactivated customers |
| Funnel | `perseus_store_metrics__store_address_metrics` | impressions → visits → cart → checkout → order |
| Operations | `vendor_northstar_metrics_order_level_join` | delivery time, prep time, AWTP, % cancelled by partner, % WMI |
| By City Tier | all | the same metrics split into WARSAW / LARGE / MEDIUM / SMALL |
| Cities & Branches | `order_descriptors_v3`, Promos OKR, Northstar | active / new / churned stores; every city and every store address (with status): orders, GMV, AOV, new customers, % promo, partner discounts, delivery time, % cancelled by partner |
| Menu | `bought_products_looker__bought_products` | every product: sales value, share, orders, quantity, avg price, days on sale, sales per day on sale; type Core / LTO / New / Not sold now |
| Data Health | all | monthly audit of every source table (see below) |

Every tab shows a daily chart (comparison aligned by day) and a tier table. The line at the bottom of each
KPI card is the daily trend in the current period.

All tables sort by clicking a column and show the change in value (Δ) and in % (Δ %); "new" means the
comparison period was 0. **Export to Excel** (button next to the period chips) downloads one file with
sheets Summary, By tier, Cities, Branches, Menu and Daily (full tables, no row limit).

**Customers** = unique customers with a delivered order in the period. **Order frequency** = delivered
orders / customers in the period (compare periods of the same length). **Active stores** = store addresses
with at least one delivered order; **new** = active now but not in the comparison period, **churned** = the reverse.

Menu product types: **LTO / limited** = on sale for less than 60% of the current period's days;
**New** = not sold in the comparison period; **Core** = everything else sold now; **Not sold now** = only in
the comparison period. "Sales / day on sale" compares LTOs with always-on products fairly.

## What changed vs the old sheet

- **Bad data is not shown as real numbers.** Each source has a `reliableFrom` date in `Config.gs`,
  set from `sql/reliability_check.sql` (3 partners compared month by month against Promos OKR):

  | Source | Reliable from | Evidence |
  |---|---|---|
  | Promos OKR | whole history | reference |
  | order_descriptors + first_order_levels | 2024-07-01 (earliest checked) | orders = OKR ±0.1%, every order has a first-order row |
  | Northstar | 2024-07-01 (earliest checked) | delivered = OKR ±1% |
  | Ads | 2025-04-01 | table starts 2025-03-14 (test); amounts still to verify against ORR |
  | Perseus | 2026-01-01 | orders created = OKR +1–3% (includes cancelled) |
  | Perseus impressions / CTR | 2026-03-01 | impressions incomplete in Jan–Feb 2026 (CTR > 1 in January) |

  Metric-level dates live in `DD_METRIC_RELIABLE_FROM`. If a period falls before that
  date, the KPI shows "n/a". If it only partly overlaps, the KPI gets a "partial" warning.
- **EUR vs PLN.** The ads and promo tables only store EUR, and the old sheet showed those amounts as
  if they were PLN. The app converts them at the **daily** EUR→PLN rate taken from orders
  (`order_total_purchase_local / order_total_purchase_eur`). The rate in Settings is only a fallback.
- **GMV = Manager Portal.** GMV and AOV use `GMVALU_local_currency` from the P&L table
  `financial_reports_pnl__kpis_order_level`, joined by `order_id`. This is the same number partners see as
  "Sprzedaż" in Manager Portal and the same as the `pnl_order_level` Looker (checked on SAID 128045,
  09.2026: 15 447,18 zł). Shown alongside: **Paid by customers** (`order_total_effective_purchase_local`,
  after all discounts) and **Basket value** (`order_total_purchase_local`, before discounts).
- **Local dates.** Orders are assigned to days by `order_activated_local_at`, like in Looker, not by UTC.
- **Fixed periods.** In the old sheet the YoY column was empty whenever Comparison = LY. Promo data
  was also lost on the join, because it was joined on 5 keys at once.
- **Only delivered orders.** Prime and new-customer counts used to include cancelled orders.
- **Faster.** The queries run in parallel and filter on table partitions; results are cached for 1 h.

## Comparison periods

Presets also suggest a comparison. The comparison dates can always be edited by hand, which switches to "custom".

| Current | Suggested comparison |
|---|---|
| 7d / 28d | the 7 / 28 days before |
| MTD | the same days of the previous month (1–20 Oct vs 1–20 Sep) |
| Last month | the previous full month |
| QTD | the same days of the previous quarter |
| YTD | the same dates last year (YTD LY) |
| any range of full months (e.g. Jan–Sep) | the same number of preceding full months (Apr–Dec) |
| any other range | the same number of days right before |

"vs same period last year" works for any range. Until the `reliableFrom` dates allow 2025, the
comparison KPIs show "n/a" for sources not trusted in 2025.

## Data Health: auditing the tables

The **Data Health** tab, or `sql/data_audit.sql` in the BigQuery console, shows for each table and each month:

- row count, number of days with data, and the first day with data;
- the main sums, e.g. for ads: impressions and clicks, rows without impressions, and the first day with impressions;
- a chart of orders per month from 5 sources side by side. Where one line drifts away from the
  others, that source is broken for that month;
- the column list of every table, to look for PLN columns and session-based Perseus metrics.

Once we know from when each table makes sense, an admin enters those dates in **Settings**. They are
stored in Script Properties, so no deploy is needed. The same goes for the EUR→PLN rate.

## Deploy

1. Create a new Apps Script project (standalone, or bound to a sheet).
2. Copy in `Code.gs`, `Config.gs`, `BigQuery.gs`, `Queries.gs`, `DataHealth.gs` and `Index.html`
   (or use `clasp push`), plus `appsscript.json`. To see the manifest: Project Settings → Show "appsscript.json".
3. Services → add **BigQuery API** (v2). It is already declared in the manifest.
4. Deploy → New deployment → Web app. Set **Execute as: Me** and **Who has access: anyone in the domain**.
   With *User accessing the web app* every user needs their own BigQuery access to `dhub-glovo` and must tick
   BigQuery on the consent screen; otherwise queries fail with "You do not have permission to call bigquery.jobs.insert".
5. Admins are listed in `DD_ADMIN_EMAILS` (`Config.gs`).

## Local preview

`Index.html` opened directly in a browser (outside Apps Script) uses built-in mock data
(`MOCK` at the end of the file). Use it to check the layout without BigQuery. The numbers are fake.

## Open questions

- Perseus: `count_events_*` counts events, not unique sessions, which is why impressions are higher than in the Perseus dashboard. We need to find a session-based metric in the schema.
- Ads: check spend / partner investment against ORR, especially months where partner cost is ~0 while spend is high (fully Glovo-funded?) and 2025-10/11 spikes.
- Promo orders vs Growth Promos OKR: which filters does that Looker use?
