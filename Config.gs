/**
 * Konfiguracja Deep Dive Tool 2.0
 */
var DD_PROJECT_ID = 'dhub-glovo';
var DD_DATASET = 'fulfillment-dwh-production.curated_data_shared_glovo';
var DD_COUNTRY = 'PL';
var DD_DEFAULT_EUR_PLN = 4.25;

/**
 * GMV = GMVALU_local_currency z P&L (financial_reports_pnl__kpis_order_level), ta sama liczba
 * co "Sprzedaż" w Manager Portalu i w Lookerze pnl_order_level (sprawdzone: SAID 128045, 09.2026,
 * 15 447,18 zł). Z niej liczy się AOV.
 * Obok pokazujemy:
 *  - "Paid by customers" = order_total_effective_purchase_local (po wszystkich rabatach),
 *  - "Basket value" = order_total_purchase_local (przed rabatami).
 */
var DD_GMV_TABLE = 'financial_reports_pnl__kpis_order_level';
var DD_GMV_COLUMN = 'order_total_effective_purchase_local'; // "Paid by customers"

/**
 * Źródła danych. reliableFrom = pierwszy dzień, od którego ufamy danym.
 * Ustalone sql/reliability_check.sql (3 partnerzy, 10.2026): order_descriptors, first_order_levels
 * i Northstar zgadzają się z Promos OKR co do zamówienia od 2024-07 (wcześniej nie sprawdzane),
 * Ads ma dane od 2025-04, Perseus od 2026-01. Promos OKR jest OK historycznie (null).
 * Wartości można nadpisać z zakładki Data Health (Script Properties: RELIABLE_FROM_<key>)
 * po tym, jak audyt pokaże dokładny dzień, od którego dane mają sens.
 */
var DD_SOURCES = {
  orders: {
    label: 'Orders & customers',
    table: 'order_descriptors__order_descriptors_v3',
    dateExpr: 'DATE(order_activated_local_at)',
    reliableFrom: '2024-07-01'
  },
  promo: {
    label: 'Promotions (Promos OKR tracker)',
    table: 'promos_okr__promos_okr_tracker_v2',
    dateExpr: 'p_creation_date',
    reliableFrom: null
  },
  ads: {
    label: 'Ads (campaign performance)',
    table: 'ads_campaign_performance__partner_daily_metrics',
    dateExpr: 'DATE(p_report_date)',
    reliableFrom: '2025-04-01'
  },
  funnel: {
    label: 'Funnel (Perseus)',
    table: 'perseus_store_metrics__store_address_metrics',
    dateExpr: 'DATE(p_session_start_date)',
    reliableFrom: '2026-01-01'
  },
  menu: {
    label: 'Menu (bought products)',
    table: 'bought_products_looker__bought_products',
    dateExpr: 'DATE(CAST(p_creation_date AS TIMESTAMP))',
    reliableFrom: null // jeszcze nie sprawdzone; patrz Data Health
  },
  ops: {
    label: 'Operations (Northstar)',
    table: 'vendor_northstar_metrics_order_level_join__order_level_northstar_metrics_join',
    dateExpr: 'DATE(p_created_date)',
    reliableFrom: '2024-07-01'
  }
};

/**
 * Metryki z późniejszą datą niż ich źródło. Perseus: zamówienia i wizyty OK od 2026-01,
 * ale impressions w 01-02.2026 są niepełne (CTR > 1 w styczniu), więc od 2026-03.
 */
var DD_METRIC_RELIABLE_FROM = {
  fImpr: '2026-03-01',
  fCtr: '2026-03-01'
};

var DD_ADMIN_EMAILS = [
  'oliwia.korobczyc@glovoapp.com'
];

/**
 * Podział miast na tiery (ten sam co w starym Deep Dive).
 */
var DD_TIERS = {
  WARSAW: ['WAW'],
  LARGE: ['GDN', 'KRA', 'LOD', 'WRO', 'POZ', 'TUN'],
  MEDIUM: ['KTW', 'QLU', 'SZZ', 'QYY', 'SZY', 'BZG', 'QLC', 'SOS', 'RZE', 'ELB',
           'CZW', 'OPL', 'BYT', 'KLC', 'GZW', 'IEG', 'RDO', 'OSZ', 'PLK', 'QEO',
           'TCH', 'GRU', 'WLC', 'TAN', 'WBR', 'KAL', 'PBZ', 'SZT', 'BZE']
};
var DD_TIER_ORDER = ['WARSAW', 'LARGE', 'MEDIUM', 'SMALL'];

function getReliableFrom_(key) {
  var override = PropertiesService.getScriptProperties().getProperty('RELIABLE_FROM_' + key);
  if (override === 'none') return null;
  return override || DD_SOURCES[key].reliableFrom;
}

function getEurPln_() {
  var v = parseFloat(PropertiesService.getScriptProperties().getProperty('EUR_PLN'));
  return isNaN(v) ? DD_DEFAULT_EUR_PLN : v;
}

function isAdmin_() {
  var email = (Session.getActiveUser().getEmail() || '').toLowerCase();
  return DD_ADMIN_EMAILS.indexOf(email) !== -1;
}
