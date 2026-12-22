"use client";

import ReactMarkdown from "react-markdown";
import remarkBreaks from "remark-breaks";
import { mentionsToMarkdownLinks } from "@/lib/utils/mentions";

const POST_ALLOWED_ELEMENTS = [
  "p", "strong", "em", "del", "code", "pre", "a", "br",
  "ul", "ol", "li", "blockquote", "h1", "h2", "h3", "h4", "h5", "h6", "hr",
];

const COMMENT_ALLOWED_ELEMENTS = [
  "p", "strong", "em", "del", "code", "pre", "a", "br",
  "ul", "ol", "li", "blockquote",
];

export default function MarkdownRenderer({
  text,
  variant,
}: {
  text: string;
  variant: "post" | "comment";
}) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkBreaks]}
      allowedElements={
        variant === "post" ? POST_ALLOWED_ELEMENTS : COMMENT_ALLOWED_ELEMENTS
      }
      unwrapDisallowed
    >
      {mentionsToMarkdownLinks(text)}
    </ReactMarkdown>
  );
}
