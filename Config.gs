/**
 * Konfiguracja Deep Dive Tool 2.0
 */
var DD_PROJECT_ID = 'dhub-glovo';
var DD_DATASET = 'fulfillment-dwh-production.curated_data_shared_glovo';
var DD_COUNTRY = 'PL';
var DD_DEFAULT_EUR_PLN = 4.25;

/**
 * Kolumna GMV z order_descriptors (PLN). Biznes chce GMV "effective", czyli kwotę faktycznie
 * zapłaconą przez klienta (po rabatach). Gdy potwierdzimy nazwę kolumny (Data Health →
 * Table schemas → order_descriptors__order_descriptors_v3), wpisz ją tutaj.
 * order_total_purchase_local = wartość koszyka PRZED rabatami.
 */
var DD_GMV_COLUMN = 'order_total_purchase_local';

/**
 * Źródła danych. reliableFrom = pierwszy dzień, od którego ufamy danym.
 * Stare tabele z Delty mają śmieci w 2025, więc domyślnie startujemy od 2026-01-01.
 * Promos OKR jest OK historycznie (reliableFrom = null).
 * Wartości można nadpisać z zakładki Data Health (Script Properties: RELIABLE_FROM_<key>)
 * po tym, jak audyt pokaże dokładny dzień, od którego dane mają sens.
 */
var DD_SOURCES = {
  orders: {
    label: 'Orders & customers',
    table: 'order_descriptors__order_descriptors_v3',
    dateExpr: 'DATE(order_activated_at)',
    reliableFrom: '2026-01-01'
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
    reliableFrom: '2026-01-01'
  },
  funnel: {
    label: 'Funnel (Perseus)',
    table: 'perseus_store_metrics__store_address_metrics',
    dateExpr: 'DATE(p_session_start_date)',
    reliableFrom: '2026-01-01'
  },
  ops: {
    label: 'Operations (Northstar)',
    table: 'vendor_northstar_metrics_order_level_join__order_level_northstar_metrics_join',
    dateExpr: 'DATE(p_created_date)',
    reliableFrom: '2026-01-01'
  }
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
