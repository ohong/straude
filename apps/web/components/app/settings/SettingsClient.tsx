"use client";

import { useRef, useState } from "react";
import { useHydrated } from "@/lib/utils/useHydrated";
import { AlertDialog } from "@base-ui-components/react/alert-dialog";
import { useClipboardFeedback } from "@/lib/utils/useClipboardFeedback";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import Link from "next/link";
import type { User } from "@/types";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Button } from "@/components/ui/Button";
import { Avatar } from "@/components/ui/Avatar";
import { LogOut, Copy, Check, Camera, Loader2, X as XIcon } from "lucide-react";
import { captureConsentedPostHogEvent } from "@/lib/analytics/client";
import { compressImage } from "@/lib/utils/compress-image";
import { CountryPicker } from "@/components/ui/CountryPicker";
import { TeamBadge } from "@/components/app/shared/TeamBadge";

type ProfileUpdatePayloadInput = {
  username: string;
  displayName: string;
  bio: string;
  heardAbout: string;
  link: string;
  country: string;
  githubUsername: string;
  teamUrl: string;
  isPublic: boolean;
  emailNotifications: boolean;
  emailMentionNotifications: boolean;
  emailDmNotifications: boolean;
  timezone: string;
};

function buildProfileUpdatePayload(input: ProfileUpdatePayloadInput) {
  return {
    username: input.username.trim() || undefined,
    display_name: input.displayName.trim() || null,
    bio: input.bio.trim() || null,
    heard_about: input.heardAbout.trim() || null,
    link: input.link.trim() || null,
    country: input.country || null,
    github_username: input.githubUsername.trim() || null,
    team_url: input.teamUrl.trim() || null,
    is_public: input.isPublic,
    email_notifications: input.emailNotifications,
    email_mention_notifications: input.emailMentionNotifications,
    email_dm_notifications: input.emailDmNotifications,
    timezone: input.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}

export type SettingsProfile = User & { crew_count: number };

export default function SettingsClient({
  initialProfile,
}: {
  initialProfile: SettingsProfile;
}) {
  const hydrated = useHydrated();
  const router = useRouter();
  const [profile, setProfile] = useState<SettingsProfile | null>(initialProfile);
  // One profile write at a time, so a slow response cannot undo a newer one.
  const [write, setWrite] = useState<"save" | "clear-team" | "avatar" | null>(null);
  const [notice, setNotice] = useState<"saved" | { error: string } | null>(null);
  const saving = write === "save";
  const avatarUploading = write === "avatar";
  const locked = saving || write === "clear-team";

  const [username, setUsername] = useState(initialProfile.username ?? "");
  const [displayName, setDisplayName] = useState(initialProfile.display_name ?? "");
  const [bio, setBio] = useState(initialProfile.bio ?? "");
  const [heardAbout, setHeardAbout] = useState(initialProfile.heard_about ?? "");
  const [link, setLink] = useState(initialProfile.link ?? "");
  const [country, setCountry] = useState(initialProfile.country ?? "");
  const [githubUsername, setGithubUsername] = useState(initialProfile.github_username ?? "");
  const [teamUrl, setTeamUrl] = useState(initialProfile.team_url ?? "");
  const [isPublic, setIsPublic] = useState(initialProfile.is_public);
  const [emailNotifications, setEmailNotifications] = useState(initialProfile.email_notifications ?? true);
  const [emailMentionNotifications, setEmailMentionNotifications] = useState(initialProfile.email_mention_notifications ?? true);
  const [emailDmNotifications, setEmailDmNotifications] = useState(initialProfile.email_dm_notifications ?? true);
  const [timezone, setTimezone] = useState(initialProfile.timezone ?? "");
  const crewCount = initialProfile.crew_count;
  const { copied, copyText } = useClipboardFeedback();
  const [copiedUsername, setCopiedUsername] = useState<string | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const refCopied = copied && !copyFailed && copiedUsername === profile?.username;
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const [deletion, setDeletion] = useState<{
    confirmation: string;
    pending: boolean;
    error: string | null;
  } | null>(null);
  const deleteInputRef = useRef<HTMLInputElement>(null);

  async function handleAvatarUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (avatarInputRef.current) avatarInputRef.current.value = "";

    setWrite("avatar");
    setNotice(null);

    try {
      const compressed = await compressImage(file);
      const form = new FormData();
      form.append("file", compressed);

      const uploadRes = await fetch("/api/upload?bucket=avatars", {
        method: "POST",
        body: form,
      });

      if (!uploadRes.ok) {
        const data = await uploadRes.json().catch(() => ({}));
        throw new Error(data.error ?? "Could not upload profile picture. Try again.");
      }

      const { url } = await uploadRes.json();

      const patchRes = await fetch("/api/users/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ avatar_url: url }),
      });

      if (!patchRes.ok) {
        const data = await patchRes.json().catch(() => ({}));
        throw new Error(data.error ?? "Could not save profile picture. Try again.");
      }

      const data = await patchRes.json();
      setProfile((prev) => (prev ? { ...prev, avatar_url: data.avatar_url } : prev));
      router.refresh();
    } catch (err) {
      setNotice({ error: (err as Error).message });
    } finally {
      setWrite(null);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setWrite("save");
    setNotice(null);

    try {
      const res = await fetch("/api/users/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildProfileUpdatePayload({
          username,
          displayName,
          bio,
          heardAbout,
          link,
          country,
          githubUsername,
          teamUrl,
          isPublic,
          emailNotifications,
          emailMentionNotifications,
          emailDmNotifications,
          timezone,
        })),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        setNotice({ error: data?.error ?? "Could not save settings. Try again." });
        return;
      }

      setProfile((prev) => (prev ? { ...prev, ...data } : data));
      router.refresh();
      setUsername(data.username ?? "");
      setDisplayName(data.display_name ?? "");
      setBio(data.bio ?? "");
      setHeardAbout(data.heard_about ?? "");
      setLink(data.link ?? "");
      setCountry(data.country ?? "");
      setGithubUsername(data.github_username ?? "");
      setIsPublic(data.is_public);
      setTeamUrl(data.team_url ?? "");
      setTimezone(data.timezone ?? timezone);
      setNotice("saved");
      void captureConsentedPostHogEvent("profile_saved", { is_public: isPublic });
    } catch {
      setNotice({ error: "We could not save your changes. Check your connection and try again." });
    } finally {
      setWrite(null);
    }
  }

  async function handleClearTeam() {
    setWrite("clear-team");
    setNotice(null);
    try {
      const res = await fetch("/api/users/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ team_url: null }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setNotice({ error: data.error ?? "Could not clear team. Try again." });
        return;
      }
      const data = await res.json();
      setProfile((prev) => (prev ? { ...prev, ...data } : data));
      router.refresh();
      setTeamUrl("");
    } catch {
      setNotice({ error: "We could not clear your team. Check your connection and try again." });
    } finally {
      setWrite(null);
    }
  }

  if (!profile) {
    return <div className="px-[var(--app-page-padding-x)] py-6 text-sm text-muted">Unable to load profile.</div>;
  }

  return (
    <AlertDialog.Root open={deletion !== null} onOpenChange={(open) => {
      if (deletion?.pending) return;
      setDeletion(open ? { confirmation: "", pending: false, error: null } : null);
    }}>
      <header className="sticky top-0 z-10 flex h-14 flex-wrap items-center justify-between gap-3 border-b border-border bg-background px-[var(--app-page-padding-x)]">
        <h3 className="text-lg font-medium">Settings</h3>
        <Link
          href="/settings/import"
          className="text-sm font-semibold text-accent hover:underline"
        >
          Import Usage Data
        </Link>
      </header>

      <form
        onSubmit={handleSave}
        // "Settings saved." describes the fields as they were saved.
        onChange={() => setNotice((current) => current === "saved" ? null : current)}
        className="mx-auto min-w-0 w-full max-w-lg px-[var(--app-page-padding-x)] py-8">
        <div className="flex items-center gap-4 pb-6">
          <div className="relative">
            <Avatar
              src={profile.avatar_url}
              alt={profile.username ?? ""}
              fallback={displayName || username || "?"}
              size="lg"
            />
            <button
              type="button"
              onClick={() => avatarInputRef.current?.click()}
              disabled={write !== null}
              className="absolute -right-1 -bottom-1 flex size-8 items-center justify-center rounded-full border-2 border-background bg-subtle text-muted hover:bg-accent hover:text-accent-foreground disabled:opacity-60"
              aria-label="Upload profile picture"
            >
              {avatarUploading ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Camera size={14} />
              )}
            </button>
            <input
              ref={avatarInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif,.heic,.heif"
              onChange={handleAvatarUpload}
              className="hidden"
              aria-label="Choose profile picture"
            />
          </div>
          <div>
            <p className="font-medium">{profile.display_name ?? profile.username ?? "No username set"}</p>
            {profile.username && (
              <p className="text-sm text-muted">@{profile.username}</p>
            )}
          </div>
        </div>

        {/* ── Profile ── */}
        <fieldset disabled={locked} className="min-w-0 space-y-6 border-t border-border pt-6">
          <legend className="text-sm font-semibold uppercase tracking-widest text-muted">Profile</legend>

          <div>
            <label htmlFor="settings-username" className="mb-1 block text-xs font-semibold uppercase tracking-widest text-muted">
              Username
            </label>
            <Input
              id="settings-username"
              name="username"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="your_username"
              maxLength={20}
              pattern="^[a-zA-Z0-9_]{3,20}$"
            />
            <p className="mt-1 text-xs text-muted">3–20 characters: letters, numbers, and underscores.</p>
          </div>

          <div>
            <label htmlFor="settings-display-name" className="mb-1 block text-xs font-semibold uppercase tracking-widest text-muted">
              Display Name
            </label>
            <Input
              id="settings-display-name"
              name="display_name"
              autoComplete="name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
            />
          </div>

          <div>
            <label htmlFor="settings-bio" className="mb-1 block text-xs font-semibold uppercase tracking-widest text-muted">
              Bio
            </label>
            <Textarea
              id="settings-bio"
              name="bio"
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              maxLength={160}
              rows={2}
              className="min-h-0"
            />
            <p className="mt-1 text-xs text-muted">{bio.length}/160</p>
          </div>

          <div>
            <label htmlFor="settings-heard-about" className="mb-1 block text-xs font-semibold uppercase tracking-widest text-muted">
              How did you hear about us?
            </label>
            <Textarea
              id="settings-heard-about"
              name="heard_about"
              value={heardAbout}
              onChange={(e) => setHeardAbout(e.target.value)}
              placeholder="Friend, GitHub, X, newsletter, podcast..."
              maxLength={500}
              rows={3}
              className="min-h-0"
              aria-describedby="settings-heard-about-hint"
            />
            <div className="mt-1 flex items-center justify-between gap-3 text-xs text-muted">
              <p id="settings-heard-about-hint" className="text-pretty">
                Optional.
              </p>
              <span>{heardAbout.length}/500</span>
            </div>
          </div>

          <div>
            <label htmlFor="settings-country" className="mb-1 block text-xs font-semibold uppercase tracking-widest text-muted">
              Country
            </label>
            <CountryPicker
              id="settings-country"
              name="country"
              value={country}
              onChange={(value) => {
                setCountry(value);
                setNotice((current) => current === "saved" ? null : current);
              }}
            />
          </div>

          <div>
            <label htmlFor="settings-website" className="mb-1 block text-xs font-semibold uppercase tracking-widest text-muted">
              Website
            </label>
            <Input
              id="settings-website"
              name="url"
              type="url"
              autoComplete="url"
              value={link}
              onChange={(e) => setLink(e.target.value)}
              placeholder="https://example.com"
              maxLength={200}
            />
          </div>

          <div>
            <label htmlFor="settings-team-url" className="mb-1 block text-xs font-semibold uppercase tracking-widest text-muted">
              Team
            </label>
            <Input
              id="settings-team-url"
              disabled={!hydrated}
              name="team_url"
              type="url"
              autoComplete="off"
              value={teamUrl}
              onChange={(e) => setTeamUrl(e.target.value)}
              placeholder="https://anthropic.com"
              maxLength={200}
              aria-describedby="settings-team-url-hint"
            />
            <p id="settings-team-url-hint" className="mt-1 text-xs text-muted">
              Organization URL. Its logo appears next to your username across
              Straude.
            </p>
            {profile?.team_url && (
              <div className="mt-2 flex items-center gap-2 rounded border border-border bg-subtle px-3 py-2">
                <TeamBadge
                  url={profile.team_url}
                  faviconUrl={profile.team_favicon_url}
                  size="md"
                />
                <span className="flex-1 truncate font-[family-name:var(--font-mono)] text-xs text-muted">
                  {profile.team_url}
                </span>
                <button
                  type="button"
                  onClick={handleClearTeam}
                  disabled={write !== null}
                  aria-label="Clear team affiliation"
                  className="inline-flex items-center gap-1 rounded-sm px-2 py-1 text-xs text-muted hover:text-foreground disabled:opacity-50"
                >
                  <XIcon size={12} />
                  Clear
                </button>
              </div>
            )}
          </div>

          <div>
            <label htmlFor="settings-github" className="mb-1 block text-xs font-semibold uppercase tracking-widest text-muted">
              GitHub Username
            </label>
            <Input
              id="settings-github"
              name="github_username"
              value={githubUsername}
              onChange={(e) => setGithubUsername(e.target.value)}
            />
          </div>

          <div>
            <label htmlFor="settings-timezone" className="mb-1 block text-xs font-semibold uppercase tracking-widest text-muted">
              Timezone
            </label>
            <Input
              id="settings-timezone"
              name="timezone"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
            />
          </div>

          {profile.is_public && profile.username && (
            <div>
              <p className="mb-1 text-xs font-semibold uppercase tracking-widest text-muted">Referral Link</p>
              <div className="flex items-center gap-2">
                <code className="flex-1 overflow-x-auto rounded border border-border bg-subtle px-3 py-2 font-[family-name:var(--font-mono)] text-sm">
                  https://straude.com/join/{profile.username}
                </code>
                <button
                  type="button"
                  onClick={async () => {
                    const username = profile.username;
                    const success = await copyText(`https://straude.com/join/${username}`);
                    setCopyFailed(!success);
                    if (success) {
                      setCopiedUsername(username);
                      void captureConsentedPostHogEvent("referral_link_copied", { username });
                    }
                  }}
                  className="inline-flex items-center gap-1.5 border border-border px-3 py-2 text-sm font-semibold hover:bg-subtle"
                  style={{ borderRadius: 4 }}
                >
                  {refCopied ? <Check size={14} className="text-accent" /> : <Copy size={14} />}
                  {refCopied ? "Copied" : "Copy"}
                </button>
              </div>
              {copyFailed && <p role="alert" className="text-xs text-error">Select and copy the link above manually.</p>}
              <p className="mt-1 text-xs text-muted">
                Share this link to invite others.{crewCount > 0 ? ` ${crewCount} recruited so far.` : ""}
              </p>
            </div>
          )}
        </fieldset>

        {/* ── Notifications ── */}
        <fieldset disabled={locked} className="min-w-0 mt-8 space-y-4 border-t border-border pt-6">
          <legend className="text-sm font-semibold uppercase tracking-widest text-muted">Notifications</legend>

          <div className="space-y-1.5">
            <div className="flex items-center gap-3">
              <input
                type="checkbox"
                checked={emailNotifications}
                onChange={(e) => setEmailNotifications(e.target.checked)}
                id="email_notifications"
                className="accent-accent"
              />
              <label htmlFor="email_notifications" className="text-sm font-medium">
                Comment emails
              </label>
            </div>
            <p className="pl-7 text-xs text-muted">
              When someone comments on your posts.
            </p>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center gap-3">
              <input
                type="checkbox"
                checked={emailMentionNotifications}
                onChange={(e) => setEmailMentionNotifications(e.target.checked)}
                id="email_mention_notifications"
                className="accent-accent"
              />
              <label htmlFor="email_mention_notifications" className="text-sm font-medium">
                Mention emails
              </label>
            </div>
            <p className="pl-7 text-xs text-muted">
              When someone @mentions you in a post or comment.
            </p>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center gap-3">
              <input
                type="checkbox"
                checked={emailDmNotifications}
                onChange={(e) => setEmailDmNotifications(e.target.checked)}
                id="email_dm_notifications"
                className="accent-accent"
              />
              <label htmlFor="email_dm_notifications" className="text-sm font-medium">
                Direct message emails
              </label>
            </div>
            <p className="pl-7 text-xs text-muted">
              When someone sends you a direct message.
            </p>
          </div>
        </fieldset>

        {/* ── Privacy & Account ── */}
        <fieldset disabled={locked} className="min-w-0 mt-8 space-y-4 border-t border-border pt-6">
          <legend className="text-sm font-semibold uppercase tracking-widest text-muted">Privacy &amp; Account</legend>

          <div className="space-y-1.5">
            <div className="flex items-center gap-3">
              <input
                type="checkbox"
                checked={isPublic}
                onChange={(e) => setIsPublic(e.target.checked)}
                id="is_public"
                className="accent-accent"
              />
              <label htmlFor="is_public" className="text-sm font-medium">
                Public profile
              </label>
            </div>
            <p className="pl-7 text-xs text-muted">
              {isPublic
                ? "Your profile, posts, and stats are visible to everyone. You appear on the leaderboard."
                : "Only you and your followers see your activity. Approve new requests in Notifications and remove followers from your profile."}
            </p>
          </div>
        </fieldset>

        <div className="mt-8 space-y-4">
          {notice && notice !== "saved" && <p role="alert" className="text-sm text-error">{notice.error}</p>}
          {notice === "saved" && <p role="status" className="text-sm text-accent">Settings saved.</p>}

          <Button type="submit" disabled={write !== null} size="tall" className="w-full">
            {saving ? "Saving\u2026" : "Save changes"}
          </Button>

          <div className="border-t border-border pt-6">
            <button
              type="button"
              onClick={async () => {
                const supabase = createClient();
                await supabase.auth.signOut();
                router.push("/");
              }}
              className="flex items-center gap-2 text-sm text-muted hover:text-foreground"
            >
              <LogOut size={16} />
              Log out
            </button>
          </div>
        </div>

        {/* ── Delete Account ── */}
        <fieldset className="min-w-0 mt-12 space-y-4">
          <legend className="text-2xl font-semibold text-error">Delete account</legend>
          <hr className="border-error/30" />

          <p className="text-sm">
            Once you delete your account, all of your data&mdash;usage logs, posts, comments, and profile&mdash;will be permanently removed. This cannot be undone.
          </p>

          <AlertDialog.Trigger
            type="button"
            className="rounded-[4px] border border-error/30 px-5 py-2.5 text-sm font-semibold text-error transition-colors hover:bg-error/10"
          >
            Delete account
          </AlertDialog.Trigger>
        </fieldset>
      </form>

      <AlertDialog.Portal>
        <DeleteAccountDialog
          username={profile.username ?? ""}
          confirmValue={deletion?.confirmation ?? ""}
          onConfirmChange={(confirmation) => setDeletion((current) => current && { ...current, confirmation })}
          deleting={deletion?.pending ?? false}
          error={deletion?.error ?? null}
          inputRef={deleteInputRef}
          onClose={() => setDeletion(null)}
          onDelete={async () => {
            const settle = (pending: boolean, error: string | null) =>
              setDeletion((current) => current && { ...current, pending, error });
            settle(true, null);

            try {
              const res = await fetch("/api/users/me", {
                method: "DELETE",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ username: profile.username ?? null }),
              });
              if (!res.ok) {
                const data = await res.json().catch(() => ({}));
                settle(false, data.error ?? "Could not delete your account. Try again.");
                return;
              }
              await createClient().auth.signOut();
              // Stay pending until the landing page replaces this one.
              router.push("/");
            } catch {
              settle(false, "Could not confirm deletion. Check your connection and try again.");
            }
          }}
        />
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

function DeleteAccountDialog({
  username,
  confirmValue,
  onConfirmChange,
  deleting,
  error,
  inputRef,
  onClose,
  onDelete,
}: {
  username: string;
  confirmValue: string;
  onConfirmChange: (value: string) => void;
  deleting: boolean;
  error: string | null;
  inputRef: React.RefObject<HTMLInputElement | null>;
  onClose: () => void;
  onDelete: () => void;
}) {
  const confirmSentence = `${username ? `I, ${username},` : "I"} wish to delete my Straude account. I understand this cannot be undone.`;
  const canDelete = confirmValue === confirmSentence;

  return (
    <>
      <AlertDialog.Backdrop className="fixed inset-0 z-40 bg-foreground/50" onClick={() => { if (!deleting) onClose(); }} />
      <AlertDialog.Popup
        initialFocus={inputRef}
        className="fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[8px] border border-border bg-background shadow-xl"
      >
        <div className="border-b border-border px-5 py-4">
          <AlertDialog.Title className="text-lg font-semibold text-error">
            Delete your account?
          </AlertDialog.Title>
        </div>

        <div className="space-y-4 px-5 py-5">
          <AlertDialog.Description className="text-sm text-muted">
            This will permanently delete your account and all associated data including usage logs, posts, comments, followers, and your profile. <strong className="text-foreground">This action cannot be undone.</strong>
          </AlertDialog.Description>

          <div>
            <label htmlFor="delete-confirm-input" className="mb-1.5 block text-sm">
              Type this sentence to confirm:
            </label>
            <p className="mb-2 select-all rounded border border-border bg-subtle px-3 py-2 font-[family-name:var(--font-mono)] text-xs text-foreground">
              {confirmSentence}
            </p>
            <Input
              ref={inputRef}
              id="delete-confirm-input"
              value={confirmValue}
              onChange={(e) => onConfirmChange(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              disabled={deleting}
            />
          </div>

          {error && <p role="alert" className="text-sm text-error">{error}</p>}
        </div>

        <div className="flex items-center justify-end gap-3 border-t border-border px-5 py-4">
          <button
            type="button"
            onClick={onClose}
            disabled={deleting}
            className="rounded-[4px] border border-border px-4 py-2 text-sm font-semibold transition-colors hover:bg-subtle disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onDelete}
            disabled={!canDelete || deleting}
            className="rounded-[4px] bg-error px-4 py-2 text-sm font-semibold text-white transition-[filter,opacity] hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {deleting ? "Deleting\u2026" : "Delete account"}
          </button>
        </div>
      </AlertDialog.Popup>
    </>
  );
}
