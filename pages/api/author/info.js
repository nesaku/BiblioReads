import { getUserAgent } from "@/utils/userAgent";
import { apiVersion as version } from "@/utils/version";
import {
  normalizeAuthorURL,
  parseAuthorPage,
} from "@/utils/authorPage";
import { resolveWafUrl } from "@/utils/wafResolver";
import { proxyWafResolverRequest } from "@/utils/wafResolverProxy";

const AuthorScraper = async (req, res) => {
  if (req.method !== "POST") {
    res.statusCode = 405;
    return res.json({
      status: "Error 405 - Method Not Allowed",
      version,
    });
  }

  let scrapeURL;
  try {
    scrapeURL = normalizeAuthorURL(req.body?.queryURL);
  } catch {
    res.statusCode = 400;
    return res.json({
      status: "Error - Invalid Query",
      version,
    });
  }

  if (process.env.WAF_RESOLVER_URL) {
    try {
      const proxy = await proxyWafResolverRequest(scrapeURL);

      if (proxy.status === 400) {
        res.statusCode = 400;
        return res.json({
          status: "Error - Invalid Query",
          version,
          scrapeURL,
        });
      }

      if (
        !proxy.ok ||
        proxy.data?.status !== "Received" ||
        proxy.data?.scrapeURL !== scrapeURL ||
        typeof proxy.data?.html !== "string"
      ) {
        throw new Error(
          `External WAF resolver failed with status ${proxy.status}.`,
        );
      }

      const authorData = parseAuthorPage(proxy.data.html, scrapeURL);

      res.statusCode = 200;
      res.setHeader(
        "Cache-Control",
        "public, s-maxage=600, stale-while-revalidate=1800",
      );
      return res.json({
        status: "Received",
        version,
        source: "https://github.com/nesaku/biblioreads",
        ...authorData,
        lastScraped: new Date().toISOString(),
      });
    } catch (error) {
      console.error("External WAF resolver proxy error:", error);
      res.statusCode = 502;
      return res.json({
        status: "Error - Resolver unavailable",
        version,
        scrapeURL,
      });
    }
  }

  try {
    const resolved = await resolveWafUrl(scrapeURL, getUserAgent());
    const authorData = parseAuthorPage(resolved.html, scrapeURL);

    res.statusCode = 200;
    res.setHeader(
      "Cache-Control",
      "public, s-maxage=600, stale-while-revalidate=1800",
    );
    return res.json({
      status: "Received",
      version,
      source: "https://github.com/nesaku/biblioreads",
      ...authorData,
      lastScraped: new Date().toISOString(),
    });
  } catch (error) {
    console.error("WAF resolver error:", error);
    res.statusCode = 502;
    return res.json({
      status: "Error - Resolver unavailable",
      version,
      scrapeURL,
    });
  }
};

export default AuthorScraper;
