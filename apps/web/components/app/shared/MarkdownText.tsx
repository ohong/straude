"use client";

import dynamic from "next/dynamic";

const MarkdownRenderer = dynamic(() => import("./MarkdownRenderer"), {
  loading: () => null,
});

// Matches markdown formatting characters, list prefixes, headings, blockquotes,
// links, code spans, or @mentions. Plain text without any of these renders
// synchronously without waiting for the async react-markdown + remark-breaks chunk.
const RICH_MARKDOWN_RE = /[*_~`#[\]>@]|(?:^|\n)\s*(?:[-+]|\d+\.)\s|https?:\/\//;

export function MarkdownText({
  text,
  variant,
}: {
  text: string;
  variant: "post" | "comment";
}) {
  if (!RICH_MARKDOWN_RE.test(text)) {
    return <p className="whitespace-pre-line">{text}</p>;
  }
  return <MarkdownRenderer text={text} variant={variant} />;
}
