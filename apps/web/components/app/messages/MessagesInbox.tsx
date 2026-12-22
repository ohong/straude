"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { ArrowLeft, Loader2, MessageSquare, Paperclip } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { Button } from "@/components/ui/Button";
import { Textarea } from "@/components/ui/Textarea";
import { cn } from "@/lib/utils/cn";
import { compressImage } from "@/lib/utils/compress-image";
import { usePostHog } from "posthog-js/react";
import { ProfileLink } from "@/components/app/shared/ProfileLink";
import { useResponsiveShell } from "@/components/app/shared/useResponsiveShell";
import { timeAgo } from "@/lib/utils/format";
import { queryKeys } from "@/lib/query/keys";
import type {
  DirectMessage,
  DirectMessageThread,
  MessageAttachmentInput,
} from "@/types";
import {
  MessageBubble,
  MessageImageLightbox,
  PendingAttachmentList,
} from "./MessagePresentation";
import {
  createPendingAttachment,
  isImageMime,
  threadPreview,
  type LocalDirectMessage,
  type PendingAttachment,
} from "./message-utils";

interface ConversationUser {
  id: string;
  username: string | null;
  avatar_url: string | null;
  display_name: string | null;
}

interface ThreadsResponse {
  threads: DirectMessageThread[];
  unread_count: number;
}

interface ConversationResponse {
  counterpart: ConversationUser | null;
  current_user_id: string | null;
  messages: LocalDirectMessage[];
  has_more?: boolean;
}

interface SendMessageVariables {
  username: string;
  recipientId: string;
  content: string;
  pending: PendingAttachment[];
  optimisticId: string;
  previousConversation?: ConversationResponse;
  previousThreads?: ThreadsResponse;
}

const EMPTY_THREADS: DirectMessageThread[] = [];
const EMPTY_MESSAGES: LocalDirectMessage[] = [];

function matchesConversation(user: ConversationUser | null | undefined, key: string | null) {
  return !!key && (user?.username === key || user?.id === key);
}

async function fetchThreads(): Promise<ThreadsResponse> {
  const res = await fetch("/api/messages/threads", { cache: "no-store" });
  if (!res.ok) {
    throw new Error("Failed to load messages");
  }
  const data = await res.json();
  return {
    threads: data.threads ?? [],
    unread_count: data.unread_count ?? 0,
  };
}

async function fetchConversation(
  username: string,
  before?: string,
): Promise<ConversationResponse> {
  const params = new URLSearchParams({ with: username });
  if (before) params.set("before", before);
  const res = await fetch(
    `/api/messages?${params.toString()}`,
    { cache: "no-store" }
  );

  if (!res.ok) {
    const data = await res.json().catch(() => ({ error: "Failed to load conversation" }));
    throw new Error(data.error ?? "Failed to load conversation");
  }

  const data = await res.json();
  return {
    counterpart: data.counterpart ?? null,
    current_user_id: data.current_user_id ?? null,
    messages: data.messages ?? [],
    has_more: Boolean(data.has_more),
  };
}

function updateThreadAfterSend(
  thread: DirectMessageThread,
  content: string,
  createdAt: string,
  hasAttachment: boolean,
): DirectMessageThread {
  return {
    ...thread,
    last_message_content: content || null,
    last_message_created_at: createdAt,
    last_message_is_from_me: true,
    last_message_has_attachment: hasAttachment,
    unread_count: 0,
  };
}

export function MessagesInbox({
  initialUsername,
  initialThreads,
  initialConversation,
}: {
  initialUsername: string | null;
  initialThreads?: ThreadsResponse;
  initialConversation?: ConversationResponse | null;
}) {
  const posthog = usePostHog();
  const queryClient = useQueryClient();
  const shellMode = useResponsiveShell();
  const threadsQuery = useQuery({
    queryKey: queryKeys.messageThreads(),
    queryFn: fetchThreads,
    initialData: initialThreads,
    staleTime: 10_000,
  });

  const threads = threadsQuery.data?.threads ?? EMPTY_THREADS;
  const threadsLoading = threadsQuery.isPending && threads.length === 0;

  // The API accepts an ID only after the first message exists.
  const [selection, setSelection] = useState(
    initialConversation?.messages.length ? initialConversation.counterpart?.id ?? initialUsername : initialUsername,
  );
  const activeKey = selection
    ? threads.find((thread) => thread.counterpart_username === selection)?.counterpart_id ?? selection
    : null;
  if (selection !== activeKey) setSelection(activeKey);

  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [actionError, setError] = useState<string | null>(null);
  const [attachmentsByUser, setAttachmentsByUser] = useState<Record<string, PendingAttachment[]>>({});
  const [optimisticMessages, setOptimisticMessages] = useState<
    Record<string, LocalDirectMessage[]>
  >({});
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const [readingHistory, setReadingHistory] = useState(false);
  const suppressNextScrollRef = useRef(false);

  const isPhone = shellMode === "phone";
  const showThreadList = !isPhone || !activeKey;
  const showConversation = !isPhone || Boolean(activeKey);

  const firstId = threads[0]?.counterpart_id;
  if (!threadsLoading && !isPhone && !activeKey && firstId) {
    setSelection(firstId);
  }

  async function refreshConversation(key: string) {
    const latest = await fetchConversation(key);
    const cached = () => queryClient.getQueryData<ConversationResponse>(queryKeys.messageConversation(key));
    const previous = cached();
    if (!previous?.messages.length || !latest.has_more) return latest;

    // Bridge a gap larger than one page before joining the visible history.
    const known = new Set(previous.messages.map(message => message.id));
    let page = latest;
    let messages = latest.messages;
    while (page.has_more && page.messages.length && !page.messages.some(message => known.has(message.id))) {
      page = await fetchConversation(key, page.messages[0]!.created_at);
      messages = [...page.messages, ...messages];
    }
    // Earlier messages may have loaded while we were fetching the gap.
    const history = cached() ?? previous;
    const start = messages.findIndex(message => message.id === history.messages[0]?.id);
    if (start >= 0) {
      return { ...latest, messages: messages.slice(start), has_more: start > 0 || page.has_more };
    }
    const overlap = history.messages.findIndex(message => message.id === messages[0]?.id);
    if (overlap < 0) return { ...latest, messages, has_more: page.has_more };
    return { ...latest, messages: [...history.messages.slice(0, overlap), ...messages], has_more: history.has_more };
  }

  const conversationQuery = useQuery({
    queryKey: queryKeys.messageConversation(activeKey),
    queryFn: () => refreshConversation(activeKey as string),
    enabled: Boolean(activeKey),
    initialData: () => {
      if (initialConversation && matchesConversation(initialConversation.counterpart, activeKey)) {
        return initialConversation;
      }
      return undefined;
    },
    staleTime: 10_000,
  });

  const conversation = matchesConversation(conversationQuery.data?.counterpart, activeKey)
    ? conversationQuery.data
    : undefined;
  const counterpart = conversation?.counterpart ?? null;
  const recipient = counterpart?.id ?? "";
  const draft = drafts[recipient] ?? "";
  const setDraft = (value: string) => setDrafts(prev => ({ ...prev, [recipient]: value }));
  const pendingAttachments = attachmentsByUser[recipient] ?? [];
  function setPendingAttachments(value: PendingAttachment[] | ((prev: PendingAttachment[]) => PendingAttachment[])) {
    setAttachmentsByUser(prev => ({ ...prev, [recipient]: typeof value === "function" ? value(prev[recipient] ?? []) : value }));
  }
  const currentUserId = conversation?.current_user_id ?? null;
  const cachedMessages = conversation?.messages ?? EMPTY_MESSAGES;
  const hasEarlierMessages = Boolean(conversation?.has_more);
  const messages = useMemo(
    () =>
      recipient
        ? [...cachedMessages, ...(optimisticMessages[recipient] ?? EMPTY_MESSAGES)]
        : cachedMessages,
    [recipient, cachedMessages, optimisticMessages],
  );
  const conversationLoading = !!activeKey && conversationQuery.isPending && !conversation;
  const recipientLabel = counterpart?.username
    ? `@${counterpart.username}`
    : counterpart?.display_name?.trim() || "Straude user";

  const error = actionError ?? conversationQuery.error?.message;

  useEffect(() => {
    function refresh() {
      if (document.visibilityState !== "visible") return;
      void queryClient.refetchQueries({ queryKey: queryKeys.messageThreads(), type: "active" }, { cancelRefetch: false });
      if (activeKey) {
        void queryClient.refetchQueries({ queryKey: queryKeys.messageConversation(activeKey), type: "active" }, { cancelRefetch: false });
      }
    }
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [activeKey, queryClient]);

  useEffect(() => {
    for (const [index, thread] of threads.entries()) {
      const key = thread.counterpart_id;
      if (key === activeKey) continue;
      const queryKey = queryKeys.messageConversation(key);
      const cached = queryClient.getQueryData<ConversationResponse>(queryKey);
      if (cached && cached.messages.at(-1)?.id !== thread.last_message_id) {
        void queryClient.invalidateQueries({ queryKey, refetchType: "none" });
      }
      if (index >= 3) continue;
      queryClient.prefetchQuery({
        queryKey,
        queryFn: () => fetchConversation(key),
        staleTime: 10_000,
      });
    }
  }, [activeKey, queryClient, threads]);

  const lastAttemptedRead = useRef<string | null>(null);
  const markReadMutation = useMutation({
    mutationFn: async (username: string) => {
      const res = await fetch("/api/messages", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ with: username }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({ error: "Failed to mark messages read" }));
        throw new Error(data.error ?? "Failed to mark messages read");
      }
      return username;
    },
    onMutate: async (username) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.messageThreads() });
      const previousThreads = queryClient.getQueryData<ThreadsResponse>(queryKeys.messageThreads());
      const previousConversation = queryClient.getQueryData<ConversationResponse>(
        queryKeys.messageConversation(username),
      );
      const now = new Date().toISOString();

      queryClient.setQueryData<ThreadsResponse>(queryKeys.messageThreads(), (prev) => {
        if (!prev) return prev;
        const markedThread = prev.threads.find(
          (thread) => thread.counterpart_id === username,
        );
        const clearedCount = markedThread?.unread_count ?? 0;
        return {
          ...prev,
          unread_count: Math.max(0, prev.unread_count - clearedCount),
          threads: prev.threads.map((thread) =>
            thread.counterpart_id === username
              ? { ...thread, unread_count: 0 }
              : thread,
          ),
        };
      });

      queryClient.setQueryData<ConversationResponse>(
        queryKeys.messageConversation(username),
        (prev) => {
          if (!prev?.current_user_id) return prev;
          return {
            ...prev,
            messages: prev.messages.map((message) =>
              message.recipient_id === prev.current_user_id && !message.read_at
                ? { ...message, read_at: now }
                : message,
            ),
          };
        },
      );

      return { previousThreads, previousConversation };
    },
    onError: (_err, username, context) => {
      if (context?.previousThreads) {
        queryClient.setQueryData(queryKeys.messageThreads(), context.previousThreads);
      }
      if (context?.previousConversation) {
        queryClient.setQueryData(
          queryKeys.messageConversation(username),
          context.previousConversation,
        );
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.messageThreads() });
      queryClient.invalidateQueries({ queryKey: queryKeys.appCounts() });
      window.dispatchEvent(new Event("notifications-updated"));
    },
  });

  useEffect(() => {
    if (readingHistory || !activeKey || !counterpart || !currentUserId) return;
    const unread = messages.findLast(
      (message) => message.recipient_id === currentUserId && !message.read_at
    );
    if (unread && unread.id !== lastAttemptedRead.current && !markReadMutation.isPending) {
      lastAttemptedRead.current = unread.id;
      markReadMutation.mutate(activeKey);
    }
  }, [
    activeKey,
    counterpart,
    currentUserId,
    markReadMutation,
    messages,
    readingHistory,
  ]);

  useEffect(() => {
    if (!counterpart || conversationLoading) return;
    if (suppressNextScrollRef.current) {
      suppressNextScrollRef.current = false;
      return;
    }
    if (readingHistory) return;
    messagesEndRef.current?.scrollIntoView({ block: "end", behavior: "instant" });
  }, [conversationLoading, counterpart, messages, readingHistory]);

  async function loadEarlierMessages() {
    if (
      !activeKey ||
      !conversation ||
      !hasEarlierMessages ||
      loadingEarlier ||
      cachedMessages.length === 0
    ) {
      return;
    }

    const oldestMessage = cachedMessages[0];
    if (!oldestMessage) return;

    setLoadingEarlier(true);
    setError(null);

    try {
      const earlierConversation = await fetchConversation(
        activeKey,
        oldestMessage.created_at,
      );
      suppressNextScrollRef.current = true;
      queryClient.setQueryData<ConversationResponse>(
        queryKeys.messageConversation(activeKey),
        (prev) => {
          if (!prev) return earlierConversation;

          const existingIds = new Set(prev.messages.map((message) => message.id));
          const earlierMessages = earlierConversation.messages.filter(
            (message) => !existingIds.has(message.id),
          );

          return {
            ...prev,
            counterpart: prev.counterpart ?? earlierConversation.counterpart,
            current_user_id:
              prev.current_user_id ?? earlierConversation.current_user_id,
            messages: [...earlierMessages, ...prev.messages],
            has_more: earlierConversation.has_more,
          };
        },
      );
    } catch (err) {
      setError((err as Error).message || "Failed to load earlier messages");
    } finally {
      setLoadingEarlier(false);
    }
  }

  function selectConversation(thread: DirectMessageThread) {
    setError(null);
    if (thread.counterpart_id !== activeKey) setReadingHistory(false);
    setSelection(thread.counterpart_id);
    const username = thread.counterpart_username ?? thread.counterpart_id;
    window.history.replaceState(null, "", `/messages?with=${encodeURIComponent(username)}`);
  }

  function clearConversation() {
    setReadingHistory(false);
    setSelection(null);
    setError(null);
    window.history.replaceState(null, "", "/messages");
  }

  function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const files = e.target.files;
    if (!files) return;
    addFiles(Array.from(files));
    if (fileRef.current) fileRef.current.value = "";
  }

  function addFiles(files: File[]) {
    const remaining = 10 - pendingAttachments.length;
    if (remaining <= 0) return;
    const toAdd = files.slice(0, remaining);

    const newAttachments = toAdd.map(createPendingAttachment);

    setPendingAttachments((prev) => [...prev, ...newAttachments]);
  }

  function removeAttachment(index: number) {
    setPendingAttachments((prev) => {
      const removed = prev[index];
      if (removed?.preview) URL.revokeObjectURL(removed.preview);
      return prev.filter((_, i) => i !== index);
    });
  }

  function handlePaste(e: React.ClipboardEvent) {
    const imageFiles = Array.from(e.clipboardData.items)
      .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
      .map((item) => item.getAsFile())
      .filter((file): file is File => file !== null);
    if (imageFiles.length === 0) return;
    e.preventDefault();
    addFiles(imageFiles);
  }

  async function uploadAttachment(pending: PendingAttachment): Promise<MessageAttachmentInput | null> {
    try {
      let fileToUpload = pending.file;
      if (isImageMime(pending.file.type, pending.file.name)) {
        fileToUpload = await compressImage(pending.file);
      }
      const form = new FormData();
      form.append("file", fileToUpload);
      const res = await fetch("/api/upload?bucket=dm-attachments", {
        method: "POST",
        body: form,
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? "Upload failed");
      }
      const data = await res.json();
      return {
        bucket: data.bucket,
        path: data.path,
        name: data.name ?? pending.file.name,
        type: data.type ?? pending.file.type,
        size: data.size ?? pending.file.size,
      };
    } catch (err) {
      setError((err as Error).message || "Upload failed");
      return null;
    }
  }

  const sendMessageMutation = useMutation({
    mutationFn: async (variables: SendMessageVariables) => {
      let attachments: MessageAttachmentInput[] = [];
      if (variables.pending.length > 0) {
        const results = await Promise.all(
          variables.pending.map(uploadAttachment)
        );
        attachments = results.filter(
          (r): r is MessageAttachmentInput => r !== null
        );
        if (attachments.length !== variables.pending.length) {
          throw new Error("Upload failed");
        }
      }

      const res = await fetch("/api/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recipientUsername: variables.username,
          content: variables.content || undefined,
          attachments: attachments.length > 0 ? attachments : undefined,
        }),
      });

      const data = await res.json().catch(() => ({ error: "Failed to send message" }));

      if (!res.ok) {
        throw new Error(data.error ?? "Failed to send message");
      }

      return data as DirectMessage;
    },
    onError: (err, variables) => {
      setError((err as Error).message || "Failed to send message");
      setDrafts(prev => ({ ...prev, [variables.recipientId]: prev[variables.recipientId] || variables.content }));
      setAttachmentsByUser(prev => ({
        ...prev,
        [variables.recipientId]: [...variables.pending, ...(prev[variables.recipientId] ?? [])],
      }));

      setOptimisticMessages((previous) => ({
        ...previous,
        [variables.recipientId]: (previous[variables.recipientId] ?? []).map((message) =>
          message.id === variables.optimisticId
            ? { ...message, delivery_status: "failed" }
            : message,
        ),
      }));

      if (variables.previousThreads) {
        queryClient.setQueryData(queryKeys.messageThreads(), variables.previousThreads);
      }
    },
    onSuccess: (message, variables) => {
      posthog.capture("message_sent", {
        recipient_username: message.recipient?.username ?? null,
        has_attachment: variables.pending.length > 0,
      });

      for (const attachment of variables.pending) {
        if (attachment.preview) URL.revokeObjectURL(attachment.preview);
      }

      setOptimisticMessages((previous) => ({
        ...previous,
        [variables.recipientId]: (previous[variables.recipientId] ?? []).filter(
          (item) => item.id !== variables.optimisticId,
        ),
      }));
      queryClient.setQueryData<ConversationResponse>(
        queryKeys.messageConversation(variables.username),
        (prev) =>
          prev
            ? {
                ...prev,
                messages: [...prev.messages.filter(item => item.id !== message.id), { ...message, delivery_status: "sent" }],
              }
            : prev,
      );

      queryClient.invalidateQueries({ queryKey: queryKeys.messageThreads() });
      queryClient.invalidateQueries({
        queryKey: queryKeys.messageConversation(variables.username),
      });
    },
  });

  async function handleSendMessage(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeKey || !counterpart) {
      setError("Choose someone to message first.");
      return;
    }

    const content = draft.trim();
    if (!content && pendingAttachments.length === 0) {
      setError("Write a message or attach a file.");
      return;
    }

    setError(null);
    const optimisticId = `optimistic-${Date.now()}`;
    const createdAt = new Date().toISOString();
    const conversationKey = queryKeys.messageConversation(activeKey);
    const previousConversation =
      queryClient.getQueryData<ConversationResponse>(conversationKey);
    const previousThreads =
      queryClient.getQueryData<ThreadsResponse>(queryKeys.messageThreads());
    const optimisticMessage: LocalDirectMessage = {
      id: optimisticId,
      sender_id: currentUserId ?? "current-user",
      recipient_id: counterpart.id,
      content: content || null,
      attachments: [],
      read_at: null,
      created_at: createdAt,
      sender: currentUserId
        ? { id: currentUserId, username: null, avatar_url: null, display_name: null }
        : undefined,
      recipient: counterpart,
      delivery_status: "sending",
    };

    setDraft("");
    setReadingHistory(false);
    setPendingAttachments([]);
    setOptimisticMessages((previous) => ({
      ...previous,
      [recipient]: [...(previous[recipient] ?? []), optimisticMessage],
    }));
    window.setTimeout(() => {
      queryClient.setQueryData<ThreadsResponse>(queryKeys.messageThreads(), (prev) => {
        if (!prev) return prev;
        const hasAttachment = pendingAttachments.length > 0;
        return {
          ...prev,
          threads: prev.threads.map((thread) =>
            thread.counterpart_id === activeKey
              ? updateThreadAfterSend(thread, content, createdAt, hasAttachment)
              : thread,
          ),
        };
      });
    }, 0);
    window.setTimeout(() => {
      sendMessageMutation.mutate({
        username: activeKey,
        recipientId: recipient,
        content,
        pending: pendingAttachments,
        optimisticId,
        previousConversation,
        previousThreads,
      });
    }, 0);
  }

  return (
    <div
      className={cn(
        "flex flex-1 min-h-0 overflow-hidden",
        isPhone ? "flex-col" : "flex-row",
      )}
    >
      <aside
        data-testid="messages-thread-list"
        className={cn(
          "min-h-0 border-border",
          isPhone
            ? showThreadList
              ? "flex flex-1 flex-col border-b"
              : "hidden"
            : "flex shrink-0 flex-col border-r",
        )}
        style={isPhone ? undefined : { width: "var(--app-messages-inbox-width)" }}
      >
        <div className="border-b border-border px-[var(--app-page-padding-x)] py-4">
          <p className="text-[0.7rem] font-semibold uppercase tracking-widest text-muted">
            {isPhone ? "Messages" : "Inbox"}
          </p>
          <h2 className="mt-1 text-base font-semibold text-balance">
            {isPhone ? "Direct messages" : "Inbox"}
          </h2>
          <p className="mt-1 text-sm text-muted text-pretty">
            Direct messages with people you follow, discover, or build with.
          </p>
        </div>

        <div aria-busy={threadsQuery.isFetching} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {threadsLoading ? (
            <div className="p-[var(--app-page-padding-x)]">
              <div className="space-y-3">
                {Array.from({ length: 4 }).map((_, index) => (
                  <div
                    key={index}
                    className="flex items-center gap-3 rounded-xl border border-border px-3 py-3"
                  >
                    <div className="size-10 animate-pulse rounded-full bg-subtle" />
                    <div className="min-w-0 flex-1">
                      <div className="h-3 w-24 animate-pulse rounded bg-subtle" />
                      <div className="mt-2 h-3 w-full animate-pulse rounded bg-subtle" />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : threadsQuery.isError && threads.length === 0 ? (
            <p role="alert" className="p-4 text-sm text-error">
              Could not load messages.{" "}
              <button type="button" className="underline" onClick={() => void threadsQuery.refetch()}>
                Retry
              </button>
            </p>
          ) : threads.length === 0 ? (
            <div className="px-[var(--app-page-padding-x)] py-12 text-center">
              <p className="text-sm text-muted text-pretty">
                No messages yet. Open a public profile and start the conversation.
              </p>
              <Link
                href="/search"
                className="mt-4 inline-flex text-sm font-semibold text-accent hover:underline"
              >
                Find people to message
              </Link>
            </div>
          ) : (
            <div className="divide-y divide-border">
              {threads.map((thread) => {
                const username = thread.counterpart_username;

                const key = thread.counterpart_id;
                const selected = key === activeKey;
                return (
                  <button
                    key={thread.counterpart_id}
                    type="button"
                    onClick={() => selectConversation(thread)}
                    aria-pressed={selected}
                    className={cn(
                      "flex w-full items-start gap-3 px-[var(--app-page-padding-x)] py-4 text-left hover:bg-subtle",
                      selected && "bg-subtle/60"
                    )}
                  >
                    <Avatar
                      src={thread.counterpart_avatar_url}
                      alt={thread.counterpart_username ?? ""}
                      size="sm"
                      fallback={
                        thread.counterpart_display_name ??
                        thread.counterpart_username ??
                        "?"
                      }
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold">
                            {thread.counterpart_display_name?.trim() || (username ? `@${username}` : "Straude user")}
                          </p>
                          {username && thread.counterpart_display_name && (
                            <p className="truncate text-xs text-muted">
                              @{thread.counterpart_username}
                            </p>
                          )}
                        </div>
                        <span
                          suppressHydrationWarning
                          className="shrink-0 text-[11px] text-muted"
                        >
                          {timeAgo(thread.last_message_created_at)}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center gap-2">
                        <p className="truncate text-sm text-muted">
                          {threadPreview(thread)}
                        </p>
                        {thread.unread_count > 0 && (
                          <span className="shrink-0 rounded-full bg-accent px-2 py-0.5 text-xs font-semibold text-accent-foreground tabular-nums">
                            {thread.unread_count}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </aside>

      <section
        data-testid="messages-thread-panel"
        className={cn(
          "min-h-0 flex-1 flex-col",
          showConversation ? "flex" : "hidden"
        )}
      >
        <div className="flex items-center gap-3 border-b border-border px-[var(--app-page-padding-x)] py-4">
          <button
            data-testid="messages-back-button"
            type="button"
            onClick={clearConversation}
            className={cn(
              "inline-flex items-center gap-2 text-sm font-medium text-muted hover:text-foreground",
              isPhone ? "inline-flex" : "hidden",
            )}
          >
            <ArrowLeft size={16} aria-hidden="true" />
            Inbox
          </button>

          {counterpart ? (
            <ProfileLink
              username={counterpart.username}
              className="flex min-w-0 items-center gap-3 hover:opacity-80"
            >
              <Avatar
                src={counterpart.avatar_url}
                alt={counterpart.username ?? ""}
                size="sm"
                fallback={counterpart.display_name ?? counterpart.username ?? "?"}
              />
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">
                  {counterpart.display_name?.trim() || recipientLabel}
                </p>
                {counterpart.username && counterpart.display_name && (
                  <p className="truncate text-xs text-muted">
                    @{counterpart.username}
                  </p>
                )}
              </div>
            </ProfileLink>
          ) : (
            <div>
              <p className="text-sm font-semibold text-balance">Direct messages</p>
              <p className="text-xs text-muted text-pretty">
                Keep the feed public, move the specifics into DMs.
              </p>
            </div>
          )}
        </div>

        <div className="flex min-h-0 flex-1 flex-col">
          {conversationLoading ? (
            <div className="space-y-3 px-[var(--app-page-padding-x)] py-4" aria-busy="true">
              {Array.from({ length: 4 }).map((_, index) => (
                <div
                  key={index}
                  className={cn(
                    "rounded-2xl px-4 py-3",
                    index % 2 === 0 ? "bg-subtle" : "ml-auto border border-border"
                  )}
                  style={{ maxWidth: "var(--app-messages-bubble-max-width)" }}
                >
                  <div className="h-3 w-40 animate-pulse rounded bg-subtle" />
                  <div className="mt-2 h-3 w-24 animate-pulse rounded bg-subtle" />
                </div>
              ))}
            </div>
          ) : error && !counterpart ? (
            <div
              className="mx-[var(--app-page-padding-x)] mt-4 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
              aria-live="polite"
            >
              {error}
            </div>
          ) : !counterpart ? (
            <div className="m-auto max-w-sm px-[var(--app-page-padding-x)] text-center">
              <div className="mx-auto flex size-12 items-center justify-center rounded-full border border-border bg-subtle">
                <MessageSquare size={20} aria-hidden="true" />
              </div>
              <p className="mt-4 text-sm font-semibold text-balance">
                Pick a conversation or start one from a profile.
              </p>
              <p className="mt-2 text-sm text-muted text-pretty">
                Straude DMs are built for quick questions, collabs, and follow-up after someone posts a strong session.
              </p>
            </div>
          ) : (
            <>
              <div
                onScroll={({ currentTarget }) => {
                  const { scrollTop, scrollHeight, clientHeight } = currentTarget;
                  setReadingHistory(scrollHeight - clientHeight - scrollTop > 1);
                }}
                className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-[var(--app-page-padding-x)] py-4"
              >
                <div className="flex min-h-full flex-col justify-end gap-3">
                {messages.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-border px-4 py-5 text-sm text-muted text-pretty">
                    No messages yet. Send the first note to {recipientLabel}.
                  </div>
                ) : (
                  <>
                    {hasEarlierMessages && (
                      <div className="flex justify-center">
                        <button
                          type="button"
                          onClick={loadEarlierMessages}
                          disabled={loadingEarlier}
                          className="inline-flex items-center gap-2 rounded-full border border-border bg-background px-3 py-1.5 text-xs font-medium text-muted hover:text-foreground disabled:opacity-50"
                        >
                          {loadingEarlier && (
                            <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                          )}
                          Load earlier messages
                        </button>
                      </div>
                    )}
                    {messages.map((message) => (
                      <MessageBubble
                        key={message.id}
                        message={message}
                        currentUserId={currentUserId}
                        onOpenImage={setLightboxImage}
                      />
                    ))}
                  </>
                )}
                  <div ref={messagesEndRef} className="scroll-mb-4" />
                </div>
              </div>

              {markReadMutation.isError && markReadMutation.variables === activeKey && (
                <p role="alert" className="px-[var(--app-page-padding-x)] py-2 text-sm text-error">
                  Could not mark messages read.{" "}
                  <button type="button" className="underline" onClick={() => markReadMutation.mutate(activeKey)}>
                    Retry
                  </button>
                </p>
              )}
              {error && (
                <div
                  className="mx-[var(--app-page-padding-x)] mb-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
                  aria-live="polite"
                >
                  {error}
                </div>
              )}

              <div
                className="sticky bottom-0 z-10 border-t border-border bg-background/95 px-[var(--app-page-padding-x)] pt-4 backdrop-blur-sm"
                style={{ paddingBottom: "calc(var(--app-main-bottom-offset) + 1rem)" }}
              >
                <form onSubmit={handleSendMessage} onPaste={handlePaste}>
                  <label htmlFor="dm-composer" className="mb-2 block text-sm font-medium">
                    Message {recipientLabel}
                  </label>

                  <PendingAttachmentList
                    attachments={pendingAttachments}
                    onRemove={removeAttachment}
                  />

                  <Textarea
                    id="dm-composer"
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                        event.preventDefault();
                        event.currentTarget.form?.requestSubmit();
                      }
                    }}
                    rows={isPhone ? 3 : 4}
                    maxLength={1000}
                    placeholder="Ask about a build, trade notes, or start a collaboration."
                    aria-describedby="dm-composer-help"
                    className="min-h-0"
                  />
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <input
                        ref={fileRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif,.heic,.heif,application/pdf,text/plain,text/markdown,text/csv,application/json,application/zip,.pdf,.txt,.md,.csv,.json,.zip"
                        multiple
                        onChange={handleFileSelect}
                        className="hidden"
                        aria-label="Attach files"
                      />
                      <button
                        type="button"
                        onClick={() => fileRef.current?.click()}
                        disabled={sendMessageMutation.isPending || pendingAttachments.length >= 10}
                        className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-foreground disabled:opacity-50"
                        aria-label="Attach a file or image"
                      >
                        <Paperclip size={16} />
                      </button>
                      <p
                        id="dm-composer-help"
                        className="text-xs text-muted tabular-nums"
                      >
                        {draft.trim().length > 0
                          ? `${draft.length}/1000`
                          : "\u00A0"}
                      </p>
                    </div>
                    <Button
                      type="submit"
                      disabled={
                        sendMessageMutation.isPending ||
                        (draft.trim().length === 0 && pendingAttachments.length === 0)
                      }
                    >
                      {sendMessageMutation.isPending ? "Sending..." : "Send \u2318\u21B5"}
                    </Button>
                  </div>
                </form>
              </div>
            </>
          )}
        </div>
      </section>

      {lightboxImage && (
        <MessageImageLightbox
          imageUrl={lightboxImage}
          onClose={() => setLightboxImage(null)}
        />
      )}
    </div>
  );
}
