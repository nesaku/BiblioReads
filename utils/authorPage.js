const cheerio = require("cheerio");

export const normalizeAuthorURL = (value) => {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error("A Goodreads author URL is required.");
  }

  const url = new URL(value);

  if (
    url.protocol !== "https:" ||
    url.hostname !== "www.goodreads.com" ||
    url.port ||
    url.username ||
    url.password ||
    !/^\/author\/show\/\d+(?:\.[A-Za-z0-9_-]+)?$/.test(url.pathname)
  ) {
    throw new Error("Only HTTPS Goodreads author profile URLs are accepted.");
  }

  url.search = "";
  url.hash = "";
  return url.toString();
};

export const parseAuthorPage = (html, scrapeURL) => {
  const $ = cheerio.load(html);
  const image = $(
    "div[itemtype = 'http://schema.org/Person'] > div > a > img",
  ).attr("src");
  const name = $("h1.authorName > span").text().trim();
  const website = $("div.dataItem > a[itemprop = 'url']").text();
  const genre = $("div.dataItem > a[href*= '/genres/']")
    .map((_i, element) => $(element).text())
    .get();
  const influences = $("div.dataItem > span a[href*= '/author/']")
    .map((i, element) => {
      const $element = $(element);
      return {
        id: i + 1,
        author: $element.text(),
        url: $element.attr("href"),
      };
    })
    .toArray();
  const birthDate = $(
    "div.rightContainer > div[itemprop = 'birthDate']",
  ).text();
  const deathDate = $(
    "div.rightContainer > div[itemprop = 'deathDate']",
  ).text();
  const desc =
    $(
      ".aboutAuthorInfo > span[id^='freeText']:not([id^='freeTextContainer'])",
    ).html() || $(".aboutAuthorInfo > span").html();
  const books = $("table.stacked> tbody > tr")
    .map((i, element) => {
      const $element = $(element);
      return {
        id: i + 1,
        cover: $element.find("td > a > img").attr("src"),
        title: $element.find("td:nth-child(2) > a > span").text(),
        url: $element.find("td:nth-child(2) > a").attr("href"),
        rating: $element
          .find("td:nth-child(2) > div > span > span")
          .text()
          .replace("—", "From")
          .replace(",", ""),
        publishDate: $element.find("td:nth-child(2) > div > span").text(),
      };
    })
    .toArray();
  const series = $(
    ".bigBoxBody > div > div[itemtype = 'http://schema.org/BookSeries']",
  )
    .map((i, element) => {
      const $element = $(element);
      const authorURL = $element
        .find("div.seriesDesc > span[itemprop = 'author'] > div > a")
        .attr("href")
        ?.replaceAll("https://www.goodreads.com", "");

      return {
        id: i + 1,
        cover: $element.find("div.seriesCovers > a > img").attr("src"),
        title: $element
          .find("div.seriesDesc > span[itemprop = 'name'] > a")
          .text(),
        seriesURL: $element
          .find("div.seriesDesc > span[itemprop = 'name'] > a")
          .attr("href"),
        author: $element
          .find("div.seriesDesc > span[itemprop = 'author'] > div > a > span")
          .html(),
        authorURL,
        rating: $element
          .find("div.seriesDesc > span.greyText.smallText.uitext > span")
          .text(),
      };
    })
    .toArray();

  if (!name) {
    throw new Error("Author profile HTML did not contain an author name.");
  }

  return {
    scrapeURL,
    image,
    name,
    website,
    genre,
    influences,
    birthDate,
    deathDate,
    desc,
    books,
    series,
  };
};
