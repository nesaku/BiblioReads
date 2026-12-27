import { getUserAgent } from "@/utils/userAgent";
import { apiVersion as version } from "@/utils/version";
import { resolveWafUrl } from "@/utils/wafResolver";
import { proxyWafResolverRequest } from "@/utils/wafResolverProxy";

const cheerio = require("cheerio");

const normalizeScrapeURL = (queryURL) => {
  const url = new URL(queryURL);

  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.hostname !== "www.goodreads.com" ||
    url.port ||
    url.username ||
    url.password ||
    url.hash
  ) {
    throw new Error("Invalid Goodreads URL.");
  }

  url.protocol = "https:";
  return url;
};

const resolveHtml = async (url) => {
  if (process.env.WAF_RESOLVER_URL) {
    const proxy = await proxyWafResolverRequest(url);

    if (
      !proxy.ok ||
      proxy.data?.status !== "Received" ||
      proxy.data?.scrapeURL !== url ||
      typeof proxy.data?.html !== "string"
    ) {
      throw new Error(
        `External WAF resolver failed with status ${proxy.status}.`,
      );
    }

    return proxy.data.html;
  }

  const resolved = await resolveWafUrl(url, getUserAgent());
  return resolved.html;
};

const findWorkID = (bookHTML) => {
  const match = bookHTML.match(
    /"editions":\{"__typename":"BooksConnection","webUrl":"https:\/\/www\.goodreads\.com\/work\/editions\/(\d+)"/,
  );

  if (!match) {
    throw new Error("Work ID was not found.");
  }

  return match[1];
};

const parseQuotesPage = (htmlString, scrapeURL) => {
  const $ = cheerio.load(htmlString);
  const bookURL = $("div.leftContainer > a.leftAlignedImage").attr("href");
  const image = $("div.leftContainer > a.leftAlignedImage > img").attr(
    "src",
  );
  const name = $("div.mainContentFloat > h1").text();
  const quotes = $(
    "div.mainContent > div.mainContentFloat > div.leftContainer > div.quotes > div.quote",
  )
    .map((i, el) => {
      const $el = $(el);
      const text = $el
        .find("div.quote > div.quoteDetails > div.quoteText")
        .text()
        .split(" ―")[0];
      const author = $el
        .find(
          "div.quote > div.quoteDetails > div.quoteText > span.authorOrTitle",
        )
        .text();
      const book = $el
        .find(
          "div.quote > div.quoteDetails > div.quoteText > span > a.authorOrTitle",
        )
        .text();
      const likes = $el
        .find(
          " div.quoteDetails > div.quoteFooter > div.right > a.smallText",
        )
        .text();

      return {
        id: i + 1,
        text,
        author,
        book,
        likes,
      };
    })
    .toArray();

  return {
    status: "Received",
    source: "https://github.com/nesaku/biblioreads",
    version: version,
    scrapeURL: scrapeURL,
    bookURL: bookURL,
    image: image,
    name: name,
    quotes: quotes,
    lastScraped: new Date().toISOString(),
  };
};

const QuotesScraper = async (req, res) => {
  if (req.method !== "POST") {
    res.statusCode = 405;
    return res.json({
      status: "Error 405 - Method Not Allowed",
      version,
    });
  }

  let scrapeURL;
  try {
    scrapeURL = normalizeScrapeURL(req.body?.queryURL);
  } catch {
    res.statusCode = 400;
    return res.json({
      status: "Error - Invalid Query",
      version,
    });
  }

  const legacyIdMatch = scrapeURL.pathname.match(
    /^\/work\/quotes\/(\d+)\/?$/,
  );
  if (!legacyIdMatch) {
    res.statusCode = 400;
    return res.json({
      status: "Error - Invalid Query",
      version,
      scrapeURL: scrapeURL.toString(),
    });
  }

  try {
    let htmlString;
    let resolvedURL = scrapeURL.toString();

    try {
      htmlString = await resolveHtml(resolvedURL);
    } catch {
      const bookURL = `https://www.goodreads.com/book/show/${legacyIdMatch[1]}`;
      const bookHTML = await resolveHtml(bookURL);
      const workID = findWorkID(bookHTML);
      resolvedURL = `https://www.goodreads.com/work/quotes/${workID}`;
      htmlString = await resolveHtml(resolvedURL);
    }

    const quotesData = parseQuotesPage(htmlString, resolvedURL);
    res.statusCode = 200;
    res.setHeader(
      "Cache-Control",
      "public, s-maxage=600, stale-while-revalidate=1800",
    );
    return res.json(quotesData);
  } catch (error) {
    console.error("An error has occurred with the quotes scraper.", error);
    res.statusCode = 502;
    return res.json({
      status: "Error - Resolver unavailable",
      version,
      scrapeURL: scrapeURL.toString(),
    });
  }
};

export default QuotesScraper;
