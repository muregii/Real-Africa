import React, { useEffect, useState } from "react";
import { useParams, Link, useLocation } from "react-router-dom";
import { interviews } from "../data/interviews";
import { articles as newArticles } from "../data/articles";
import { ARTICLE_VIEW_SLUGS, recordArticleRead } from "../lib/articleViews";
import ArticleReadCount from "../components/ArticleReadCount";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { articleBodyForDisplay } from "../lib/articleBody";
import { getPublishedArticle } from "../lib/publishedArticles";

class MarkdownErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error, info) {
    // eslint-disable-next-line no-console
    console.error("Markdown render error:", error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="interview-body" style={{ whiteSpace: "pre-line" }}>
          {typeof this.props.fallbackText === "string" ? this.props.fallbackText : ""}
        </div>
      );
    }

    return this.props.children;
  }
}

const InterviewSelect = () => {
  const { slug } = useParams();
  const location = useLocation();
  const staticArticle = [...interviews, ...newArticles].find((item) => item.slug === slug);
  const [publishedArticle, setPublishedArticle] = useState(null);
  const [articleLoading, setArticleLoading] = useState(!staticArticle);
  const [lookedUpSlug, setLookedUpSlug] = useState(null);
  const interview = staticArticle || (publishedArticle?.slug === slug ? publishedArticle : null);
  const [viewCount, setViewCount] = useState(null);

  useEffect(() => {
    if (staticArticle || !location.pathname.startsWith("/articles/")) return undefined;
    let active = true;
    setArticleLoading(true);
    setPublishedArticle(null);
    getPublishedArticle(slug)
      .then((article) => { if (active) setPublishedArticle(article); })
      .catch(() => { if (active) setPublishedArticle(null); })
      .finally(() => { if (active) { setLookedUpSlug(slug); setArticleLoading(false); } });
    return () => { active = false; };
  }, [slug, staticArticle, location.pathname]);

  const isPublishedArticle = publishedArticle?.slug === slug;
  const countsReads = location.pathname.startsWith("/articles/") && (ARTICLE_VIEW_SLUGS.includes(slug) || isPublishedArticle);

  useEffect(() => {
    let active = true;
    setViewCount(null);
    if (countsReads) {
      recordArticleRead(slug)
        .then((count) => { if (active) setViewCount(count); })
        .catch(() => {});
    }
    return () => { active = false; };
  }, [slug, countsReads]);

  if (!interview && (articleLoading || lookedUpSlug !== slug)) return <main className="interview-detail"><p role="status">Loading article…</p></main>;

  if (!interview) {
    return (
      <main
        style={{
          minHeight: "60vh",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          textAlign: "center",
          padding: "40px 20px",
        }}
      >
        <h1 style={{ fontSize: 28, fontWeight: 700, marginBottom: 12 }}>
          Interview not found
        </h1>
        <p style={{ fontSize: 16, color: "#6b7280", marginBottom: 24, maxWidth: 440 }}>
          The interview you're looking for doesn't exist or may have been moved.
        </p>
        <Link
          to="/interviews"
          style={{
            padding: "12px 28px",
            borderRadius: 10,
            background: "#111827",
            color: "#fff",
            textDecoration: "none",
            fontSize: 14,
            fontWeight: 600,
          }}
        >
          Browse all interviews
        </Link>
      </main>
    );
  }

  return (
    <main className="interview-detail">
      {/* Header */}
      <header className="interview-header">
        <div className="interview-header-grid">
          {/* Left: Author meta */}
          <div className="interview-meta">
            <span className="interview-author">{interview.author}</span>
            <span className="interview-date">Posted on {interview.date}</span>
            {countsReads && (
              <ArticleReadCount count={viewCount} />
            )}
          </div>

          {/* Center: Title */}
          <div className="interview-title-wrap">
            <h1 className="interview-title">{interview.title}</h1>
          </div>

          {/* Right: Summary */}
          <div className="interview-summary-wrap">
            <p className="interview-summary">{interview.summary}</p>
          </div>
        </div>
      </header>

      {/* Contained Hero Image */}
      {interview.heroImage && <div
        className={`interview-hero${
          interview.heroShape === "banner" ? " interview-hero--banner" : ""
        }`}
      >
        <img src={interview.heroImage} alt={interview.heroImageAlt || interview.title} />
      </div>}
      {interview.heroImageCredit && (
        <p
          style={{
            maxWidth: 920,
            margin: "-1.5rem auto 2.5rem",
            padding: "0 12px",
            textAlign: "right",
            fontSize: 12,
            color: "#6b7280",
          }}
        >
          Image: {interview.heroImageCreditUrl ? <a href={interview.heroImageCreditUrl} target="_blank" rel="noopener noreferrer">{interview.heroImageCredit}</a> : interview.heroImageCredit}
        </p>
      )}

      {/* Article Body */}
      <MarkdownErrorBoundary fallbackText={interview.body}>
        <article className="interview-body">
          <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            components={{
              h1: ({ children }) => <h1>{children}</h1>,
              h2: ({ children }) => <h2>{children}</h2>,
              h3: ({ children }) => <h3>{children}</h3>,
              p: ({ children }) => <p>{children}</p>,
              ul: ({ children }) => <ul>{children}</ul>,
              ol: ({ children }) => <ol>{children}</ol>,
              li: ({ children }) => <li>{children}</li>,
              a: ({ href, children }) => (
                <a href={href} target="_blank" rel="noopener noreferrer">
                  {children}
                </a>
              ),
              br: () => <br />,
            }}
          >
            {!staticArticle ? articleBodyForDisplay(interview.body) : typeof interview.body === "string" ? interview.body : ""}
          </ReactMarkdown>
        </article>
      </MarkdownErrorBoundary>
    </main>
  );
};

export default InterviewSelect;
