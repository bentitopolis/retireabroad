(function (root) {
  'use strict';

  var ATTR_KEYS = [
    'utm_source',
    'utm_medium',
    'utm_campaign',
    'utm_term',
    'utm_content',
    'gclid',
    'fbclid',
  ];

  var FIRST_TOUCH_STORAGE_KEY = 'rethaire_first_touch_attr_v1';
  var LAST_TOUCH_STORAGE_KEY = 'rethaire_last_touch_attr_v1';
  var APPLE_APP_ID = 'id6749559210';
  var DEFAULT_WEB_SOURCE = 'retireabroad.info';
  var DEFAULT_WEB_MEDIUM = 'web';

  // extract clean attribution parameters from a query string
  function parseCampaignParams(searchString) {
    var result = {};
    if (!searchString) {
      return result;
    }
    var normalized = String(searchString).replace(/^\?/, '');
    var searchParams = new URLSearchParams(normalized);
    for (var i = 0; i < ATTR_KEYS.length; i += 1) {
      var key = ATTR_KEYS[i];
      var val = searchParams.get(key);
      if (val && String(val).trim() !== '') {
        result[key] = String(val).trim();
      }
    }
    return result;
  }

  // infer referral source when visitor arrives from an external domain without utm tags
  function inferReferrerParams(referrerUrl, currentHostname) {
    if (!referrerUrl) {
      return {};
    }
    try {
      var ref = new URL(referrerUrl);
      var refHost = (ref.hostname || '').toLowerCase().replace(/^www\./, '');
      var curHost = String(currentHostname || '').toLowerCase().replace(/^www\./, '');
      if (!refHost || (curHost && refHost === curHost)) {
        return {};
      }
      return {
        utm_source: refHost,
        utm_medium: 'referral',
      };
    } catch (_err) {
      return {};
    }
  }

  function hasAnyAttrKey(obj) {
    if (!obj || typeof obj !== 'object') {
      return false;
    }
    for (var i = 0; i < ATTR_KEYS.length; i += 1) {
      if (obj[ATTR_KEYS[i]]) {
        return true;
      }
    }
    return false;
  }

  function readStorageJson(storage, key) {
    if (!storage) {
      return null;
    }
    try {
      var raw = storage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (_err) {
      return null;
    }
  }

  function writeStorageJson(storage, key, value) {
    if (!storage) {
      return false;
    }
    try {
      storage.setItem(key, JSON.stringify(value));
      return true;
    } catch (_err) {
      return false;
    }
  }

  // persist first-touch and latest-touch attribution across multi-page navigation
  function resolveAndPersistAttribution(options) {
    var opts = options || {};
    var search = opts.search || '';
    var referrer = opts.referrer || '';
    var hostname = opts.hostname || '';
    var localStore = opts.localStorage || null;
    var sessionStore = opts.sessionStorage || null;

    var incoming = parseCampaignParams(search);
    var firstTouch =
      readStorageJson(localStore, FIRST_TOUCH_STORAGE_KEY) ||
      readStorageJson(sessionStore, FIRST_TOUCH_STORAGE_KEY);
    var lastTouch =
      readStorageJson(sessionStore, LAST_TOUCH_STORAGE_KEY) ||
      readStorageJson(localStore, LAST_TOUCH_STORAGE_KEY);

    if (hasAnyAttrKey(incoming)) {
      if (!hasAnyAttrKey(firstTouch)) {
        firstTouch = incoming;
        if (!writeStorageJson(localStore, FIRST_TOUCH_STORAGE_KEY, firstTouch)) {
          writeStorageJson(sessionStore, FIRST_TOUCH_STORAGE_KEY, firstTouch);
        }
      }
      lastTouch = incoming;
      writeStorageJson(sessionStore, LAST_TOUCH_STORAGE_KEY, lastTouch);
      writeStorageJson(localStore, LAST_TOUCH_STORAGE_KEY, lastTouch);
    } else if (!hasAnyAttrKey(firstTouch) && !hasAnyAttrKey(lastTouch)) {
      var inferred = inferReferrerParams(referrer, hostname);
      if (hasAnyAttrKey(inferred)) {
        firstTouch = inferred;
        lastTouch = inferred;
        if (!writeStorageJson(localStore, FIRST_TOUCH_STORAGE_KEY, firstTouch)) {
          writeStorageJson(sessionStore, FIRST_TOUCH_STORAGE_KEY, firstTouch);
        }
        writeStorageJson(sessionStore, LAST_TOUCH_STORAGE_KEY, lastTouch);
      }
    }

    if (hasAnyAttrKey(lastTouch)) {
      return Object.assign({}, lastTouch);
    }
    return Object.assign({}, firstTouch || {});
  }

  // build google play store url with url-encoded install referrer payload
  function buildGooglePlayUrl(rawHref, attr) {
    if (!rawHref) {
      return rawHref;
    }
    var url;
    try {
      url = new URL(rawHref, 'https://www.retireabroad.info');
    } catch (_err) {
      return rawHref;
    }
    if (url.hostname !== 'play.google.com' || url.pathname.indexOf('/store/apps/details') !== 0) {
      return rawHref;
    }

    var referrerParams = new URLSearchParams();
    var sourceAttr = attr && hasAnyAttrKey(attr) ? attr : {
      utm_source: DEFAULT_WEB_SOURCE,
      utm_medium: DEFAULT_WEB_MEDIUM,
    };

    if (!sourceAttr.utm_source) {
      sourceAttr = Object.assign(
        {
          utm_source: sourceAttr.gclid ? 'google' : sourceAttr.fbclid ? 'meta' : DEFAULT_WEB_SOURCE,
          utm_medium: sourceAttr.gclid || sourceAttr.fbclid ? 'cpc' : DEFAULT_WEB_MEDIUM,
        },
        sourceAttr
      );
    }

    for (var i = 0; i < ATTR_KEYS.length; i += 1) {
      var key = ATTR_KEYS[i];
      if (sourceAttr[key]) {
        referrerParams.set(key, String(sourceAttr[key]));
      }
    }

    url.searchParams.set('referrer', referrerParams.toString());
    return url.toString();
  }

  // build apple app store url with campaign token parameters
  function buildAppleStoreUrl(rawHref, attr, providerToken) {
    if (!rawHref) {
      return rawHref;
    }
    var url;
    try {
      url = new URL(rawHref, 'https://www.retireabroad.info');
    } catch (_err) {
      return rawHref;
    }
    var isAppleHost = url.hostname === 'apps.apple.com' || url.hostname === 'itunes.apple.com';
    if (!isAppleHost || url.pathname.indexOf(APPLE_APP_ID) === -1) {
      return rawHref;
    }

    var safeAttr = attr || {};
    var campaignToken =
      safeAttr.utm_campaign ||
      safeAttr.utm_source ||
      (safeAttr.gclid ? 'google_ads' : safeAttr.fbclid ? 'meta_ads' : 'retireabroad_web');

    if (providerToken && !url.searchParams.get('pt')) {
      url.searchParams.set('pt', String(providerToken));
    }
    url.searchParams.set('ct', String(campaignToken).slice(0, 40));
    url.searchParams.set('mt', '8');
    return url.toString();
  }

  // append utm, gclid, and fbclid parameters onto tally partner onboarding links
  function buildTallyUrl(rawHref, attr) {
    if (!rawHref) {
      return rawHref;
    }
    var url;
    try {
      url = new URL(rawHref, 'https://www.retireabroad.info');
    } catch (_err) {
      return rawHref;
    }
    if (url.hostname !== 'tally.so' && !/\.tally\.so$/i.test(url.hostname)) {
      return rawHref;
    }

    var safeAttr = attr || {};
    for (var i = 0; i < ATTR_KEYS.length; i += 1) {
      var key = ATTR_KEYS[i];
      if (safeAttr[key] && !url.searchParams.get(key)) {
        url.searchParams.set(key, String(safeAttr[key]));
      }
    }
    return url.toString();
  }

  // classify outbound links for gtm datalayer and meta pixel tracking
  function classifyOutboundLink(rawHref) {
    if (!rawHref) {
      return null;
    }
    var url;
    try {
      url = new URL(rawHref, 'https://www.retireabroad.info');
    } catch (_err) {
      return null;
    }
    var host = (url.hostname || '').toLowerCase();
    if (
      (host === 'apps.apple.com' || host === 'itunes.apple.com') &&
      url.pathname.indexOf(APPLE_APP_ID) !== -1
    ) {
      return { dataLayerEvent: 'click_download_ios', metaEvent: 'ClickDownloadIOS' };
    }
    if (
      host === 'play.google.com' &&
      url.pathname.indexOf('/store/apps/details') === 0 &&
      url.searchParams.get('id') === 'info.retireabroad'
    ) {
      return { dataLayerEvent: 'click_download_android', metaEvent: 'ClickDownloadAndroid' };
    }
    if (host === 'lin.ee' || host === 'line.me' || /\.line\.me$/i.test(host)) {
      return { dataLayerEvent: 'click_b2b_line', metaEvent: 'ClickB2BLine' };
    }
    if (host === 'tally.so' || /\.tally\.so$/i.test(host)) {
      return { dataLayerEvent: 'click_b2b_tally', metaEvent: 'ClickB2BTally' };
    }
    return null;
  }

  // rewrite matching store and partner links inside a dom subtree
  function rewriteAttributionLinks(container, attr) {
    if (!container || typeof container.querySelectorAll !== 'function') {
      return;
    }
    var anchors = container.querySelectorAll('a[href]');
    for (var i = 0; i < anchors.length; i += 1) {
      var anchor = anchors[i];
      var rawHref = anchor.getAttribute('href');
      if (!rawHref || rawHref.charAt(0) === '#' || rawHref.indexOf('mailto:') === 0) {
        continue;
      }
      var pt = anchor.getAttribute('data-apple-pt') || '';
      var updated = rawHref;
      if (rawHref.indexOf('play.google.com/store/apps/details') !== -1) {
        updated = buildGooglePlayUrl(rawHref, attr);
      } else if (
        (rawHref.indexOf('apps.apple.com') !== -1 || rawHref.indexOf('itunes.apple.com') !== -1) &&
        rawHref.indexOf(APPLE_APP_ID) !== -1
      ) {
        updated = buildAppleStoreUrl(rawHref, attr, pt);
      } else if (rawHref.indexOf('tally.so/') !== -1) {
        updated = buildTallyUrl(rawHref, attr);
      }
      if (updated && updated !== rawHref) {
        anchor.setAttribute('href', updated);
      }
    }
  }

  function initBrowserAttribution() {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return;
    }
    if (window.__rethaireAttributionInitialized) {
      return;
    }
    window.__rethaireAttributionInitialized = true;

    var localStore = null;
    var sessionStore = null;
    try {
      localStore = window.localStorage;
    } catch (_e) {}
    try {
      sessionStore = window.sessionStorage;
    } catch (_e) {}

    var activeAttr = resolveAndPersistAttribution({
      search: window.location ? window.location.search : '',
      referrer: document.referrer || '',
      hostname: window.location ? window.location.hostname : '',
      localStorage: localStore,
      sessionStorage: sessionStore,
    });

    function runRewrite() {
      rewriteAttributionLinks(document, activeAttr);
    }

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', runRewrite);
    } else {
      runRewrite();
    }

    // watch dynamically injected header and footer fragments
    if (typeof MutationObserver === 'function') {
      var attachObserver = function () {
        if (!document.body) {
          return;
        }
        var observer = new MutationObserver(function (mutations) {
          for (var i = 0; i < mutations.length; i += 1) {
            var added = mutations[i].addedNodes;
            for (var j = 0; j < added.length; j += 1) {
              var node = added[j];
              if (node && node.nodeType === 1) {
                if (node.tagName === 'A') {
                  rewriteAttributionLinks(node.parentElement || document, activeAttr);
                } else {
                  rewriteAttributionLinks(node, activeAttr);
                }
              }
            }
          }
        });
        observer.observe(document.body, { childList: true, subtree: true });
      };
      if (document.body) {
        attachObserver();
      } else {
        document.addEventListener('DOMContentLoaded', attachObserver);
      }
    }

    // push structured outbound conversion events to gtm datalayer and meta pixel
    document.addEventListener('click', function (event) {
      var target = event.target;
      if (!target || typeof target.closest !== 'function') {
        return;
      }
      var anchor = target.closest('a[href]');
      if (!anchor) {
        return;
      }
      var href = anchor.getAttribute('href') || anchor.href || '';
      var classified = classifyOutboundLink(href);
      if (!classified) {
        return;
      }

      var payload = {
        destination_url: anchor.href || href,
        page_path: window.location ? window.location.pathname : '',
        utm_source: activeAttr.utm_source || DEFAULT_WEB_SOURCE,
        utm_medium: activeAttr.utm_medium || DEFAULT_WEB_MEDIUM,
        utm_campaign: activeAttr.utm_campaign || '',
        utm_term: activeAttr.utm_term || '',
        gclid: activeAttr.gclid || '',
        fbclid: activeAttr.fbclid || '',
      };

      window.dataLayer = window.dataLayer || [];
      window.dataLayer.push(
        Object.assign({ event: classified.dataLayerEvent }, payload)
      );

      if (typeof window.fbq === 'function') {
        window.fbq('trackCustom', classified.metaEvent, payload);
      }
    });
  }

  var exported = {
    ATTR_KEYS: ATTR_KEYS,
    parseCampaignParams: parseCampaignParams,
    inferReferrerParams: inferReferrerParams,
    resolveAndPersistAttribution: resolveAndPersistAttribution,
    buildGooglePlayUrl: buildGooglePlayUrl,
    buildAppleStoreUrl: buildAppleStoreUrl,
    buildTallyUrl: buildTallyUrl,
    classifyOutboundLink: classifyOutboundLink,
    rewriteAttributionLinks: rewriteAttributionLinks,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  } else {
    root.ReThaiReAttribution = exported;
    initBrowserAttribution();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
