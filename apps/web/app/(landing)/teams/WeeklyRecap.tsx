import { useEffect, useRef, useState } from "react";
import { Dialog } from "@base-ui-components/react/dialog";
import { Button, buttonStyles } from "@/components/ui/Button";
import type { WorkspaceReport } from "@/lib/workspace-report";
import { Icon } from "./Icon";
import type { Activity } from "./TeamActivity";
import { weeks, type Week } from "./demo-report";

type Props = { week: Week; report: WorkspaceReport; activity: Activity };

// The preview and download are the same local canvas. There is no public recap URL.
function RecapCard({ week, report, activity }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [png, setPng] = useState<string>();
  const [failed, setFailed] = useState(false);
  const range = `${weeks[week]}, 2026`;
  const people = `${report.contributors[week]}/${report.coverage.active_members}`;
  const { streak, participants, totalKudos } = activity;
  const challenge = participants === 5 ? "Goal met! 5 teammates tried a tip." : `${participants} teammates tried a tip. Our goal is 5.`;

  useEffect(() => {
    const element = canvas.current!;
    const art = new Image();
    art.src = "/images/teams/ridge.webp";
    let cancelled = false;
    async function draw() {
      await Promise.all([document.fonts.ready, art.decode()]);
      if (cancelled) return;
      const ctx = element.getContext("2d")!;
      const style = getComputedStyle(element);
      const mono = style.getPropertyValue("--font-mono");
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, 1200, 960);
      ctx.drawImage(art, 0, 516, 1200, 444);
      ctx.fillStyle = style.getPropertyValue("--landing-surface");
      ctx.font = `700 32px ${mono}`;
      ctx.fillText("STRAUDE / TEAMS", 64, 84);
      ctx.textAlign = "right";
      ctx.fillText(`DEMO · ${range}`, 1136, 84);
      ctx.textAlign = "left";
      ctx.font = `700 88px ${style.fontFamily}`;
      ctx.fillText(report.workspace.name, 60, 212);
      ctx.font = `700 80px ${mono}`;
      ctx.fillText(people, 64, 347);
      ctx.fillText(`${streak} wk`, 510, 347);
      ctx.fillText(String(totalKudos), 945, 347);
      ctx.font = `500 36px ${style.fontFamily}`;
      ctx.fillText("Contributors", 64, 403);
      ctx.fillText("Tip streak", 510, 403);
      ctx.fillText("Kudos", 945, 403);
      ctx.fillStyle = style.getPropertyValue("--app-accent");
      ctx.fillRect(64, 470, 80, 8);
      ctx.font = `600 38px ${style.fontFamily}`;
      ctx.fillStyle = style.getPropertyValue("--landing-surface");
      ctx.fillText(challenge, 64, 546);
      setPng(element.toDataURL("image/png"));
    }
    void draw().catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [challenge, people, range, report, streak, totalKudos]);

  return (
    <>
      <Dialog.Description className={failed ? "text-sm" : "sr-only"}>
        {report.workspace.name} demo, {range}. {people} contributors. {streak}-week tip streak. {totalKudos} kudos. {challenge}
      </Dialog.Description>
      {failed ? (
        <p className="mt-3 text-sm text-error" role="alert">Couldn’t create the image. Copy the recap above or reopen it to retry.</p>
      ) : (
        <canvas ref={canvas} width="1200" height="960" aria-hidden="true" className="w-full rounded-lg border border-muted/20 bg-subtle" />
      )}
      {!failed && !png && <p role="status" className="mt-4 py-3 text-center text-sm">Preparing recap…</p>}
      {png && (
        <a className={buttonStyles({ className: "mt-4 w-full gap-2", size: "tall" })}
          href={png} download={`straude-demo-${week === "current" ? report.period.start : report.period.previous_start}.png`}>
          <Icon name="download" /> Download recap PNG
        </a>
      )}
    </>
  );
}

export function WeeklyRecap(props: Props) {
  return (
    <Dialog.Root>
      <Dialog.Trigger render={<Button variant="secondary" className="gap-2" />}>
        <Icon name="recap" /> <span className="first-letter:uppercase"><span className="hidden sm:inline">Weekly </span>recap</span>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-overlay" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 z-50 max-h-[90dvh] w-[calc(100%-2rem)] max-w-lg -translate-1/2 overflow-y-auto rounded-xl bg-background p-5 shadow-xl">
          <div className="mb-4 flex items-center justify-between">
            <Dialog.Title className="text-xl font-semibold">Weekly recap</Dialog.Title>
            <Dialog.Close render={<Button variant="ghost" size="sm" aria-label="Close recap" />}>
              <Icon name="close" className="size-5" />
            </Dialog.Close>
          </div>
          <RecapCard {...props} />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
