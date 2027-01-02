"use client";

import { useState, useRef, useEffect } from "react";
import { useHydrated } from "@/lib/utils/useHydrated";
import { useRouter } from "next/navigation";
import Image from "next/image";
import { isLocalSupabaseImage } from "@/lib/supabase/local-url";
import { Pencil, X, Sparkles, Upload, Loader2, Trash2, ChevronLeft, ChevronRight } from "lucide-react";
import { AlertDialog } from "@base-ui-components/react/alert-dialog";
import { usePostHog } from "posthog-js/react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { MentionInput } from "@/components/app/shared/MentionInput";
import { compressImage } from "@/lib/utils/compress-image";
import type { Post } from "@/types";

type EditorProps = { post: Post; autoEdit?: boolean };

type Draft = { title: string; description: string; images: string[] };

function readDraft(postId: string): Partial<Draft> {
  try {
    const saved = JSON.parse(localStorage.getItem(`straude_draft_${postId}`) ?? "null");
    const draft: Partial<Draft> = {};
    if (typeof saved?.title === "string") draft.title = saved.title;
    if (typeof saved?.description === "string") draft.description = saved.description;
    if (Array.isArray(saved?.images) && saved.images.every((url: unknown) => typeof url === "string")) {
      draft.images = saved.images;
    }
    return draft;
  } catch {
    return {};
  }
}

export function PostEditor(props: EditorProps) {
  const hydrated = useHydrated();
  // An edit deep link must load its saved draft before enabling autosave.
  if (props.autoEdit && !hydrated) return null;
  return <Editor key={props.post.id} {...props} />;
}

function Editor({ post, autoEdit = false }: EditorProps) {
  const router = useRouter();
  const posthog = usePostHog();
  const [mode, setMode] = useState<"viewing" | "editing" | "confirming-delete">(autoEdit ? "editing" : "viewing");
  const editing = mode === "editing";
  const [initialDraft] = useState(() => autoEdit ? readDraft(post.id) : null);
  const [title, setTitle] = useState(initialDraft?.title ?? post.title ?? "");
  const [description, setDescription] = useState(initialDraft?.description ?? post.description ?? "");
  const [images, setImages] = useState<string[]>(initialDraft?.images ?? post.images ?? []);
  const [task, setTask] = useState<"saving" | "generating" | "deleting" | null>(null);
  const [uploadingCount, setUploadingCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const dragIndexRef = useRef<number | null>(null);

  const saving = task === "saving";
  const generating = task === "generating";
  const deleting = task === "deleting";
  const busy = task !== null || uploadingCount > 0;

  function startEditing() {
    setError(null);
    const draft = readDraft(post.id);
    if (draft.title !== undefined) setTitle(draft.title);
    if (draft.description !== undefined) setDescription(draft.description);
    if (draft.images) setImages(draft.images);
    setMode("editing");
  }

  // Debounce-save draft to localStorage while editing
  useEffect(() => {
    if (!editing) return;
    const timer = setTimeout(() => {
      localStorage.setItem(`straude_draft_${post.id}`, JSON.stringify({
        title: title === (post.title ?? "") ? undefined : title,
        description,
        images,
      }));
    }, 500);
    return () => clearTimeout(timer);
  }, [editing, title, description, images, post.id, post.title]);

  // Warn before leaving with unsaved changes
  useEffect(() => {
    if (!editing) return;
    const isDirty = title !== (post.title ?? "") || description !== (post.description ?? "") || JSON.stringify(images) !== JSON.stringify(post.images ?? []);
    if (!isDirty) return;
    function handler(e: BeforeUnloadEvent) {
      e.preventDefault();
    }
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [editing, title, description, images, post.title, post.description, post.images]);

  async function handleDelete() {
    setTask("deleting");
    setError(null);
    try {
      const res = await fetch(`/api/posts/${post.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      posthog.capture("post_deleted", { post_id: post.id });
      localStorage.removeItem(`straude_draft_${post.id}`);
      // Stay in "deleting" until the feed replaces this page.
      router.push("/feed");
    } catch {
      setError("Could not delete post. Try again.");
      setTask(null);
    }
  }

  async function handleSave() {
    setTask("saving");
    setError(null);
    try {
      const res = await fetch(`/api/posts/${post.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(title !== (post.title ?? "") && { title: title || null }),
          description: description || null,
          images,
        }),
      });
      if (!res.ok) throw new Error();
      posthog.capture("post_saved", {
        post_id: post.id,
        has_title: Boolean(title),
        has_description: Boolean(description),
        image_count: images.length,
      });
      localStorage.removeItem(`straude_draft_${post.id}`);
      setMode("viewing");
      router.refresh();
    } catch {
      setError("Could not save changes. Your draft is kept locally — try again.");
    } finally {
      setTask(null);
    }
  }

  async function handleGenerateCaption() {
    if (images.length === 0) return;
    setTask("generating");
    setError(null);
    try {
      const res = await fetch("/api/ai/generate-caption", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          images,
          usage: post.daily_usage
            ? {
                costUSD: post.daily_usage.cost_usd,
                totalTokens: post.daily_usage.total_tokens,
                inputTokens: post.daily_usage.input_tokens,
                outputTokens: post.daily_usage.output_tokens,
                models: post.daily_usage.models,
                sessionCount: post.daily_usage.session_count,
              }
            : null,
        }),
      });
      if (!res.ok) throw new Error();
      const data = await res.json();
      setTitle((current) => current === title ? data.title : current);
      setDescription((current) => current === description ? data.description : current);
      posthog.capture("caption_generated", { post_id: post.id, image_count: images.length });
    } catch {
      setError("Could not generate a caption. Try again.");
    } finally {
      setTask(null);
    }
  }

  async function uploadFiles(files: File[]) {
    const remaining = 10 - images.length - uploadingCount;
    if (remaining <= 0) return;
    const toUpload = files.slice(0, remaining);

    setError(null);
    setUploadingCount((c) => c + toUpload.length);

    await Promise.all(
      toUpload.map(async (file) => {
        try {
          const compressed = await compressImage(file);
          const form = new FormData();
          form.append("file", compressed);
          const res = await fetch("/api/upload", { method: "POST", body: form });
          if (res.ok) {
            const { url } = await res.json();
            setImages((prev) => [...prev, url]);
            return;
          }
          let message = "Could not upload image. Try again.";
          try {
            const body = await res.json();
            if (typeof body?.error === "string" && body.error.trim().length > 0) {
              message = body.error;
            }
          } catch {}
          setError(message);
        } catch (err) {
          setError((err as Error).message || "Could not upload image. Try again.");
        } finally {
          setUploadingCount((c) => c - 1);
        }
      })
    );
  }

  async function handleImageUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = e.target.files;
    if (!files) return;
    await uploadFiles(Array.from(files));
    if (fileRef.current) fileRef.current.value = "";
  }

  async function handlePaste(e: React.ClipboardEvent) {
    const imageFiles = Array.from(e.clipboardData.items)
      .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
      .map((item) => item.getAsFile())
      .filter((file): file is File => file !== null);
    if (imageFiles.length === 0) return;
    e.preventDefault();
    await uploadFiles(imageFiles);
  }

  function removeImage(index: number) {
    setImages((prev) => prev.filter((_, i) => i !== index));
  }

  function moveImage(from: number, to: number) {
    setImages((prev) => {
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  }

  if (!editing) {
    return (
      <div className="flex justify-end gap-2 px-4 py-3 border-b border-dashed border-muted/30 sm:px-6">
        <Button variant="ghost" size="sm" onClick={startEditing}>
          <Pencil size={14} className="mr-1.5" />
          Edit post
        </Button>
        <AlertDialog.Root open={mode === "confirming-delete"} onOpenChange={(open) => {
          if (deleting) return;
          setError(null);
          setMode(open ? "confirming-delete" : "viewing");
        }}>
          <AlertDialog.Trigger
            className="inline-flex items-center justify-center rounded-[4px] bg-transparent text-foreground border-none hover:text-accent font-semibold px-3 py-2 text-xs transition-[filter,background-color,color,transform] duration-150 active:scale-[0.97]"
          >
            <Trash2 size={14} className="mr-1.5" />
            Delete
          </AlertDialog.Trigger>
          <AlertDialog.Portal>
            <AlertDialog.Backdrop className="fixed inset-0 z-40 bg-black/40" />
            <AlertDialog.Popup className="fixed left-1/2 top-1/2 z-50 w-[min(92vw,420px)] -translate-x-1/2 -translate-y-1/2 rounded-md border border-border bg-background p-4 shadow-xl">
              <AlertDialog.Title className="text-base font-semibold text-balance">
                Delete this post?
              </AlertDialog.Title>
              <AlertDialog.Description className="mt-2 text-sm text-pretty text-muted">
                Permanently deletes this post, its comments, and its kudos. Your
                synced usage stats stay on your profile. This cannot be undone.
              </AlertDialog.Description>
              {error && <p role="alert" className="text-sm text-error">{error}</p>}
              <div className="mt-4 flex justify-end gap-2">
                <AlertDialog.Close
                  disabled={deleting}
                  className="rounded-sm border border-border px-3 py-2 text-sm font-medium text-foreground hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-60"
                >
                  Cancel
                </AlertDialog.Close>
                <button
                  type="button"
                  onClick={handleDelete}
                  disabled={deleting}
                  className="rounded-sm bg-error px-3 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {deleting ? "Deleting..." : "Delete post"}
                </button>
              </div>
            </AlertDialog.Popup>
          </AlertDialog.Portal>
        </AlertDialog.Root>
      </div>
    );
  }

  return (
    <div className="border-b border-border px-4 py-4 sm:px-6" onPaste={saving ? undefined : handlePaste} inert={saving}>
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-sm font-semibold uppercase tracking-widest text-muted text-balance">
          Edit Post
        </h3>
        <button onClick={() => setMode("viewing")} className="text-muted hover:text-foreground" disabled={busy} aria-label="Close editor">
          <X size={18} />
        </button>
      </div>

      <div className="flex flex-col gap-3">
        <Input
          aria-label="Post title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="e.g. Refactored the auth flow, Shipped dark mode, Debugged for 3 hours..."
          maxLength={100}
        />
        <MentionInput
          value={description}
          onChange={setDescription}
          placeholder="What did you build? Any breakthroughs, dead ends, or lessons learned?"
          maxLength={5000}
          multiline
          className="w-full border border-border px-3 py-2 text-sm outline-none placeholder:text-muted focus:border-accent"
        />
        <div className="flex items-center justify-between">
          <p className="text-xs text-muted">
            Markdown supported — **bold**, *italic*, `code`, lists, and blockquotes
          </p>
          <p className={`text-xs tabular-nums ${description.length > 5000 ? "text-red-500 font-medium" : description.length > 4500 ? "text-amber-500" : "text-muted"}`}>
            {(5000 - description.length).toLocaleString()} chars remaining
          </p>
        </div>

        {/* Image uploads */}
        {(images.length > 0 || uploadingCount > 0) && (
          <div className="flex gap-2.5 flex-wrap">
            {images.map((url, i) => (
              <div
                key={url}
                className="relative group rounded"
                draggable
                onDragStart={(e) => {
                  dragIndexRef.current = i;
                  e.currentTarget.style.opacity = "0.4";
                }}
                onDragEnd={(e) => {
                  e.currentTarget.style.opacity = "1";
                }}
                onDragOver={(e) => e.preventDefault()}
                onDragEnter={(e) => {
                  e.currentTarget.classList.add("ring-2", "ring-accent");
                }}
                onDragLeave={(e) => {
                  e.currentTarget.classList.remove("ring-2", "ring-accent");
                }}
                onDrop={(e) => {
                  e.currentTarget.classList.remove("ring-2", "ring-accent");
                  if (dragIndexRef.current !== null && dragIndexRef.current !== i) {
                    moveImage(dragIndexRef.current, i);
                  }
                  dragIndexRef.current = null;
                }}
              >
                <Image
                  src={url}
                  unoptimized={isLocalSupabaseImage(url)}
                  alt=""
                  width={112}
                  height={112}
                  className="h-28 w-28 rounded object-cover border border-border cursor-grab active:cursor-grabbing"
                />
                <button
                  type="button"
                  aria-label={`Remove image ${i + 1}`}
                  onClick={() => removeImage(i)}
                  className="absolute -top-1.5 -right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-foreground text-background text-xs after:absolute after:inset-[-6px] after:content-['']"
                >
                  <X size={12} />
                </button>
                {i > 0 && (
                  <button
                    type="button"
                    aria-label={`Move image ${i + 1} left`}
                    onClick={() => moveImage(i, i - 1)}
                    className="absolute bottom-1 left-1 flex h-5 w-5 items-center justify-center rounded-full bg-background/80 text-foreground opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100 transition-opacity after:absolute after:inset-[-6px] after:content-['']"
                  >
                    <ChevronLeft size={12} />
                  </button>
                )}
                {i < images.length - 1 && (
                  <button
                    type="button"
                    aria-label={`Move image ${i + 1} right`}
                    onClick={() => moveImage(i, i + 1)}
                    className="absolute bottom-1 right-1 flex h-5 w-5 items-center justify-center rounded-full bg-background/80 text-foreground opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100 transition-opacity after:absolute after:inset-[-6px] after:content-['']"
                  >
                    <ChevronRight size={12} />
                  </button>
                )}
              </div>
            ))}
            {Array.from({ length: uploadingCount }).map((_, i) => (
              <div
                key={`skeleton-${i}`}
                className="h-28 w-28 rounded border border-border bg-muted/30 animate-pulse"
              />
            ))}
          </div>
        )}

        <div className="flex items-center gap-2">
          {images.length + uploadingCount < 10 && (
            <>
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif,.heic,.heif"
                multiple
                onChange={handleImageUpload}
                className="hidden"
              />
              <Button
                variant="secondary"
                size="sm"
                onClick={() => fileRef.current?.click()}
                disabled={uploadingCount > 0}
              >
                {uploadingCount > 0 ? (
                  <Loader2 size={14} className="mr-1.5 animate-spin" />
                ) : (
                  <Upload size={14} className="mr-1.5" />
                )}
                {uploadingCount > 0 ? `Uploading ${uploadingCount}...` : "Add images"}
              </Button>
              <span className="text-xs text-muted">or paste from clipboard</span>
            </>
          )}
          {images.length > 0 && (
            <Button
              variant="secondary"
              size="sm"
              onClick={handleGenerateCaption}
              disabled={generating}
            >
              {generating ? (
                <Loader2 size={14} className="mr-1.5 animate-spin" />
              ) : (
                <Sparkles size={14} className="mr-1.5" />
              )}
              {generating ? "Generating..." : "Generate caption"}
            </Button>
          )}
        </div>

        {error && <p role="alert" className="text-sm text-error">{error}</p>}
        <div className="flex justify-end gap-2 mt-1">
          <Button variant="secondary" size="sm" disabled={busy} onClick={() => {
            const isDirty = title !== (post.title ?? "") || description !== (post.description ?? "") || JSON.stringify(images) !== JSON.stringify(post.images ?? []);
            if (error && isDirty) {
              if (!window.confirm("Discard your unsaved changes?")) return;
              localStorage.removeItem(`straude_draft_${post.id}`);
              setTitle(post.title ?? "");
              setDescription(post.description ?? "");
              setImages(post.images ?? []);
              setError(null);
            }
            setMode("viewing");
          }}>
            Cancel
          </Button>
          <Button size="sm" onClick={handleSave} disabled={busy || description.length > 5000}>
            {saving ? "Saving..." : "Save changes"}
          </Button>
        </div>
      </div>
    </div>
  );
}
