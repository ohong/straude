"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Icon } from "./Icon";

const proposal = `Can we try Straude Teams for two weeks? We’ll use a free, private workspace to see how widely we use Claude Code and Codex. Each of us can opt in by connecting a work-only source. That shares usage from every supported tool on it. Prompts, code and existing personal history stay out of the workspace.

After each full week, let’s check the data together and share one workflow that saved time. We’ll compare the time we saved with our real seat costs before we decide what to renew. We won’t rank teammates by usage.

Try the example at https://straude.com/teams`;

export function PilotProposal() {
  const [status, setStatus] = useState<"idle" | "copying" | "copied" | "failed">("idle");

  async function copy() {
    setStatus("copying");
    try {
      await navigator.clipboard.writeText(proposal);
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  }

  return (
    <div className="rounded-lg border border-muted/25 bg-subtle p-5">
      <h3 className="font-semibold">Pitch the pilot to your team</h3>
      <p className="mt-3 whitespace-pre-line text-sm leading-relaxed select-all">{proposal}</p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button variant="secondary" onClick={copy} disabled={status === "copying"} className="gap-2">
          <Icon name="copy" /> Copy pilot proposal
        </Button>
        <span role="status" className="text-sm">{status === "copied" && "Copied"}</span>
      </div>
      {status === "failed" && (
        <p role="alert" className="mt-2 text-sm text-error">Couldn’t copy the proposal. Select the text above and copy it manually.</p>
      )}
    </div>
  );
}
