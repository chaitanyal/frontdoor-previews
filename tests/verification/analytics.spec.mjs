import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { test, expect } from '@playwright/test';
import {
  fixedTimestamp,
  installDeterministicBrowser,
  installMockNetwork,
} from './helpers/static-site.mjs';

const FIXED_SESSION_ID = 'verification-session-id';
const FIXED_VISITOR_ID = 'verification-visitor-id';
const UTM_CAMPAIGN = 'verification-contract-campaign';
const UTM_EXPIRY_MS = 60 * 24 * 60 * 60 * 1_000;
const SCOPE = process.env.FRONTDOOR_TEST_SCOPE;
const repoRoot = path.resolve(import.meta.dirname, '../..');
const northHillsTitle = JSON.parse(readFileSync(path.join(repoRoot, 'sites/northhillspsychiatry/practice.json'), 'utf8')).seo.title;

async function loadPreviewRequestFunction() {
  const source = readFileSync(
    path.join(repoRoot, 'functions', 'api', 'preview-request.js'),
    'utf8',
  );
  return import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
}

function skipUnless(...scopes) {
  test.skip(
    Boolean(SCOPE) && !scopes.includes(SCOPE),
    `Not part of the ${SCOPE} verification scope.`,
  );
}

async function installKnownStorage(page, { campaign = UTM_CAMPAIGN } = {}) {
  await page.addInitScript(({ sessionId, visitorId, utmCampaign, expiresAt }) => {
    if (!/^https?:$/.test(window.location.protocol)) return;
    sessionStorage.setItem('fdh_session_id', sessionId);
    localStorage.setItem('fdh_visitor_id', visitorId);
    if (utmCampaign) {
      localStorage.setItem('fdh_utm_campaign', utmCampaign);
      localStorage.setItem('fdh_utm_campaign_expires_at', String(expiresAt));
    }
  }, {
    sessionId: FIXED_SESSION_ID,
    visitorId: FIXED_VISITOR_ID,
    utmCampaign: campaign,
    expiresAt: new Date(fixedTimestamp()).getTime() + UTM_EXPIRY_MS,
  });
}

async function openMarketingForm(page, network, response) {
  network.setPreviewRequestResponse(response);
  await page.goto(`https://frontdoor.health/?utm_campaign=${UTM_CAMPAIGN}`);
  await page.evaluate(() => {
    const originalGtag = window.gtag;
    window.gtag = (...args) => {
      window.__googleConversionCalls.push(args);
      return originalGtag?.(...args);
    };
  });
}

async function fillMarketingForm(page, overrides = {}) {
  const values = {
    name: 'Verification Tester',
    practiceName: 'Contract Test Clinic',
    specialty: 'Psychiatry',
    email: 'verification@example.com',
    websiteUrl: 'contract-test.example',
    companyWebsite: '',
    ...overrides,
  };
  await page.locator('#name').fill(values.name);
  await page.locator('#practiceName').fill(values.practiceName);
  await page.locator('#specialty').selectOption(values.specialty);
  await page.locator('#email').fill(values.email);
  await page.locator('#website').fill(values.websiteUrl);
  if (values.companyWebsite) {
    await page.locator('#companyWebsite').evaluate((element, value) => {
      element.value = value;
    }, values.companyWebsite);
  }
  await page.locator('#preview-request-submit').click();
}

test.beforeEach(async ({ page }) => {
  await installDeterministicBrowser(page);
});

test('@analytics bounds preview-request bodies without Content-Length', async () => {
  skipUnless('marketing');
  const { onRequestPost } = await loadPreviewRequestFunction();
  const oversizedRequest = new Request('https://frontdoor.health/api/preview-request', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ padding: 'é'.repeat(9_000) }),
  });
  expect(oversizedRequest.headers.get('content-length')).toBeNull();

  const oversizedResponse = await onRequestPost({
    request: oversizedRequest,
    env: {},
  });
  expect(oversizedResponse.status).toBe(413);
  expect(await oversizedResponse.json()).toEqual({
    ok: false,
    error: 'Request too large.',
  });

  const smallRequest = new Request('https://frontdoor.health/api/preview-request', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ companyWebsite: 'bot.example' }),
  });
  const smallResponse = await onRequestPost({
    request: smallRequest,
    env: {
      RESEND_API_KEY: 'verification-test',
      TURNSTILE_SECRET_KEY: 'verification-test',
    },
  });
  expect(smallResponse.status).toBe(200);
  expect(await smallResponse.json()).toEqual({ ok: true, accepted: false });
});

test('@analytics rejects JSON values that are not form objects', async () => {
  skipUnless('marketing');
  const { onRequestPost } = await loadPreviewRequestFunction();
  for (const payload of [null, [], 'text', 0, false]) {
    const response = await onRequestPost({
      request: new Request('https://frontdoor.health/api/preview-request', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      }),
      env: {},
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ ok: false, error: 'Invalid request.' });
  }
});

test('@analytics sends the complete preview page-view payload', async ({ page }) => {
  skipUnless('preview');
  const network = await installMockNetwork(page);
  await installKnownStorage(page);

  await page.goto('https://frontdoor.health/previews/northhillspsychiatry/');
  await expect.poll(() => network.analyticsRequests.length).toBe(1);

  expect(network.analyticsRequests[0]).toEqual({
    url: 'https://analytics.frontdoor.health/event',
    method: 'POST',
    headers: expect.objectContaining({
      'content-type': 'application/json',
    }),
    payload: {
      event: 'page_view',
      path: '/previews/northhillspsychiatry/',
      practice_slug: 'northhillspsychiatry',
      referrer: null,
      title: northHillsTitle,
      session_id: FIXED_SESSION_ID,
      visitor_id: FIXED_VISITOR_ID,
      timestamp: fixedTimestamp(),
      utm_campaign: UTM_CAMPAIGN,
    },
  });
  expect(network.unexpectedRequests).toEqual([]);
});

test('@analytics preserves preview CTA events and destinations', async ({ page }) => {
  skipUnless('preview');
  const network = await installMockNetwork(page);
  await installKnownStorage(page);
  await page.goto('https://frontdoor.health/previews/northhillspsychiatry/');
  await expect.poll(() => network.analyticsRequests.length).toBe(1);

  const cases = [
    ['email', 'email_click'],
    ['phone', 'phone_click'],
    ['directions', 'directions_click'],
    ['resource', 'resource_download'],
  ];

  for (const [index, [ctaType, eventType]] of cases.entries()) {
    const cta = page.locator(`[data-frontdoor-cta="${ctaType}"]`).first();
    const destination = await cta.evaluate((element) => {
      if (element.dataset.frontdoorDestination) return element.dataset.frontdoorDestination;
      if (element.href) return element.href;
      if (element.dataset.copyEmail) return `mailto:${element.dataset.copyEmail}`;
      return '';
    });

    await cta.click();
    await expect.poll(() => network.analyticsRequests.length).toBe(index + 2);
    expect(network.analyticsRequests.at(-1).payload).toEqual({
      practice_slug: 'northhillspsychiatry',
      event_type: eventType,
      page_path: '/previews/northhillspsychiatry/',
      destination_url: destination,
      referrer: null,
      title: northHillsTitle,
      session_id: FIXED_SESSION_ID,
      visitor_id: FIXED_VISITOR_ID,
      timestamp: fixedTimestamp(),
      utm_campaign: UTM_CAMPAIGN,
    });
  }

  expect(network.unexpectedRequests).toEqual([]);
});

for (const [label, origin, prefix, slug] of [
  ['standalone', 'https://drdronavalli.com', '', 'drdronavalli'],
  ['preview', 'https://frontdoor.health', '/previews/northhillspsychiatry', 'northhillspsychiatry'],
]) {
  test(`@analytics ${label} page views and CTA clicks retain campaigns across navigation`, async ({ page }) => {
    skipUnless(label === 'standalone' ? 'practice' : 'preview');
    const network = await installMockNetwork(page);
    await page.goto(`${origin}${prefix}/?utm_campaign=test`);
    await expect.poll(() => network.analyticsRequests.length).toBe(1);

    const providerLink = page.locator('a.home-provider-card').first();
    const providerPath = new URL(await providerLink.getAttribute('href'), page.url()).pathname;
    await providerLink.click();
    await expect(page).toHaveURL(`${origin}${providerPath}`);
    await expect.poll(() => network.analyticsRequests.length).toBe(2);

    for (const [index, [ctaType, eventType]] of [
      ['phone', 'phone_click'],
      ['email', 'email_click'],
      ['newPatient', 'new_patient_click'],
      ['existingPatient', 'existing_patient_click'],
    ].entries()) {
      // Preview appointment actions are intentionally disabled.
      const cta = page.locator(`[data-frontdoor-cta="${ctaType}"]:visible`).first();
      if (label === 'preview' && await cta.count() === 0) continue;
      await cta.click();
      await expect.poll(() => network.analyticsRequests.filter(request => request.payload.event_type).length).toBe(index + 1);
      expect(network.analyticsRequests.at(-1).payload).toMatchObject({
        event_type: eventType,
        page_path: providerPath,
      });
    }

    for (const route of ['privacy', 'terms', 'accessibility']) {
      const count = network.analyticsRequests.length;
      await page.goto(`${origin}${prefix}/${route}/`);
      await expect.poll(() => network.analyticsRequests.length).toBe(count + 1);
    }

    expect(network.analyticsRequests.filter(request => request.payload.event === 'page_view').map(request => request.payload.path)).toEqual([
      `${prefix}/`, providerPath, `${prefix}/privacy/`, `${prefix}/terms/`, `${prefix}/accessibility/`,
    ]);
    for (const request of network.analyticsRequests) {
      expect(request.payload).toMatchObject({ practice_slug: slug, utm_campaign: 'test' });
    }
    expect(await page.evaluate(() => localStorage.getItem('fdh_utm_campaign_expires_at'))).toBe(
      String(new Date(fixedTimestamp()).getTime() + UTM_EXPIRY_MS),
    );
    expect(network.unexpectedRequests).toEqual([]);
  });
}

for (const origin of ['https://drdronavalli.com', 'https://www.drdronavalli.com', 'https://another-practice.example']) {
  test(`@analytics ${origin} skips unattributed production views but preserves clicks`, async ({ page }) => {
    skipUnless('practice');
    const network = await installMockNetwork(page);
    if (origin === 'https://another-practice.example') {
      // Exercise the shared runtime on a different practice without a new site build.
      await page.route(`${origin}/**`, route => route.fulfill({
        contentType: 'text/html',
        body: `<html><head><script>window.FRONTDOOR_PRACTICE_SLUG = 'another-practice';</script>
          <script>${readFileSync(path.join(repoRoot, 'shared/attribution.js'), 'utf8')}</script>
          <script>${readFileSync(path.join(repoRoot, 'shared/analytics.js'), 'utf8')}</script></head>
          <body><button data-frontdoor-cta="phone" data-frontdoor-destination="tel:+15125550100">Call</button></body></html>`,
      }));
    }
    for (const route of ['/', '/privacy/', '/?utm_campaign=', '/?utm_campaign=%20%20']) {
      await page.goto(`${origin}${route}`);
      expect(network.analyticsRequests).toEqual([]);
      expect(await page.evaluate(() => localStorage.getItem('fdh_visitor_id'))).toBeNull();
    }
    await page.locator('[data-frontdoor-cta="phone"]').first().click();
    await expect.poll(() => network.analyticsRequests.length).toBe(1);
    expect(network.analyticsRequests[0].payload.event_type).toBe('phone_click');
    expect(network.analyticsRequests[0].payload).not.toHaveProperty('utm_campaign');
    await page.goto(`${origin}/?utm_campaign=${UTM_CAMPAIGN}`);
    await expect.poll(() => network.analyticsRequests.length).toBe(2);
    expect(network.analyticsRequests[1].payload).toMatchObject({ event: 'page_view', utm_campaign: UTM_CAMPAIGN });
    expect(network.unexpectedRequests).toEqual([]);
  });
}

test('@analytics preview views still send without campaigns', async ({ page }) => {
  skipUnless('preview');
  const network = await installMockNetwork(page);
  for (const [index, slug] of ['northwestpsychiatry', 'centexmh'].entries()) {
    await page.goto(`https://frontdoor.health/previews/${slug}/`);
    await expect.poll(() => network.analyticsRequests.length).toBe(index + 1);
    expect(network.analyticsRequests[index].payload).toMatchObject({ event: 'page_view', practice_slug: slug });
    expect(network.analyticsRequests[index].payload).not.toHaveProperty('utm_campaign');
  }
  expect(network.unexpectedRequests).toEqual([]);
});

test('@analytics standalone page views reuse campaign replacement and expiration', async ({ page }) => {
  skipUnless('practice');
  const network = await installMockNetwork(page);
  await page.goto('https://drdronavalli.com/?utm_campaign=test');
  await expect.poll(() => network.analyticsRequests.length).toBe(1);
  await page.goto('https://drdronavalli.com/privacy/?utm_campaign=replacement');
  await expect.poll(() => network.analyticsRequests.length).toBe(2);
  await page.goto('https://drdronavalli.com/');
  await expect.poll(() => network.analyticsRequests.length).toBe(3);
  await page.locator('[data-frontdoor-cta="phone"]').first().click();
  await expect.poll(() => network.analyticsRequests.length).toBe(4);
  expect(network.analyticsRequests.slice(1).map(request => request.payload.utm_campaign)).toEqual([
    'replacement', 'replacement', 'replacement',
  ]);

  await page.evaluate(() => localStorage.setItem('fdh_utm_campaign_expires_at', String(Date.now() - 1)));
  await page.reload();
  expect(network.analyticsRequests.length).toBe(4);
  await page.locator('[data-frontdoor-cta="phone"]').first().click();
  await expect.poll(() => network.analyticsRequests.length).toBe(5);
  for (const request of network.analyticsRequests.slice(4)) {
    expect(request.payload).not.toHaveProperty('utm_campaign');
    expect(request.payload.practice_slug).toBe('drdronavalli');
  }
  expect(network.unexpectedRequests).toEqual([]);
});

test('@analytics preserves every CTA mapping, destination, context, and ID reuse', async ({ page }) => {
  skipUnless('practice');
  const network = await installMockNetwork(page);
  await installKnownStorage(page);
  await page.goto('https://drdronavalli.com/');
  await expect.poll(() => network.analyticsRequests.length).toBe(1);

  const cases = [
    ['email', 'email_click'],
    ['phone', 'phone_click'],
    ['newPatient', 'new_patient_click'],
    ['existingPatient', 'existing_patient_click'],
    ['directions', 'directions_click'],
    ['resource', 'resource_download'],
  ];

  for (const [index, [ctaType, eventType]] of cases.entries()) {
    const cta = page.locator(`[data-frontdoor-cta="${ctaType}"]`).first();
    const destination = await cta.evaluate((element) => {
      if (element.dataset.frontdoorDestination) return element.dataset.frontdoorDestination;
      if (element.href) return element.href;
      if (element.dataset.copyEmail) return `mailto:${element.dataset.copyEmail}`;
      return '';
    });

    await cta.click();
    await expect.poll(() => network.analyticsRequests.length).toBe(index + 2);

    expect(network.analyticsRequests.at(-1)).toEqual({
      url: 'https://analytics.frontdoor.health/event',
      method: 'POST',
      headers: expect.objectContaining({
        'content-type': 'application/json',
      }),
      payload: {
        practice_slug: 'drdronavalli',
        event_type: eventType,
        page_path: '/',
        destination_url: destination,
        referrer: null,
        title: 'Dr. Goutham Dronavalli, MD | Pulmonologist in Sugar Land, TX',
        session_id: FIXED_SESSION_ID,
        visitor_id: FIXED_VISITOR_ID,
        timestamp: fixedTimestamp(),
        utm_campaign: UTM_CAMPAIGN,
      },
    });
  }

  expect(network.analyticsRequests).toHaveLength(cases.length + 1);
  expect(network.unexpectedRequests).toEqual([]);
});

test('@analytics copy-email tracking does not break clipboard and toast behavior', async ({ page }) => {
  skipUnless('practice');
  const network = await installMockNetwork(page);
  await installKnownStorage(page);
  await page.goto('https://drdronavalli.com/');

  const emailButton = page.locator('[data-frontdoor-cta="email"]').first();
  const email = await emailButton.getAttribute('data-copy-email');
  await emailButton.click();

  await expect.poll(() => network.analyticsRequests.length).toBe(2);
  await expect.poll(() => page.evaluate(() => window.__clipboardWrites)).toEqual([email]);
  await expect(page.locator('[data-copy-toast]')).toBeVisible();
  expect(await page.evaluate(() => window.__promptCalls)).toEqual([]);
});

test('@analytics creates and reuses pseudonymous session and visitor IDs', async ({ page }) => {
  skipUnless('practice');
  const network = await installMockNetwork(page);
  await page.goto(`https://drdronavalli.com/?utm_campaign=${UTM_CAMPAIGN}`);

  await page.locator('[data-frontdoor-cta="phone"]').first().click();
  await page.locator('[data-frontdoor-cta="email"]').first().click();
  await expect.poll(() => network.analyticsRequests.length).toBe(3);

  const firstPayload = network.analyticsRequests[0].payload;
  const secondPayload = network.analyticsRequests[1].payload;
  const storedIds = await page.evaluate(() => ({
    sessionId: sessionStorage.getItem('fdh_session_id'),
    visitorId: localStorage.getItem('fdh_visitor_id'),
  }));

  expect(firstPayload.session_id).toMatch(/^(?:[0-9a-f-]{36}|id-[a-z0-9-]+)$/);
  expect(firstPayload.visitor_id).toMatch(/^(?:[0-9a-f-]{36}|id-[a-z0-9-]+)$/);
  expect(secondPayload.session_id).toBe(firstPayload.session_id);
  expect(secondPayload.visitor_id).toBe(firstPayload.visitor_id);
  expect(network.analyticsRequests[2].payload.session_id).toBe(firstPayload.session_id);
  expect(network.analyticsRequests[2].payload.visitor_id).toBe(firstPayload.visitor_id);
  expect(storedIds).toEqual({
    sessionId: firstPayload.session_id,
    visitorId: firstPayload.visitor_id,
  });
});

test('@analytics captures, persists, retrieves, and expires UTM attribution', async ({ page }) => {
  skipUnless('marketing');
  const network = await installMockNetwork(page);
  await page.goto(`https://frontdoor.health/?utm_campaign=${UTM_CAMPAIGN}`);

  const stored = await page.evaluate(() => ({
    campaign: localStorage.getItem('fdh_utm_campaign'),
    expiresAt: localStorage.getItem('fdh_utm_campaign_expires_at'),
    apiValue: window.FrontdoorAttribution.getUtmCampaign(),
  }));
  expect(stored).toEqual({
    campaign: UTM_CAMPAIGN,
    expiresAt: String(new Date(fixedTimestamp()).getTime() + UTM_EXPIRY_MS),
    apiValue: UTM_CAMPAIGN,
  });

  await page.goto('https://frontdoor.health/about/');
  expect(await page.evaluate(() => window.FrontdoorAttribution.getUtmCampaign())).toBe(UTM_CAMPAIGN);

  const expired = await page.evaluate(() => {
    localStorage.setItem('fdh_utm_campaign_expires_at', String(Date.now() - 1));
    return {
      value: window.FrontdoorAttribution.getUtmCampaign(),
      campaign: localStorage.getItem('fdh_utm_campaign'),
      expiresAt: localStorage.getItem('fdh_utm_campaign_expires_at'),
    };
  });
  expect(expired).toEqual({ value: null, campaign: null, expiresAt: null });
  expect(network.analyticsRequests).toEqual([]);
  expect(network.unexpectedRequests).toEqual([]);
});

for (const [label, url] of [
  [
    'file',
    pathToFileURL(
      path.join(repoRoot, 'tests', 'verification', 'fixtures', 'local-analytics.html'),
    ).href,
  ],
  ['localhost', 'http://localhost/local-analytics'],
  ['IPv4 loopback', 'http://127.0.0.1/local-analytics'],
  ['IPv6 loopback', 'http://[::1]/local-analytics'],
]) {
  test(`@analytics emits no events on ${label}`, async ({ page }) => {
    const network = await installMockNetwork(page);
    await page.goto(url);
    await page.locator('[data-frontdoor-cta="phone"]').click();
    await page.waitForTimeout(50);
    expect(network.analyticsRequests).toEqual([]);
    expect(network.unexpectedRequests).toEqual([]);
  });
}

test('@analytics provider cards support mouse and keyboard navigation', async ({ page }) => {
  skipUnless('practice', 'preview');
  const freshPage = await page.context().newPage();
  await installDeterministicBrowser(freshPage, { preventExternalNavigation: false });
  const network = await installMockNetwork(freshPage);

  const practiceUrl = SCOPE === 'practice'
    ? 'https://drdronavalli.com/'
    : 'https://frontdoor.health/previews/northhillspsychiatry/';
  await freshPage.goto(practiceUrl);
  const firstCard = freshPage.locator('a.home-provider-card').first();
  const providerPath = await firstCard.getAttribute('href');
  const providerUrl = new URL(providerPath, practiceUrl).href;
  await firstCard.click();
  await expect(freshPage).toHaveURL(providerUrl);

  await freshPage.goto(practiceUrl);
  await freshPage.locator('a.home-provider-card').first().focus();
  await freshPage.keyboard.press('Enter');
  await expect(freshPage).toHaveURL(providerUrl);
  expect(network.unexpectedRequests).toEqual([]);
  await freshPage.close();
});

test('@analytics accepted preview requests emit one non-PHI event and one conversion', async ({ page }) => {
  skipUnless('marketing');
  const network = await installMockNetwork(page);
  await openMarketingForm(page, network, { status: 200, json: { ok: true, accepted: true } });
  await fillMarketingForm(page);

  await expect(page.locator('#preview-request-status')).toHaveText(
    'Thanks. I will review your practice website and follow up.',
  );
  await expect.poll(() => network.analyticsRequests.length).toBe(1);

  expect(network.apiRequests).toHaveLength(1);
  expect(network.apiRequests[0].payload).toEqual({
    name: 'Verification Tester',
    practiceName: 'Contract Test Clinic',
    specialty: 'Psychiatry',
    email: 'verification@example.com',
    websiteUrl: 'https://contract-test.example/',
    companyWebsite: '',
    utm_campaign: UTM_CAMPAIGN,
    turnstileToken: 'verification-turnstile-token',
  });

  expect(network.analyticsRequests[0].payload).toEqual({
    event_type: 'preview_requested',
    utm_campaign: UTM_CAMPAIGN,
    page_path: '/',
    referrer: '',
    title: 'FrontDoor Health | Modern websites for independent healthcare practices',
    timestamp: fixedTimestamp(),
    practice_name: 'Contract Test Clinic',
    specialty: 'Psychiatry',
    has_website: true,
  });
  for (const forbidden of ['name', 'email', 'websiteUrl', 'turnstileToken', 'companyWebsite']) {
    expect(network.analyticsRequests[0].payload).not.toHaveProperty(forbidden);
  }

  expect(await page.evaluate(() => window.__googleConversionCalls)).toEqual([
    ['event', 'conversion', { send_to: 'AW-18297020270/AokmCOPin8ocEO6-2ZRE' }],
  ]);
  expect(network.unexpectedRequests).toEqual([]);
});

test('@analytics honeypot accepted-false responses emit no event or conversion', async ({ page }) => {
  skipUnless('marketing');
  const network = await installMockNetwork(page);
  await openMarketingForm(page, network, { status: 200, json: { ok: true, accepted: false } });
  await fillMarketingForm(page, { companyWebsite: 'bot.example' });

  await expect(page.locator('#preview-request-status')).toHaveText(
    'Thanks. I will review your practice website and follow up.',
  );
  expect(network.apiRequests).toHaveLength(1);
  expect(network.analyticsRequests).toEqual([]);
  expect(await page.evaluate(() => window.__googleConversionCalls)).toEqual([]);
});

test('@analytics client validation failures emit no API call, event, or conversion', async ({ page }) => {
  skipUnless('marketing');
  const network = await installMockNetwork(page);
  await openMarketingForm(page, network, { status: 200, json: { ok: true, accepted: true } });
  await fillMarketingForm(page, { websiteUrl: 'not a valid website' });

  await expect(page.locator('#preview-request-status')).toHaveText('Please enter a valid website URL.');
  await expect(page.locator('#website')).toBeFocused();
  await expect(page.locator('#website')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#website-error')).toHaveText('Please enter a valid website URL.');
  await page.locator('#website').fill('corrected.example');
  await expect(page.locator('#website-error')).toBeHidden();
  await expect(page.locator('#website')).not.toHaveAttribute('aria-invalid');
  expect(network.apiRequests).toEqual([]);
  expect(network.analyticsRequests).toEqual([]);
  expect(await page.evaluate(() => window.__googleConversionCalls)).toEqual([]);
});

test('@analytics required form errors focus the first field without submitting', async ({ page }) => {
  skipUnless('marketing');
  const network = await installMockNetwork(page);
  await openMarketingForm(page, network, { status: 200, json: { ok: true, accepted: true } });
  await page.locator('#preview-request-submit').click();
  await expect(page.locator('#name')).toBeFocused();
  await expect(page.locator('#name')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#name-error')).toBeVisible();
  expect(network.apiRequests).toEqual([]);
  expect(network.analyticsRequests).toEqual([]);
});

test('@analytics API failures emit no event or conversion and remain retryable', async ({ page }) => {
  skipUnless('marketing');
  const network = await installMockNetwork(page);
  await openMarketingForm(page, network, {
    status: 500,
    json: { ok: false, error: 'Verification test failure.' },
  });
  await fillMarketingForm(page);

  await expect(page.locator('#preview-request-status')).toHaveText('Verification test failure.');
  await expect(page.locator('#preview-request-submit')).toBeEnabled();
  await expect(page.locator('#preview-request-submit')).toHaveText('Request a Free Preview');
  expect(network.apiRequests).toHaveLength(1);
  expect(network.analyticsRequests).toEqual([]);
  expect(await page.evaluate(() => window.__googleConversionCalls)).toEqual([]);
});


test('@analytics mental health examples carry all landing UTMs and retain campaign attribution', async ({ context }) => {
  skipUnless('marketing');
  const page = await context.newPage();
  await installDeterministicBrowser(page, { preventExternalNavigation: false });
  const network = await installMockNetwork(page);
  const incoming = {
    utm_source: 'google', utm_medium: 'cpc', utm_campaign: UTM_CAMPAIGN,
    utm_content: 'therapy & counseling', utm_term: 'therapist website design', utm_custom: 'variant-a',
  };
  for (const tags of [{}, incoming]) {
    const params = new URLSearchParams({ utm_campaign: '', ...tags, unrelated: 'omit-me' });
    await page.goto(`https://frontdoor.health/mental-health-website-design/?${params}`);
    const expectedCampaign = tags.utm_campaign || 'mental-health-website-design';
    for (const [index, slug] of ['mayabennett', 'westlakepsychiatry'].entries()) {
      const url = new URL(await page.locator('#examples article > a').nth(index).getAttribute('href'), page.url());
      await expect(page.locator('#examples article > a').nth(index)).toHaveAccessibleName(`Explore the ${index === 0 ? "solo" : "group"} practice: ${index === 0 ? "Maya Bennett Psychology" : "Westlake Psychiatry & Therapy"}`);
      expect(url.pathname).toBe(`/previews/${slug}/`);
      expect(Object.fromEntries(url.searchParams)).toEqual({
        preview_source: 'mental-health-website-design',
        utm_source: 'frontdoor.health', utm_medium: 'referral',
        utm_campaign: expectedCampaign, utm_content: slug, ...tags,
      });
    }
    const before = network.analyticsRequests.length;
    await page.locator('#examples article > a').first().click();
    await expect(page).toHaveURL(/\/previews\/mayabennett\/\?/);
    await expect.poll(() => network.analyticsRequests.length).toBe(before + 1);
    expect(network.analyticsRequests.at(-1).payload).toMatchObject({
      event: 'page_view', practice_slug: 'mayabennett', utm_campaign: expectedCampaign,
    });
    await page.goto('https://frontdoor.health/mental-health-website-design/');
    const returningLink = new URL(await page.locator('#examples article > a').first().getAttribute('href'), page.url());
    expect(returningLink.searchParams.get('utm_campaign')).toBe(expectedCampaign);
  }
});


test('@analytics specialty landing pages retain their audience and preview return path', async ({ context }) => {
  skipUnless('marketing');
  const page = await context.newPage();
  await installDeterministicBrowser(page, { preventExternalNavigation: false });
  const network = await installMockNetwork(page);
  for (const [route, title, heading, slug, specialty] of [
    ['therapy-website-design', 'Therapy Website Design', 'Website design for therapists and psychologists', 'mayabennett', 'Mental Health'],
    ['psychiatry-website-design', 'Psychiatry Website Design', 'Website design for psychiatry practices', 'westlakepsychiatry', 'Psychiatry'],
  ]) {
    await page.goto(`https://frontdoor.health/${route}/?utm_source=google&utm_medium=cpc&utm_campaign=specialty-test`);
    await expect(page).toHaveTitle(`${title} | FrontDoor Health`);
    await expect(page.locator('h1')).toHaveText(heading);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `https://frontdoor.health/${route}/`);
    await expect(page.locator('#examples article')).toHaveCount(1);
    await expect(page.locator('#specialty')).toHaveValue(specialty);
    const example = page.locator('#examples article > a');
    const destination = new URL(await example.getAttribute('href'), page.url());
    expect(destination.pathname).toBe(`/previews/${slug}/`);
    expect(destination.searchParams.get('preview_source')).toBe(route);
    expect(destination.searchParams.get('utm_campaign')).toBe('specialty-test');
    await example.click();
    await expect(page.locator('.concept-notice a')).toHaveAttribute('href', `https://frontdoor.health/${route}/#contact`);
    await page.goto(`https://frontdoor.health/previews/${slug}/privacy/`);
    await page.locator('.concept-notice a').click();
    await expect(page).toHaveURL(`https://frontdoor.health/${route}/#contact`);
    await expect(page.locator('#preview-request-form')).toBeVisible();
    network.setPreviewRequestResponse({ status: 200, json: { ok: true, accepted: true } });
    await page.locator('#name').fill('Verification Tester');
    await page.locator('#practiceName').fill('Review Clinic');
    await page.locator('#email').fill('verification@example.com');
    await page.locator('#preview-request-submit').click();
    await expect(page.locator('#preview-request-status')).toHaveText('Thanks for requesting a preview. We’ll email you to confirm what you need before we build it.');
    expect(network.apiRequests.at(-1).payload).toMatchObject({ specialty, utm_campaign: 'specialty-test' });
  }
});


test('@analytics examples return landing-page visitors to its form across nested pages', async ({ context }) => {
  skipUnless('marketing');
  const page = await context.newPage();
  await installDeterministicBrowser(page, { preventExternalNavigation: false });
  await installMockNetwork(page);
  for (const slug of ['mayabennett', 'westlakepsychiatry']) {
    await page.goto(`https://frontdoor.health/previews/${slug}/`);
    await expect(page.locator('.concept-notice a')).toHaveAttribute('href', 'https://frontdoor.health/#contact');
    await page.goto('https://frontdoor.health/mental-health-website-design/?utm_campaign=return-flow');
    await page.locator(`#examples article > a[href*="/previews/${slug}/"]`).click();
    const destination = 'https://frontdoor.health/mental-health-website-design/#contact';
    await expect(page.locator('.concept-notice a')).toHaveAttribute('href', destination);
    await page.goto(`https://frontdoor.health/previews/${slug}/privacy/`);
    await expect(page.locator('.concept-notice a')).toHaveAttribute('href', destination);
    await page.reload();
    await expect(page.locator('.concept-notice a')).toHaveAttribute('href', destination);
    await page.locator('.concept-notice a').click();
    await expect(page).toHaveURL(destination);
    await expect(page.locator('#preview-request-form')).toBeVisible();
    await expect(page.locator('#specialty')).toHaveValue('Mental Health');
    expect(await page.evaluate(() => window.FrontdoorAttribution.getUtmCampaign())).toBe('return-flow');
  }
});

test('@analytics explicit preview source routes without session storage and ignores untrusted destinations', async ({ context }) => {
  skipUnless('marketing');
  const page = await context.newPage();
  await page.addInitScript(() => {
    Object.defineProperty(window, 'sessionStorage', { get() { throw new Error('Storage unavailable'); } });
  });
  await installDeterministicBrowser(page);
  await installMockNetwork(page);
  await page.goto('https://frontdoor.health/previews/mayabennett/?preview_source=mental-health-website-design');
  await expect(page.locator('.concept-notice a')).toHaveAttribute('href', 'https://frontdoor.health/mental-health-website-design/#contact');
  await page.goto('https://frontdoor.health/previews/mayabennett/?preview_source=https://untrusted.example/');
  await expect(page.locator('.concept-notice a')).toHaveAttribute('href', 'https://frontdoor.health/#contact');
});


test('@analytics marketing forms cannot expose contact details through native GET submission', async ({ browser }) => {
  skipUnless('marketing');
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    const network = await installMockNetwork(page);
    const navigations = [];
    page.on('request', request => {
      if (request.isNavigationRequest()) navigations.push(request);
    });
    for (const route of ['/', '/mental-health-website-design/']) {
      const url = `https://frontdoor.health${route}`;
      await page.goto(url);
      await expect(page.locator('#preview-request-form')).toHaveAttribute('method', 'post');
      await expect(page.locator('#preview-request-submit')).toBeDisabled();
      await expect(page.locator('noscript a[href="mailto:chaitanya@frontdoor.health"]')).toBeVisible();
      await page.locator('#name').fill('Verification Tester');
      await page.locator('#practiceName').fill('Review Clinic');
      if (route === '/') await page.locator('#specialty').selectOption('Psychiatry');
      await page.locator('#email').fill('verification@example.com');
      const before = navigations.length;
      await page.locator('#email').press('Enter');
      await page.waitForTimeout(100);
      expect(navigations).toHaveLength(before);
      await expect(page).toHaveURL(url);
    }
    expect(network.apiRequests).toEqual([]);
    expect(network.analyticsRequests).toEqual([]);
  } finally {
    await context.close();
  }
});

test('@analytics video failures are retryable and only playback counts toward the preview funnel', async ({page}) => {
  skipUnless('marketing');
  const network = await installMockNetwork(page);
  await installKnownStorage(page);
  network.setPreviewRequestResponse({status: 200, json: {ok: true, accepted: true}});
  // Drive browser media events deterministically without fetching the production MP4.
  await page.addInitScript(() => {
    Object.defineProperty(HTMLVideoElement.prototype, 'src', {set() {}});
    HTMLMediaElement.prototype.play = async () => {};
  });
  await page.goto('https://frontdoor.health/mental-health-website-design/?utm_campaign=video-test');
  const poster = page.locator('#practice-overview');
  await poster.press('Enter');
  await page.locator('video').dispatchEvent('error');
  await expect(page.locator('#video-retry')).toBeVisible();
  await poster.press('Enter');
  await page.locator('video').dispatchEvent('playing');
  await page.locator('video').dispatchEvent('playing');
  await page.locator('#name').fill('Verification Tester');
  await page.locator('#practiceName').fill('Contract Test Clinic');
  await page.locator('#email').fill('verification@example.com');
  await page.locator('#preview-request-submit').click();
  await expect.poll(() => network.analyticsRequests.map(r => r.payload.event_type))
    .toEqual(['page_view', 'video_start', 'preview_requested']);
  for (const {payload} of network.analyticsRequests) {
    expect(payload.session_id).toBe(FIXED_SESSION_ID);
    expect(payload.utm_campaign).toBe('video-test');
  }
});
