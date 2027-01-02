"use client";

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ProfileLink } from "@/components/app/shared/ProfileLink";
import dynamic from "next/dynamic";
import { AlertDialog } from "@base-ui-components/react/alert-dialog";
import { ChevronDown, ChevronRight, Heart, Reply } from "lucide-react";
import remarkBreaks from "remark-breaks";
import { Avatar } from "@/components/ui/Avatar";
import { MentionInput } from "@/components/app/shared/MentionInput";
import { usePostHog } from "posthog-js/react";
import { buildCommentTree } from "@/lib/comments";
import { cn } from "@/lib/utils/cn";
import { mentionsToMarkdownLinks } from "@/lib/utils/mentions";
import type { Comment } from "@/types";

const ReactMarkdown = dynamic(() => import("react-markdown"), {
  loading: () => null,
});

function timeAgo(dateStr: string) {
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

async function readErrorMessage(response: Response, fallback: string) {
  try {
    const data = await response.json();
    return typeof data?.error === "string" ? data.error : fallback;
  } catch {
    return fallback;
  }
}

function getThreadParentId(comment: Comment) {
  return comment.parent_comment_id ?? comment.id;
}

/** Render comment text as markdown with @mention support. */
function CommentBody({ text }: { text: string }) {
  return (
    <div className="mt-0.5 text-pretty text-sm [&_p+p]:mt-2 [&_a]:text-accent [&_a]:underline [&_code]:bg-subtle [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-[family-name:var(--font-mono)] [&_code]:text-xs [&_pre]:mt-2 [&_pre]:overflow-x-auto [&_pre]:border-l-2 [&_pre]:border-l-accent [&_pre]:bg-subtle [&_pre]:p-3 [&_pre]:font-[family-name:var(--font-mono)] [&_pre]:text-xs [&_ul]:mt-1.5 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:mt-1.5 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:mt-0.5 [&_blockquote]:mt-2 [&_blockquote]:border-l-2 [&_blockquote]:border-l-muted [&_blockquote]:pl-3 [&_blockquote]:text-muted [&_strong]:font-semibold [&_em]:italic [&_del]:text-muted [&_del]:line-through">
      <ReactMarkdown
        remarkPlugins={[remarkBreaks]}
        allowedElements={[
          "p",
          "strong",
          "em",
          "del",
          "code",
          "pre",
          "a",
          "br",
          "ul",
          "ol",
          "li",
          "blockquote",
        ]}
        unwrapDisallowed
      >
        {mentionsToMarkdownLinks(text)}
      </ReactMarkdown>
    </div>
  );
}

/** A composer's text, whether it is being sent, and why the last try failed. */
interface ComposerState {
  draft: string;
  pending: boolean;
  error: string | null;
}

const EMPTY_COMPOSER: ComposerState = { draft: "", pending: false, error: null };

/** Only one comment can have an open reply or edit box. */
type Panel = ComposerState & { commentId: string; parentId: string } & (
  | { kind: "reply"; username: string | null }
  | { kind: "edit" }
);

export function CommentThread({
  postId,
  initialComments,
  initialCursor,
  userId,
  currentUser,
}: {
  postId: string;
  initialComments: Comment[];
  initialCursor?: string;
  userId: string | null;
  currentUser?: { username: string; avatar_url: string | null };
}) {
  const router = useRouter();
  const posthog = usePostHog();
  const [comments, setComments] = useState<Comment[]>(initialComments);
  const [composer, setComposer] = useState(EMPTY_COMPOSER);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [deletion, setDeletion] = useState<{
    commentId: string;
    pending: boolean;
    error: string | null;
  } | null>(null);
  const [pendingReactionIds, setPendingReactionIds] = useState<string[]>([]);
  const [actionErrors, setActionErrors] = useState<Record<string, string>>({});
  const [collapsedThreads, setCollapsedThreads] = useState<Set<string>>(new Set());
  const [visibleRootCount, setVisibleRootCount] = useState(20);

  const [cursor, setCursor] = useState(initialCursor);
  const [pageLoad, setPageLoad] = useState<"idle" | "loading" | "failed">("idle");
  const threadedComments = buildCommentTree(comments);

  async function loadMore() {
    if (visibleRootCount < threadedComments.length) {
      setVisibleRootCount((count) => count + 20);
      return;
    }
    if (!cursor || pageLoad === "loading") return;
    setPageLoad("loading");
    try {
      const response = await fetch(`/api/posts/${postId}/comments?cursor=${encodeURIComponent(cursor)}`);
      if (!response.ok) throw new Error();
      const page: { comments: Comment[]; next_cursor?: string } = await response.json();
      setComments((current) => {
        const byId = new Map(current.map((comment) => [comment.id, comment]));
        for (const comment of page.comments) {
          if (!byId.has(comment.id)) byId.set(comment.id, comment);
        }
        return [...byId.values()].sort((a, b) =>
          a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)
        );
      });
      setCursor(page.next_cursor);
      setVisibleRootCount((count) => count + 20);
      setPageLoad("idle");
    } catch {
      setPageLoad("failed");
    }
  }

  function setReactionPending(commentId: string, pending: boolean) {
    setPendingReactionIds((prev) => {
      if (pending) {
        return prev.includes(commentId) ? prev : [...prev, commentId];
      }
      return prev.filter((id) => id !== commentId);
    });
  }

  /** Posts a comment optimistically. Resolves to an error message, or null once saved. */
  async function submitComment(content: string, parentCommentId: string | null): Promise<string | null> {
    if (!userId) return null;

    const tempId = `temp-${globalThis.crypto?.randomUUID?.() ?? new Date().getTime()}`;
    const optimisticComment: Comment = {
      id: tempId,
      post_id: postId,
      user_id: userId,
      parent_comment_id: parentCommentId,
      content,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      reaction_count: 0,
      has_reacted: false,
      reply_count: 0,
      user: currentUser
        ? ({
            username: currentUser.username,
            avatar_url: currentUser.avatar_url,
          } as Comment["user"])
        : undefined,
    };

    setComments((prev) => [...prev, optimisticComment]);

    let error = "Could not post comment. Try again.";
    try {
      const res = await fetch(`/api/posts/${postId}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content, parent_comment_id: parentCommentId }),
      });

      if (res.ok) {
        const comment = await res.json();
        setComments((prev) => prev.some((current) => current.id === comment.id)
          ? prev.filter((current) => current.id !== tempId)
          : prev.map((current) => current.id === tempId ? comment : current)
        );
        posthog.capture("comment_posted", {
          post_id: postId,
          is_reply: Boolean(parentCommentId),
        });
        router.refresh();
        return null;
      }
      error = await readErrorMessage(res, error);
    } catch {
      // Keep the default message.
    }
    setComments((prev) => prev.filter((comment) => comment.id !== tempId));
    return error;
  }

  async function handleRootSubmit() {
    const content = composer.draft.trim();
    if (composer.pending || !content) return;
    setComposer({ draft: "", pending: true, error: null });
    const error = await submitComment(content, null);
    setComposer(({ draft }) => ({
      // Put the unsent comment back in front of anything typed since.
      draft: error ? [content, draft].filter(Boolean).join(" ") : draft,
      pending: false,
      error,
    }));
  }

  /** Closes the panel once its request succeeds, or shows why it failed. */
  function settlePanel(submitted: Panel, error: string | null) {
    setPanel((current) => {
      if (current?.kind !== submitted.kind || current.commentId !== submitted.commentId) return current;
      return error ? { ...current, pending: false, error } : null;
    });
  }

  async function handlePanelSubmit() {
    if (!panel || panel.pending) return;
    const content = panel.draft.trim();
    if (!content) return;
    setPanel({ ...panel, pending: true, error: null });
    settlePanel(panel, panel.kind === "reply"
      ? await submitComment(content, panel.parentId)
      : await saveEdit(panel.commentId, content));
  }

  function togglePanel(comment: Comment, kind: Panel["kind"]) {
    if (!userId || panel?.pending) return;
    if (panel?.kind === kind && panel.commentId === comment.id) {
      setPanel(null);
      return;
    }

    const target = { commentId: comment.id, parentId: getThreadParentId(comment), pending: false, error: null };
    if (kind === "edit") {
      setPanel({ ...target, kind, draft: comment.content });
      return;
    }
    const username = comment.user?.username ?? null;
    setPanel({
      ...target,
      kind,
      username,
      draft: username && comment.user_id !== userId ? `@${username} ` : "",
    });
  }

  async function saveEdit(commentId: string, content: string): Promise<string | null> {
    try {
      const res = await fetch(`/api/comments/${commentId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }),
      });
      if (!res.ok) return await readErrorMessage(res, "Could not save comment. Try again.");

      const updated = await res.json();
      setComments((prev) =>
        prev.map((comment) => (comment.id === commentId ? { ...comment, ...updated } : comment))
      );
      return null;
    } catch {
      return "Could not save comment. Try again.";
    }
  }

  async function handleDelete(comment: Comment) {
    const fail = (error: string) => setDeletion({ commentId: comment.id, pending: false, error });
    setDeletion({ commentId: comment.id, pending: true, error: null });

    try {
      const res = await fetch(`/api/comments/${comment.id}`, { method: "DELETE" });
      if (!res.ok) {
        fail(await readErrorMessage(res, "Could not delete comment. Try again."));
        return;
      }
      setComments((prev) =>
        prev.filter(
          (current) =>
            current.id !== comment.id && current.parent_comment_id !== comment.id,
        )
      );
      setPanel((current) =>
        current?.commentId === comment.id || current?.parentId === comment.id ? null : current
      );
      setDeletion(null);
      router.refresh();
    } catch {
      fail("Could not delete comment. Try again.");
    }
  }

  async function toggleReaction(comment: Comment) {
    if (!userId || pendingReactionIds.includes(comment.id)) return;

    const nextReacted = !comment.has_reacted;
    const previousCount = comment.reaction_count ?? 0;
    let errorMessage = "Could not update reaction. Try again.";

    setActionErrors((prev) => {
      const next = { ...prev };
      delete next[comment.id];
      return next;
    });
    setReactionPending(comment.id, true);
    setComments((prev) =>
      prev.map((current) =>
        current.id === comment.id
          ? {
              ...current,
              has_reacted: nextReacted,
              reaction_count: Math.max(0, previousCount + (nextReacted ? 1 : -1)),
            }
          : current
      )
    );

    try {
      const res = await fetch(`/api/comments/${comment.id}/reactions`, {
        method: nextReacted ? "POST" : "DELETE",
      });

      if (!res.ok) {
        errorMessage = await readErrorMessage(res, errorMessage);
        throw new Error();
      }
      const data = await res.json();
      setComments((prev) =>
        prev.map((current) =>
          current.id === comment.id
            ? {
                ...current,
                has_reacted: data.reacted,
                reaction_count: data.count,
              }
            : current
        )
      );
      posthog.capture("comment_liked", {
        post_id: postId,
        comment_id: comment.id,
        liked: nextReacted,
      });
    } catch {
      setComments((prev) =>
        prev.map((current) =>
          current.id === comment.id
            ? {
                ...current,
                has_reacted: !nextReacted,
                reaction_count: previousCount,
              }
            : current
        )
      );
      setActionErrors((prev) => ({
        ...prev,
        [comment.id]: errorMessage,
      }));
    } finally {
      setReactionPending(comment.id, false);
    }
  }

  function renderComposer(opts: {
    id: string;
    state: ComposerState;
    readOnly?: boolean;
    onChange: (value: string) => void;
    onSubmit: () => void;
    onCancel?: () => void;
    placeholder: string;
    submitLabel: string;
  }) {
    const errorId = `${opts.id}-error`;
    const { draft, pending, error } = opts.state;

    return (
      <div className="rounded-md border border-border bg-background p-3">
        <div className="flex items-start gap-3">
          <MentionInput
            id={`${opts.id}-input`}
            value={draft}
            readOnly={opts.readOnly}
            onChange={opts.onChange}
            placeholder={opts.placeholder}
            maxLength={500}
            onSubmit={opts.onSubmit}
            ariaDescribedBy={error ? errorId : undefined}
            ariaInvalid={!!error}
          />
          <button
            type="button"
            onClick={opts.onSubmit}
            disabled={!draft.trim() || pending}
            className="shrink-0 rounded-sm bg-accent px-4 py-2 text-sm font-semibold text-accent-foreground disabled:cursor-not-allowed disabled:opacity-50"
          >
            {pending ? `${opts.submitLabel}...` : opts.submitLabel}
          </button>
        </div>
        {opts.onCancel && (
          <div className="mt-2 flex justify-end">
            <button
              type="button"
              onClick={opts.onCancel}
              disabled={pending}
              className="text-xs text-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
            >
              Cancel
            </button>
          </div>
        )}
        {error && (
          <p
            id={errorId}
            role="status"
            aria-live="polite"
            className="mt-2 text-xs text-error"
          >
            {error}
          </p>
        )}
      </div>
    );
  }

  function renderComment(comment: Comment, depth = 0): ReactNode {
    const resolvedUsername =
      comment.user?.username ??
      (comment.user_id === userId ? currentUser?.username ?? null : null);
    const displayUsername =
      resolvedUsername ?? (comment.user_id === userId ? "you" : "anonymous");
    const replyBoxId = `reply-box-${comment.id}`;
    const openPanel = panel?.commentId === comment.id ? panel : null;
    const isReplyBoxOpen = openPanel?.kind === "reply";
    const isEditing = openPanel?.kind === "edit";
    const isReactionPending = pendingReactionIds.includes(comment.id);
    const isOwner = userId === comment.user_id;

    return (
      <li
        key={comment.id}
        className={cn(
          depth === 0 && "border-b border-dashed border-muted/30 px-4 py-4 sm:px-6",
          depth > 0 && "pt-3",
        )}
      >
        <article className="flex gap-3">
          <ProfileLink username={resolvedUsername} className="shrink-0">
            <Avatar
              src={comment.user?.avatar_url}
              alt={resolvedUsername ?? displayUsername}
              size="xs"
              fallback={resolvedUsername ?? displayUsername}
            />
          </ProfileLink>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <ProfileLink
                username={resolvedUsername}
                className="truncate text-sm font-semibold hover:underline"
              >
                {displayUsername}
              </ProfileLink>
              <span
                suppressHydrationWarning
                className="text-xs tabular-nums text-muted"
              >
                {timeAgo(comment.created_at)}
              </span>
            </div>

            {isEditing ? (
              <div className="mt-3">
                {renderComposer({
                  id: `edit-${comment.id}`,
                  state: openPanel,
                  readOnly: openPanel.pending,
                  onChange: (draft) => setPanel({ ...openPanel, draft }),
                  onSubmit: handlePanelSubmit,
                  onCancel: () => setPanel(null),
                  placeholder: "Edit comment",
                  submitLabel: "Save",
                })}
              </div>
            ) : (
              <CommentBody text={comment.content} />
            )}

            {!isEditing && (
              <>
                <div className="mt-2 flex flex-wrap items-center gap-3 text-xs">
                  <button
                    type="button"
                    onClick={() => togglePanel(comment, "reply")}
                    disabled={panel?.pending}
                    aria-expanded={isReplyBoxOpen}
                    aria-controls={replyBoxId}
                    className="inline-flex items-center gap-1.5 text-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <Reply size={13} aria-hidden="true" />
                    Reply
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleReaction(comment)}
                    aria-label={
                      comment.has_reacted
                        ? "Unlike comment"
                        : "Like comment"
                    }
                    aria-pressed={comment.has_reacted}
                    disabled={!userId || isReactionPending}
                    className={cn(
                      "inline-flex items-center gap-1.5 text-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-60",
                      comment.has_reacted && "text-accent",
                    )}
                  >
                    <Heart
                      size={13}
                      fill={comment.has_reacted ? "currentColor" : "none"}
                      aria-hidden="true"
                    />
                    <span className="tabular-nums">
                      {comment.reaction_count ? comment.reaction_count : "Like"}
                    </span>
                  </button>

                  {isOwner && (
                    <>
                      <button
                        type="button"
                        onClick={() => togglePanel(comment, "edit")}
                        disabled={panel?.pending}
                        className="text-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        Edit
                      </button>

                      <AlertDialog.Root
                        open={deletion?.commentId === comment.id}
                        onOpenChange={(open) => {
                          if (deletion?.pending) return;
                          setDeletion(open ? { commentId: comment.id, pending: false, error: null } : null);
                        }}
                      >
                        <AlertDialog.Trigger className="text-muted hover:text-error">
                          Delete
                        </AlertDialog.Trigger>
                        <AlertDialog.Portal>
                          <AlertDialog.Backdrop className="fixed inset-0 z-40 bg-black/40" />
                          <AlertDialog.Popup className="fixed left-1/2 top-1/2 z-50 w-[min(92vw,420px)] -translate-x-1/2 -translate-y-1/2 rounded-md border border-border bg-background p-4 shadow-xl">
                            <AlertDialog.Title className="text-base font-semibold text-balance">
                              Delete comment?
                            </AlertDialog.Title>
                            <AlertDialog.Description className="mt-2 text-sm text-pretty text-muted">
                              {comment.reply_count
                                ? "Permanently deletes this comment and its replies. This cannot be undone."
                                : "Permanently deletes this comment. This cannot be undone."}
                            </AlertDialog.Description>
                            {deletion?.error && (
                              <p
                                role="status"
                                aria-live="polite"
                                className="mt-3 text-xs text-error"
                              >
                                {deletion.error}
                              </p>
                            )}
                            <div className="mt-4 flex justify-end gap-2">
                              <AlertDialog.Close
                                disabled={deletion?.pending}
                                className="rounded-sm border border-border px-3 py-2 text-sm font-medium text-foreground hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-60"
                              >
                                Cancel
                              </AlertDialog.Close>
                              <button
                                type="button"
                                onClick={() => handleDelete(comment)}
                                disabled={deletion?.pending}
                                className="rounded-sm bg-error px-3 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60"
                              >
                                {deletion?.pending ? "Deleting..." : "Delete comment"}
                              </button>
                            </div>
                          </AlertDialog.Popup>
                        </AlertDialog.Portal>
                      </AlertDialog.Root>
                    </>
                  )}
                </div>

                {actionErrors[comment.id] && (
                  <p
                    role="status"
                    aria-live="polite"
                    className="mt-2 text-xs text-error"
                  >
                    {actionErrors[comment.id]}
                  </p>
                )}
              </>
            )}

            {isReplyBoxOpen && (
              <div id={replyBoxId} className="mt-3">
                {renderComposer({
                  id: `reply-${comment.id}`,
                  state: openPanel,
                  readOnly: openPanel.pending,
                  onChange: (draft) => setPanel({ ...openPanel, draft }),
                  onSubmit: handlePanelSubmit,
                  onCancel: () => setPanel(null),
                  placeholder:
                    openPanel.username != null
                      ? `Reply to @${openPanel.username}`
                      : "Reply to this thread",
                  submitLabel: "Reply",
                })}
              </div>
            )}

            {comment.replies && comment.replies.length > 0 && (() => {
              const isCollapsed = collapsedThreads.has(comment.id);
              const count = comment.replies.length;
              return (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      setCollapsedThreads((prev) => {
                        const next = new Set(prev);
                        if (next.has(comment.id)) next.delete(comment.id);
                        else next.add(comment.id);
                        return next;
                      })
                    }
                    aria-expanded={!isCollapsed}
                    className="mt-2 inline-flex items-center gap-1 text-xs text-muted hover:text-foreground"
                  >
                    {isCollapsed ? (
                      <ChevronRight size={14} aria-hidden="true" />
                    ) : (
                      <ChevronDown size={14} aria-hidden="true" />
                    )}
                    {count} {count === 1 ? "reply" : "replies"}
                  </button>
                  {!isCollapsed && (
                    <ol className="mt-1 border-l border-border pl-4">
                      {comment.replies.map((reply) => renderComment(reply, depth + 1))}
                    </ol>
                  )}
                </>
              );
            })()}
          </div>
        </article>
      </li>
    );
  }

  return (
    <section className="border-t border-border" aria-label="Comments">
      {threadedComments.length === 0 && !cursor && (
        <div className="px-4 py-5 text-sm text-muted sm:px-6">
          {userId ? "No comments yet. Start the conversation." : "No comments yet."}
        </div>
      )}

      {(threadedComments.length > 0 || cursor) && (
        <>
          <ol className="flex flex-col">
            {threadedComments.slice(0, visibleRootCount).map((comment) => renderComment(comment))}
          </ol>
          {(threadedComments.length > visibleRootCount || cursor) && (
            <div className="border-b border-dashed border-muted/30 px-4 py-4 text-center sm:px-6">
              <button
                type="button"
                onClick={loadMore}
                disabled={pageLoad === "loading"}
                className="text-sm font-medium text-accent hover:underline"
              >
                {pageLoad === "loading" ? "Loading comments…" : "Load more comments"}
              </button>
              {pageLoad === "failed" && <p role="alert">Could not load comments. Try again.</p>}
            </div>
          )}
        </>
      )}

      {userId && panel?.kind !== "reply" && (
        <div className="border-t border-border px-4 py-4 sm:px-6">
          {renderComposer({
            id: "new-comment",
            state: composer,
            onChange: (draft) => setComposer((current) => ({ ...current, draft })),
            onSubmit: handleRootSubmit,
            placeholder: "Add a comment, @ to mention",
            submitLabel: "Post",
          })}
        </div>
      )}
    </section>
  );
}
