import { useEffect, useState } from "react";
import { useRouter } from "next/router";
import Header from "../../../components/global/Header";
import Footer from "../../../components/global/Footer";
import Loader from "../../../components/global/Loader";
import ErrorMessage from "../../../components/global/ErrorMessage";
import QuotesResultData from "../../../components/quotespage/QuotesResultData";

const Slug = () => {
  const router = useRouter();
  const [scrapedData, setScrapedData] = useState({});
  const [error, setError] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const slug =
    typeof router.query.id === "string"
      ? router.query.id
      : Array.isArray(router.query.slug)
        ? router.query.slug.join("/")
        : router.query.slug;

  useEffect(() => {
    const abortController = new AbortController();

    const fetchData = async () => {
      setIsLoading(true);
      setError(false);
      setScrapedData({});

      try {
        const res = await fetch(`/api/quotes/slug`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
          },
          body: JSON.stringify({
            queryURL: `https://www.goodreads.com/quotes/tag/${slug}`,
          }),
          signal: abortController.signal,
        });
        if (res.ok) {
          const data = await res.json();
          setScrapedData(data);
        } else {
          setError(true);
        }
      } catch (err) {
        if (err.name === "AbortError") {
          return;
        }
        setError(true);
      } finally {
        if (!abortController.signal.aborted) {
          setIsLoading(false);
        }
      }
    };

    if (!router.isReady) {
      return () => {
        abortController.abort();
      };
    }

    if (slug) {
      fetchData();
    } else {
      setIsLoading(false);
      setError(true);
    }

    return () => {
      abortController.abort();
    };
  }, [router.isReady, slug]);

  return (
    <>
      <div className="bg-gradient-to-tr from-rose-50 to-rose-200 dark:bg-gradientedge text-gray-900 dark:text-gray-100 min-h-screen">
        <Header />
        {/* Show loader or error based on the scraper data response */}
        {error ? (
          <ErrorMessage
            status="500"
            url={`https://www.goodreads.com/quotes/tag/${slug}`}
          />
        ) : isLoading ? (
          <Loader other={true} />
        ) : (
          <>
            {scrapedData.error ? (
              <ErrorMessage
                status="404"
                url={`https://www.goodreads.com/quotes/tag/${slug}`}
              />
            ) : scrapedData.quotes && scrapedData.quotes.length === 0 ? (
              <ErrorMessage
                status="ScraperError"
                url={`https://www.goodreads.com/quotes/tag/${slug}`}
              />
            ) : scrapedData.name !== undefined ? (
              <QuotesResultData scrapedData={scrapedData} />
            ) : null}
          </>
        )}
        <Footer />
      </div>
    </>
  );
};

export default Slug;
