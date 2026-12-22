import { createHash, timingSafeEqual } from "crypto";
import { apiVersion } from "@/utils/version";

const PROXY_TIMEOUT_MS = 25_000;

export const getWafResolverSecret = () => {
  const secret = process.env.WAF_RESOLVER_SECRET;
  if (typeof secret !== "string" || secret.length === 0) {
    throw new Error("WAF_RESOLVER_SECRET is not configured.");
  }
  return secret;
};

export const isWafResolverRequestAuthorized = (req, secret) => {
  const authorization = req.headers?.authorization;
  if (typeof authorization !== "string") return false;

  const prefix = "Bearer ";
  if (!authorization.startsWith(prefix)) return false;

  const suppliedHash = createHash("sha256")
    .update(authorization.slice(prefix.length))
    .digest();
  const expectedHash = createHash("sha256").update(secret).digest();

  return timingSafeEqual(suppliedHash, expectedHash);
};

export const validateWafResolverURL = (value) => {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error("A URL is required.");
  }

  const url = new URL(value);

  if (
    url.protocol !== "https:" ||
    url.hostname !== "www.goodreads.com" ||
    url.port ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error("Only HTTPS www.goodreads.com URLs are accepted.");
  }

  return url.toString();
};

const getExternalWafResolverURL = () => {
  const rawURL = process.env.WAF_RESOLVER_URL;
  if (!rawURL) return null;

  const url = new URL(rawURL);
  const isDevelopmentLocalhost =
    process.env.NODE_ENV !== "production" &&
    url.protocol === "http:" &&
    url.hostname === "localhost";

  if (
    (!isDevelopmentLocalhost && url.protocol !== "https:") ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/api/waf-resolver"
  ) {
    throw new Error(
      "WAF_RESOLVER_URL must be an HTTPS URL ending in /api/waf-resolver.",
    );
  }

  return url.toString();
};

export const proxyWafResolverRequest = async (queryURL) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PROXY_TIMEOUT_MS);

  try {
    const resolverURL = getExternalWafResolverURL();
    const secret = getWafResolverSecret();

    if (!resolverURL) {
      throw new Error("External WAF resolver URL is not configured.");
    }

    const response = await fetch(resolverURL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${secret}`,
        "User-Agent": apiVersion,
      },
      body: JSON.stringify({ queryURL }),
      redirect: "manual",
      signal: controller.signal,
    });

    if (
      response.type === "opaqueredirect" ||
      response.status === 0 ||
      response.headers.has("location")
    ) {
      throw new Error("External WAF resolver returned a redirect.");
    }

    const responseText = await response.text();
    let data;

    try {
      data = JSON.parse(responseText);
    } catch {
      throw new Error("External WAF resolver returned invalid JSON.");
    }

    return {
      status: response.status,
      ok: response.ok,
      data,
    };
  } finally {
    clearTimeout(timeout);
  }
};
