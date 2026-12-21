import { apiVersion as version } from "@/utils/version";
import { getUserAgent } from "@/utils/userAgent";
import {
  getWafResolverSecret,
  isWafResolverRequestAuthorized,
  validateWafResolverURL,
} from "@/utils/wafResolverProxy";
import { resolveWafUrl } from "@/utils/wafResolver";

const WafResolver = async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");

  if (process.env.WAF_RESOLVER_ENABLED !== "true") {
    res.statusCode = 404;
    return res.json({ status: "Not Found" });
  }

  if (req.method !== "POST") {
    res.statusCode = 405;
    return res.json({
      status: "Error 405 - Method Not Allowed",
      version,
    });
  }

  let secret;
  try {
    secret = getWafResolverSecret();
  } catch (error) {
    console.error("WAF resolver configuration error:", error);
    res.statusCode = 503;
    return res.json({
      status: "Error - Resolver unavailable",
      version,
    });
  }

  if (!isWafResolverRequestAuthorized(req, secret)) {
    res.statusCode = 401;
    res.setHeader("WWW-Authenticate", "Bearer");
    return res.json({
      status: "Error - Unauthorized",
      version,
    });
  }

  let scrapeURL;
  try {
    scrapeURL = validateWafResolverURL(req.body?.queryURL);
  } catch {
    res.statusCode = 400;
    return res.json({
      status: "Error - Invalid Query",
      version,
    });
  }

  try {
    const resolved = await resolveWafUrl(scrapeURL, getUserAgent());

    res.statusCode = 200;
    return res.json({
      status: "Received",
      version,
      source: "https://github.com/nesaku/biblioreads",
      scrapeURL: resolved.scrapeURL,
      html: resolved.html,
      lastScraped: new Date().toISOString(),
    });
  } catch (error) {
    console.error("Internal WAF resolver error:", error);
    res.statusCode = 502;
    return res.json({
      status: "Error - Resolver unavailable",
      version,
      scrapeURL,
    });
  }
};

export default WafResolver;
