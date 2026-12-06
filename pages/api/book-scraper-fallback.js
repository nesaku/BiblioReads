// Modified from https://github.com/nesaku/BiblioReads/blob/c929bf1e23b89de804b947ffea211328e224dce2/pages/api/deprecated/book-scraper-v1.js
import { getUserAgent } from "@/utils/userAgent";
import { apiVersion as version } from "@/utils/version";

const cheerio = require("cheerio");
const getCount = (value) => value.match(/[\d,]+/)?.[0] ?? "0";
const getStructuredBookData = ($) => {
  const structuredData = $("script[type='application/ld+json']")
    .map((_, el) => {
      try {
        return JSON.parse($(el).text());
      } catch (error) {
        console.warn("Unable to parse Goodreads structured book data:", error);
        return null;
      }
    })
    .get()
    .filter((data) => data && typeof data === "object")
    .flatMap((data) =>
      Array.isArray(data)
        ? data
        : Array.isArray(data["@graph"])
          ? data["@graph"]
          : [data],
    );

  return (
    structuredData.find(
      (data) =>
        data &&
        typeof data === "object" &&
        (
          Array.isArray(data["@type"]) ? data["@type"] : [data["@type"]]
        ).includes("Book"),
    ) ?? {}
  );
};
const getEmbeddedBookDetails = (html) => {
  const marker = '"details":{"__typename":"BookDetails"';
  const markerIndex = html.indexOf(marker);
  if (markerIndex === -1) return {};

  const objectStart = html.indexOf("{", markerIndex + '"details":'.length);
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = objectStart; i < html.length; i++) {
    const character = html[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (character === "\\") {
        escaped = true;
      } else if (character === '"') {
        inString = false;
      }
    } else if (character === '"') {
      inString = true;
    } else if (character === "{") {
      depth++;
    } else if (character === "}" && --depth === 0) {
      try {
        return JSON.parse(html.slice(objectStart, i + 1));
      } catch (error) {
        console.warn("Unable to parse Goodreads book details:", error);
        return {};
      }
    }
  }

  return {};
};

const BookScraper = async (req, res) => {
  if (req.method !== "POST") {
    res.statusCode = 405;
    return res.json({
      status: "Error 405 - Method Not Allowed",
      version,
      type: "html",
    });
  }

  const scrapeURL = req.body?.queryURL?.split("?")[0];
  if (!scrapeURL) {
    res.statusCode = 400;
    return res.json({
      status: "Error - Invalid Query",
      version,
      type: "html",
    });
  }

  try {
    const response = await fetch(`${scrapeURL}`, {
      method: "GET",
      headers: new Headers({ "User-Agent": getUserAgent() }),
    });
    if (!response.ok) {
      throw new Error(`HTML request failed with status ${response.status}`);
    }

    const htmlString = await response.text();
    const $ = cheerio.load(htmlString);
    const structuredBookData = getStructuredBookData($);
    const embeddedBookDetails = getEmbeddedBookDetails(htmlString);
    const cover =
      $(".ResponsiveImage").attr("src") ??
      (typeof structuredBookData.image === "string"
        ? structuredBookData.image
        : structuredBookData.image?.url) ??
      null;
    const seriesHeading = $("h3.Text__italic > a").first().text().trim();
    const seriesPositionMatch = seriesHeading.match(/\s+#([\d.]+)\s*$/);
    const series = seriesPositionMatch
      ? seriesHeading.slice(0, seriesPositionMatch.index).trim()
      : $("h3.Text__italic").text().trim();
    const seriesPosition = seriesPositionMatch?.[1] ?? null;
    const seriesURL = $("h3.Text__italic > a").attr("href") ?? null;
    const workURL = $('meta[property="og:url"]').attr("content") ?? null;
    const title =
      $('h1[data-testid="bookTitle"]').text() || structuredBookData.name || "";
    const bookID =
      htmlString.match(/"id":"(kca:\/\/book\/[^"]+)"/)?.[1] ?? null;
    const resourceID =
      htmlString.match(/"work":\{"__ref":"Work:([^"]+)"\}/)?.[1] ?? null;
    const structuredISBN = structuredBookData.isbn?.toString() ?? null;
    const legacyBookID = scrapeURL.match(/\/book\/show\/(\d+)/)?.[1] ?? null;
    const author = $(".ContributorLinksList > span > a")
      .map((i, el) => {
        const $el = $(el);
        const name = $el.find("span").text();
        const href = $el.attr("href");
        const url = href
          ? href.replace("https://www.goodreads.com", "")
          : null;
        const id = i + 1;
        return {
          id: id,
          name: name,
          role: null,
          url: url,
        };
      })
      .toArray();
    const rating =
      $("div.RatingStatistics__rating").text().match(/\d+(?:\.\d+)?/)?.[0] ??
      null;
    const ratingCount = getCount(
      $('[data-testid="ratingsCount"]').first().text(),
    );

    const reviewsCount = getCount(
      $('[data-testid="reviewsCount"]').first().text(),
    );

    const description = $('[data-testid="description"]');
    const desc = description.html() ?? "";
    const descText = description.text();
    const genres = $('[data-testid="genresList"] > ul > span > span')
      .map((i, el) => $(el).find("span").text().replace("Genres", ""))
      .get();
    const pagesFormat = $('[data-testid="pagesFormat"]').text();
    const pagesMatch = pagesFormat.match(/([\d,]+)\s+pages?/i);
    const numPages =
      pagesMatch?.[1]?.replace(/,/g, "") ??
      embeddedBookDetails.numPages?.toString() ??
      structuredBookData.numberOfPages?.toString() ??
      "?";
    const format = pagesMatch?.[0]
      ? pagesFormat
          .replace(pagesMatch[0], "")
          .replace(/^[,\s]+|[,\s]+$/g, "") || "Unknown"
      : embeddedBookDetails.format ??
        structuredBookData.bookFormat ??
        "Unknown";
    const bookEdition = `${numPages} pages, ${format}`;
    const publicationInfo = $('[data-testid="publicationInfo"]').text();
    const publicationDate =
      embeddedBookDetails.publicationTime ??
      publicationInfo.match(/[A-Z][a-z]+ \d{1,2}, \d{4}/)?.[0] ??
      (publicationInfo || structuredBookData.datePublished || null);
    const parsedPublicationDate = publicationDate
      ? new Date(publicationDate)
      : null;
    const publishDate =
      parsedPublicationDate && !Number.isNaN(parsedPublicationDate.valueOf())
        ? parsedPublicationDate.toDateString()
        : null;
    const rating5 = getCount(
      $(
        ".ReviewsSectionStatistics__histogram > div > div:nth-child(1) > div:nth-child(3)",
      ).text(),
    );
    const rating4 = getCount(
      $(
        ".ReviewsSectionStatistics__histogram > div > div:nth-child(2) > div:nth-child(3)",
      ).text(),
    );
    const rating3 = getCount(
      $(
        ".ReviewsSectionStatistics__histogram > div > div:nth-child(3) > div:nth-child(3)",
      ).text(),
    );

    const rating2 = getCount(
      $(
        ".ReviewsSectionStatistics__histogram > div > div:nth-child(4) > div:nth-child(3)",
      ).text(),
    );

    const rating1 = getCount(
      $(
        ".ReviewsSectionStatistics__histogram > div > div:nth-child(5) > div:nth-child(3)",
      ).text(),
    );

    const reviewBreakdown = {
      rating1,
      rating2,
      rating3,
      rating4,
      rating5,
    };

    const quotesText = $(
      "div.BookDiscussions > div.BookDiscussions__list > a.DiscussionCard:nth-child(1) > div.DiscussionCard__middle > div.DiscussionCard__stats",
    ).text();
    const quotes = getCount(quotesText);
    const quotesURL =
      $(
        "div.BookDiscussions > div.BookDiscussions__list > a.DiscussionCard:nth-child(1)",
      ).attr("href") ?? null;

    const questionsText = $(
      "div.BookDiscussions > div.BookDiscussions__list > a.DiscussionCard:nth-child(3) > div.DiscussionCard__middle > div.DiscussionCard__stats",
    ).text();
    const questions = getCount(questionsText);
    const questionsURL =
      $(
        "div.BookDiscussions > div.BookDiscussions__list > a.DiscussionCard:nth-child(3)",
      ).attr("href") ?? null;
    const lastScraped = new Date().toISOString();
    res.statusCode = title === "" ? 504 : 200;

    return res.json({
      status: "Received",
      statusCode: res.statusCode,
      version,
      type: "html",
      source: "https://github.com/nesaku/biblioreads",
      scrapeURL,
      legacyBookID: legacyBookID ? Number(legacyBookID) : null,
      bookID,
      resourceID,
      cover,
      series: series || null,
      seriesURL,
      seriesPosition,
      workURL,
      title,
      author,
      rating,
      ratingCount,
      reviewsCount,
      desc,
      descText,
      genres,
      bookEdition,
      publishDate,
      publisher:
        embeddedBookDetails.publisher ??
        (typeof structuredBookData.publisher === "string"
          ? structuredBookData.publisher
          : structuredBookData.publisher?.name ?? null),
      language:
        embeddedBookDetails.language?.name ??
        (typeof structuredBookData.inLanguage === "string"
          ? structuredBookData.inLanguage
          : structuredBookData.inLanguage?.name ?? null),
      asin: embeddedBookDetails.asin ?? null,
      isbn: embeddedBookDetails.isbn ?? structuredISBN,
      isbn13:
        embeddedBookDetails.isbn13 ??
        (/^\d{13}$/.test(structuredISBN?.replace(/[-\s]/g, "") ?? "")
          ? structuredISBN.replace(/[-\s]/g, "")
          : null),
      related: [],
      reviewBreakdown,
      reviews: [],
      quotes,
      quotesURL,
      questions,
      questionsURL,
      lastScraped,
    });
  } catch (error) {
    res.statusCode = 404;
    console.error("HTML scraper error:", error);
    return res.json({
      status: "Error - Invalid Query",
      statusCode: res.statusCode,
      scrapeURL,
      version,
      type: "html",
    });
  }
};

export default BookScraper;
