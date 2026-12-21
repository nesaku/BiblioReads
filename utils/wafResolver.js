import { createRequire } from "module";

const require = createRequire(__filename);
const cheerio = require("cheerio");

const WAF_TIMEOUT_MS = 15_000;
const WAF_COOKIE_CACHE_MS = 5 * 60 * 1_000;
const CHALLENGE_SCRIPT_CACHE_MS = 10 * 60 * 1_000;

let locationReloadPatched = false;
let challengeScriptCache = {
  url: null,
  body: null,
  expiresAt: 0,
};
let wafCookieCache = {
  cookie: null,
  expiresAt: 0,
};

const patchLocationReload = () => {
  if (locationReloadPatched) return;

  const {
    implementation: LocationImpl,
  } = require("jsdom/lib/jsdom/living/window/Location-impl.js");
  LocationImpl.prototype.reload = function () {};
  locationReloadPatched = true;
};

const fetchPage = async (scrapeURL, userAgent, cookie) => {
  const headers = {
    Accept:
      "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    "Sec-Fetch-Dest": "document",
    "Sec-Fetch-Mode": "navigate",
    "Sec-Fetch-Site": "none",
    "Upgrade-Insecure-Requests": "1",
    "User-Agent": userAgent,
  };

  if (cookie) headers.Cookie = cookie;

  const response = await fetch(scrapeURL, {
    method: "GET",
    headers,
    redirect: "follow",
  });

  if (response.status !== 200 && response.status !== 202) {
    throw new Error(`Goodreads returned status ${response.status}.`);
  }

  return response;
};

const isChallengeResponse = (response, html) =>
  response.status === 202 ||
  response.headers.get("x-amzn-waf-action") === "challenge" ||
  html.includes("AwsWafIntegration");

const getChallengeDetails = (challengeHTML, challengeURL) => {
  const $ = cheerio.load(challengeHTML);
  const scriptText = $("script:not([src])")
    .toArray()
    .map((element) => $(element).html() || "")
    .join("\n");
  const propsMatch = scriptText.match(
    /window\.gokuProps\s*=\s*(\{[\s\S]*?\});/,
  );
  const challengeScriptSource = $("script[src]")
    .toArray()
    .map((element) => $(element).attr("src"))
    .find((source) => source?.includes("challenge.js"));

  if (!propsMatch || !challengeScriptSource) {
    throw new Error("AWS WAF challenge details were not found.");
  }

  const challengeScriptURL = new URL(challengeScriptSource, challengeURL);
  if (
    challengeScriptURL.protocol !== "https:" ||
    !challengeScriptURL.hostname.endsWith(".token.awswaf.com")
  ) {
    throw new Error("AWS WAF challenge script URL is invalid.");
  }

  return {
    props: JSON.parse(propsMatch[1]),
    challengeScriptURL: challengeScriptURL.toString(),
  };
};

const fetchChallengeScript = async (challengeScriptURL, userAgent) => {
  const now = Date.now();

  if (
    challengeScriptCache.url === challengeScriptURL &&
    challengeScriptCache.expiresAt > now
  ) {
    return challengeScriptCache.body;
  }

  const response = await fetch(challengeScriptURL, {
    method: "GET",
    headers: {
      Accept: "*/*",
      "User-Agent": userAgent,
    },
  });

  if (!response.ok) {
    throw new Error(
      `AWS WAF challenge script returned status ${response.status}.`,
    );
  }

  const body = await response.text();
  challengeScriptCache = {
    url: challengeScriptURL,
    body,
    expiresAt: now + CHALLENGE_SCRIPT_CACHE_MS,
  };
  return body;
};

const createCanvasContext = () => {
  const gradient = {
    addColorStop() {},
  };

  return new Proxy(
    {},
    {
      get(_target, property) {
        if (
          property === "createLinearGradient" ||
          property === "createRadialGradient"
        ) {
          return () => gradient;
        }
        if (property === "getImageData") {
          return () => ({ data: new Uint8ClampedArray(4) });
        }
        if (property === "measureText") {
          return () => ({ width: 10 });
        }
        if (property === "getExtension") {
          return () => ({});
        }
        if (property === "getParameter") {
          return () => 0;
        }
        if (property === "getSupportedExtensions") {
          return () => [];
        }
        return () => {};
      },
      set() {
        return true;
      },
    },
  );
};

const runWithTimeout = async (operation) => {
  let timeout;
  try {
    return await Promise.race([
      operation(),
      new Promise((_resolve, reject) => {
        timeout = setTimeout(
          () => reject(new Error("AWS WAF challenge timed out.")),
          WAF_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
};

const waitForWafCookie = async (window, deadline) => {
  while (Date.now() < deadline) {
    const cookieMatch = window.document.cookie.match(
      /(?:^|;\s*)aws-waf-token=[^;]+/,
    );
    if (cookieMatch) {
      return cookieMatch[0].replace(/^;\s*/, "");
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  throw new Error("AWS WAF challenge did not produce a token.");
};

const acquireWafCookie = async (challengeHTML, challengeURL, userAgent) => {
  const { props, challengeScriptURL } = getChallengeDetails(
    challengeHTML,
    challengeURL,
  );
  const challengeScript = await fetchChallengeScript(
    challengeScriptURL,
    userAgent,
  );

  patchLocationReload();

  const { JSDOM } = await import("jsdom");
  const dom = new JSDOM(
    "<!doctype html><html><body><div id='challenge-container'></div></body></html>",
    {
      url: challengeURL,
      runScripts: "outside-only",
      pretendToBeVisual: true,
    },
  );
  const { window } = dom;

  try {
    Object.defineProperty(window.navigator, "userAgent", {
      configurable: true,
      value: userAgent,
    });

    window.gokuProps = props;
    window.awsWafCookieDomainList = [];
    window.fetch = globalThis.fetch;
    window.FormData = globalThis.FormData;
    window.Blob = globalThis.Blob;
    window.File = globalThis.File;
    window.Headers = globalThis.Headers;
    window.URL = globalThis.URL;
    window.URLSearchParams = globalThis.URLSearchParams;
    window.crypto = globalThis.crypto;

    window.HTMLCanvasElement.prototype.getContext = () => createCanvasContext();
    window.HTMLCanvasElement.prototype.toDataURL = () =>
      "data:image/png;base64,";

    window.eval(challengeScript);

    if (
      typeof window.AwsWafIntegration?.checkForceRefresh !== "function" ||
      typeof window.AwsWafIntegration?.getToken !== "function"
    ) {
      throw new Error("AWS WAF integration was not initialized.");
    }

    const forceRefresh = await runWithTimeout(() =>
      window.AwsWafIntegration.checkForceRefresh(),
    );
    const tokenOperation = forceRefresh
      ? window.AwsWafIntegration.forceRefreshToken
      : window.AwsWafIntegration.getToken;

    if (typeof tokenOperation !== "function") {
      throw new Error("AWS WAF token operation was not initialized.");
    }

    await runWithTimeout(() => tokenOperation.call(window.AwsWafIntegration));

    const cookie = await waitForWafCookie(window, Date.now() + WAF_TIMEOUT_MS);
    wafCookieCache = {
      cookie,
      expiresAt: Date.now() + WAF_COOKIE_CACHE_MS,
    };
    return cookie;
  } finally {
    window.close();
  }
};

const getCachedWafCookie = () =>
  wafCookieCache.expiresAt > Date.now() ? wafCookieCache.cookie : null;

export const resolveWafUrl = async (queryURL, userAgent) => {
  const scrapeURL = new URL(queryURL).toString();
  let response = await fetchPage(scrapeURL, userAgent);
  let html = await response.text();

  if (isChallengeResponse(response, html)) {
    let cookie = getCachedWafCookie();

    if (cookie) {
      response = await fetchPage(scrapeURL, userAgent, cookie);
      html = await response.text();
    }

    if (isChallengeResponse(response, html)) {
      cookie = await acquireWafCookie(html, scrapeURL, userAgent);
      response = await fetchPage(scrapeURL, userAgent, cookie);
      html = await response.text();
    }

    if (isChallengeResponse(response, html)) {
      throw new Error("AWS WAF challenge was not accepted.");
    }
  }

  return {
    scrapeURL,
    html,
  };
};
