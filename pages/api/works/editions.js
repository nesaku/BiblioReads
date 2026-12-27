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

const findWorkEditionsURL = (bookHTML, search) => {
  const match = bookHTML.match(
    /"editions":\{"__typename":"BooksConnection","webUrl":"([^"]+)"/,
  );

  if (!match) {
    throw new Error("Work editions URL was not found.");
  }

  const url = new URL(match[1], "https://www.goodreads.com");
  url.search = search;
  return url.toString();
};

const parseEditionPage = (htmlString, scrapeURL) => {
  const $ = cheerio.load(htmlString);
  const book = $("div.mainContentFloat > h1 > a").text();
  const bookURL = $("div.mainContentFloat > h1 > a").attr("href");
  const author = $("div.leftContainer.workEditions > h2 > a").text();
  const authorURL = $("div.leftContainer.workEditions > h2 > a").attr("href");
  const firstPublished = $(
    "div.leftContainer.workEditions > h2 > span.originalPubDate",
  ).text();
  const editions = $(
    "div.leftContainer.workEditions > div.elementList.clearFix",
  )
    .map((i, el) => {
      const $el = $(el);
      const cover = $el.find("div.leftAlignedImage > a > img").attr("src");
      const title = $el.find("div.editionData > div > a.bookTitle").text();
      const url = $el.find("div.editionData > div > a.bookTitle").attr("href");
      const publishDate = $el.find("div.editionData > div:nth-child(2)").text();
      const editionInfo = $el.find("div.editionData > div:nth-child(3)").text();
      const rating = $el
        .find(
          'div.editionData > div.moreDetails > div:contains("Average rating:") > div.dataValue',
        )
        .text();
      const ISBN = $el
        .find(
          'div.editionData > div.moreDetails > div:contains("ISBN:") > div.dataValue',
        )
        .text();
      const ASIN = $el
        .find(
          'div.editionData > div.moreDetails > div:contains("ASIN:") > div.dataValue',
        )
        .text();
      const editionLanguage = $el
        .find(
          'div.editionData > div.moreDetails > div:contains("Edition language:") > div.dataValue',
        )
        .text();

      return {
        id: i + 1,
        cover: cover,
        title: title,
        url: url,
        publishDate: publishDate,
        editionInfo: editionInfo,
        rating: rating,
        ISBN: ISBN,
        ASIN: ASIN,
        editionLanguage: editionLanguage,
      };
    })
    .toArray();

  return {
    status: "Received",
    version: version,
    source: "https://github.com/nesaku/biblioreads",
    scrapeURL: scrapeURL,
    book: book,
    bookURL: bookURL,
    author: author,
    authorURL: authorURL,
    firstPublished: firstPublished,
    editions: editions,
    lastScraped: new Date().toISOString(),
  };
};

const EditionScraper = async (req, res) => {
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
    /^\/work\/editions\/(\d+)\/?$/,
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
      resolvedURL = findWorkEditionsURL(bookHTML, scrapeURL.search);
      htmlString = await resolveHtml(resolvedURL);
    }

    const editionData = parseEditionPage(htmlString, resolvedURL);
    res.statusCode = 200;
    res.setHeader(
      "Cache-Control",
      "public, s-maxage=600, stale-while-revalidate=1800",
    );
    return res.json(editionData);
  } catch (error) {
    console.error("An error has occurred with the editions scraper.", error);
    res.statusCode = 502;
    return res.json({
      status: "Error - Resolver unavailable",
      version: version,
      scrapeURL: scrapeURL.toString(),
    });
  }
};

export default EditionScraper;
