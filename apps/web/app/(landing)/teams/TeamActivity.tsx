import { useState } from "react";
import { BoltIcon } from "@/components/landing/icons";
import { Avatar } from "@/components/ui/Avatar";
import { Icon } from "./Icon";
import type { Week } from "./demo-report";

const posts = {
  current: [
    { id: "mina", name: "Mina Park", day: "Fri", kudos: 5, body: "I ask Codex for a failing test before a fix. It caught a double charge on retries." },
    { id: "jules", name: "Jules Cole", day: "Thu", kudos: 3, body: "I give Claude Code the rollback plan first. It flagged a migration we couldn’t undo." },
  ],
  previous: [
    { id: "priya", name: "Priya Rao", day: "Fri", kudos: 4, body: "I had Claude Code trace one slow request before editing. We only needed to change one query." },
    { id: "leo", name: "Leo Silva", day: "Tue", kudos: 2, body: "I ask Codex to review just the diff for missing permissions. It spotted an unguarded export." },
  ],
};

export function useTeamActivity(week: Week) {
  const [kudos, setKudos] = useState<string[]>([]);
  const [tried, setTried] = useState<string[]>([]);
  const tips = posts[week].map(post => ({
    ...post,
    cheered: kudos.includes(post.id),
    didTry: tried.includes(post.id),
    kudos: post.kudos + Number(kudos.includes(post.id)),
  }));

  function toggle(ids: string[], id: string) {
    return ids.includes(id) ? ids.filter(item => item !== id) : [...ids, id];
  }

  return {
    tips,
    streak: week === "current" ? 4 : 3,
    participants: (week === "current" ? 4 : 3) + Number(tips.some(tip => tip.didTry)),
    totalKudos: tips.reduce((sum, tip) => sum + tip.kudos, 0),
    cheer: (id: string) => setKudos(ids => toggle(ids, id)),
    tryTip: (id: string) => setTried(ids => toggle(ids, id)),
  };
}

export type Activity = ReturnType<typeof useTeamActivity>;

export function TeamActivity({ activity }: { activity: Activity }) {
  const { tips, streak, participants } = activity;
  const complete = participants === 5;

  return (
    <section aria-labelledby="activity-heading" className="rounded-xl border border-muted/20 bg-background p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="activity-heading" className="font-semibold tracking-tight sm:text-lg">Team activity</h3>
        <span className="flex items-center gap-1.5 text-sm font-medium" title="Consecutive weeks sharing a tip">
          <Icon name="fire" className="size-4 text-accent" /> {streak}-week tip streak
        </span>
      </div>
      <div className={`mt-3 rounded-lg px-4 py-3 transition-colors sm:mt-4 sm:py-3.5 ${complete ? "bg-highlight-row" : "bg-subtle"}`}>
        <div className="flex items-center justify-between gap-2 text-sm font-semibold" role="status">
          <span className="flex items-center gap-2">
            <Icon name={complete ? "check" : "flag"} className="size-4 text-accent" />
            {complete ? "Challenge complete!" : "Weekly challenge"}
          </span>
          <span className="font-mono tabular-nums">{participants}/5</span>
        </div>
        <p className="mt-1 text-sm">{complete ? "Five teammates tried a shared tip." : "Get five teammates to try a tip from the feed."}</p>
        <div className="mt-3 flex gap-1" aria-hidden="true">
          {[1, 2, 3, 4, 5].map(n => (
            <span key={n} className={`h-1.5 flex-1 rounded-full transition-colors ${n <= participants ? "bg-accent" : "bg-muted/25"}`} />
          ))}
        </div>
      </div>
      <ul className="divide-y divide-muted/20">
        {tips.map(post => (
          <li className="flex gap-3 py-4 last:pb-0" key={post.id}>
            <Avatar src={`/images/teams/${post.id}.webp`} size="sm" fallback={post.name} alt="" />
            <div className="flex-1 text-sm">
              <div className="flex items-center justify-between gap-2">
                <strong className="font-semibold">{post.name}</strong>
                <span className="text-xs text-muted">{post.day}</span>
              </div>
              <p className="mt-1 leading-relaxed text-foreground/85">{post.body}</p>
              <div className="mt-1 flex flex-wrap gap-x-5">
                <button type="button" aria-pressed={post.cheered} aria-label={`${post.kudos} kudos for ${post.name}`}
                  onClick={() => activity.cheer(post.id)}
                  className="group -ml-2 flex min-h-9 items-center gap-1.5 rounded-md px-2 text-sm font-medium transition-colors hover:bg-hover focus-visible:outline-accent aria-pressed:bg-highlight-row">
                  <span className="text-accent transition-transform group-active:scale-125">
                    <BoltIcon className={`size-4 stroke-current stroke-2 ${post.cheered ? "fill-current" : "fill-none"}`} />
                  </span>
                  {post.kudos} kudos
                </button>
                <button type="button" aria-pressed={post.didTry} aria-label={`I tried this tip from ${post.name}`}
                  onClick={() => activity.tryTip(post.id)}
                  className="-ml-2 flex min-h-9 items-center gap-1.5 rounded-md px-2 text-sm font-medium transition-colors hover:bg-hover focus-visible:outline-accent aria-pressed:bg-highlight-row">
                  <Icon name={post.didTry ? "check" : "plus"} className={post.didTry ? "size-4 text-accent" : "size-4"} />
                  I tried this
                </button>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
