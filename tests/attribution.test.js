const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  parseCampaignParams,
  inferReferrerParams,
  resolveAndPersistAttribution,
  buildGooglePlayUrl,
  buildAppleStoreUrl,
  buildTallyUrl,
  classifyOutboundLink,
} = require('../assets/js/attribution.js');

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
  };
}

test('parseCampaignParams extracts utm tags, gclid, and fbclid cleanly', () => {
  const parsed = parseCampaignParams(
    '?utm_source=google&utm_medium=cpc&utm_campaign=deal_search&utm_term=bangkok+spa&gclid=EAIaIQobChMI&ignored=1'
  );
  assert.deepEqual(parsed, {
    utm_source: 'google',
    utm_medium: 'cpc',
    utm_campaign: 'deal_search',
    utm_term: 'bangkok spa',
    gclid: 'EAIaIQobChMI',
  });
});

test('buildGooglePlayUrl encodes campaign referrer for Play Install Referrer', () => {
  const playUrl = buildGooglePlayUrl(
    'https://play.google.com/store/apps/details?id=info.retireabroad&pli=1',
    {
      utm_source: 'google',
      utm_medium: 'cpc',
      utm_campaign: 'deal_search',
      gclid: 'EAIaIQobChMI',
    }
  );
  const parsed = new URL(playUrl);
  assert.equal(parsed.searchParams.get('id'), 'info.retireabroad');
  assert.equal(
    parsed.searchParams.get('referrer'),
    'utm_source=google&utm_medium=cpc&utm_campaign=deal_search&gclid=EAIaIQobChMI'
  );
  assert.ok(playUrl.includes('referrer=utm_source%3Dgoogle%26utm_medium%3Dcpc%26utm_campaign%3Ddeal_search%26gclid%3DEAIaIQobChMI'));
});

test('buildGooglePlayUrl falls back to retireabroad.info/web on direct visits', () => {
  const playUrl = buildGooglePlayUrl(
    'https://play.google.com/store/apps/details?id=info.retireabroad&pli=1',
    {}
  );
  const parsed = new URL(playUrl);
  assert.equal(
    parsed.searchParams.get('referrer'),
    'utm_source=retireabroad.info&utm_medium=web'
  );
});

test('buildAppleStoreUrl appends ct and mt=8 only on ReThaiRe app store links', () => {
  const appleUrl = buildAppleStoreUrl(
    'https://apps.apple.com/us/app/rethaire-abroad/id6749559210',
    { utm_source: 'google', utm_campaign: 'fire_search_2026' },
    '127559560'
  );
  const parsed = new URL(appleUrl);
  assert.equal(parsed.searchParams.get('pt'), '127559560');
  assert.equal(parsed.searchParams.get('ct'), 'fire_search_2026');
  assert.equal(parsed.searchParams.get('mt'), '8');

  // leave testflight app link untouched
  const tfUrl = 'https://apps.apple.com/us/app/testflight/id899247664?mt=8';
  assert.equal(buildAppleStoreUrl(tfUrl, { utm_campaign: 'fire_search_2026' }), tfUrl);
});

test('buildTallyUrl forwards utm, gclid, and fbclid params without clobbering existing query', () => {
  const tallyUrl = buildTallyUrl('https://tally.so/r/A74EZe?lang=th', {
    utm_source: 'google',
    utm_medium: 'cpc',
    utm_campaign: 'b2b_bkk_spas',
    gclid: 'GCLID_999',
  });
  const parsed = new URL(tallyUrl);
  assert.equal(parsed.searchParams.get('lang'), 'th');
  assert.equal(parsed.searchParams.get('utm_source'), 'google');
  assert.equal(parsed.searchParams.get('utm_campaign'), 'b2b_bkk_spas');
  assert.equal(parsed.searchParams.get('gclid'), 'GCLID_999');
});

test('resolveAndPersistAttribution keeps params across multi-page navigation', () => {
  const localStorage = createMemoryStorage();
  const sessionStorage = createMemoryStorage();

  // landing page with paid search params
  const page1Attr = resolveAndPersistAttribution({
    search: '?utm_source=google&utm_medium=cpc&utm_campaign=deal_search&gclid=ABC123',
    referrer: 'https://www.google.com/',
    hostname: 'www.retireabroad.info',
    localStorage,
    sessionStorage,
  });
  assert.equal(page1Attr.gclid, 'ABC123');

  // second internal page with no query string retains stored campaign attribution
  const page2Attr = resolveAndPersistAttribution({
    search: '',
    referrer: 'https://www.retireabroad.info/',
    hostname: 'www.retireabroad.info',
    localStorage,
    sessionStorage,
  });
  assert.equal(page2Attr.utm_campaign, 'deal_search');
  assert.equal(page2Attr.gclid, 'ABC123');
});

test('inferReferrerParams detects external referrers and ignores internal navigation', () => {
  assert.deepEqual(
    inferReferrerParams('https://retireabroad.substack.com/p/post', 'www.retireabroad.info'),
    { utm_source: 'retireabroad.substack.com', utm_medium: 'referral' }
  );
  assert.deepEqual(
    inferReferrerParams('https://www.retireabroad.info/index.html', 'retireabroad.info'),
    {}
  );
});

test('classifyOutboundLink maps iOS, Android, LINE, and Tally CTAs accurately', () => {
  assert.deepEqual(
    classifyOutboundLink('https://apps.apple.com/us/app/rethaire-abroad/id6749559210'),
    { dataLayerEvent: 'click_download_ios', metaEvent: 'ClickDownloadIOS' }
  );
  assert.deepEqual(
    classifyOutboundLink('https://play.google.com/store/apps/details?id=info.retireabroad'),
    { dataLayerEvent: 'click_download_android', metaEvent: 'ClickDownloadAndroid' }
  );
  assert.deepEqual(
    classifyOutboundLink('https://line.me/R/ti/p/@514rhfyb'),
    { dataLayerEvent: 'click_b2b_line', metaEvent: 'ClickB2BLine' }
  );
  assert.deepEqual(
    classifyOutboundLink('https://tally.so/r/A74EZe'),
    { dataLayerEvent: 'click_b2b_tally', metaEvent: 'ClickB2BTally' }
  );
});

test('landing HTML files include attribution script and Meta Pixel parity', () => {
  const repoRoot = path.resolve(__dirname, '..');
  const htmlFiles = [
    'index.html',
    'deal-store.html',
    'th-deal-store.html',
    'about.html',
    'regions.html',
    'detail.html',
    'feedback.html',
    'thank_you.html',
    'ios_testflight.html',
  ];

  for (const rel of htmlFiles) {
    const content = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
    assert.ok(
      content.includes('assets/js/attribution.js'),
      `${rel} must load assets/js/attribution.js`
    );
  }

  for (const b2bPage of ['deal-store.html', 'th-deal-store.html']) {
    const content = fs.readFileSync(path.join(repoRoot, b2bPage), 'utf8');
    assert.ok(content.includes('GTM-P9H6Z7XR'), `${b2bPage} must include GTM`);
    assert.ok(content.includes("fbq('init', '25359736126997747')"), `${b2bPage} must include Meta Pixel`);
  }
});
