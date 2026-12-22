/**
 * Lightweight terminal spinner with rotating messages.
 * Inspired by the Claude Code loading sequence — fun, varied messages
 * that make the wait feel intentional rather than broken.
 */

const SCAN_MESSAGES = [
  "Scanning session logs",
  "Crunching tokens",
  "Tallying the damage",
  "Reading the meter",
  "Counting cache hits",
  "Parsing model breakdowns",
  "Summing it all up",
];

const SYNC_MESSAGES = [
  "Syncing to Straude",
  "Updating your stats",
  "Checking the leaderboard",
  "Calculating your streak",
  "Phoning it in",
];

const FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"] as const;

const activeSpinners = new Set<Spinner>();

function restoreCursor(): void {
  process.stderr.write("\r\x1B[2K\x1B[?25h");
}

export function pauseActiveSpinners(): () => void {
  const paused = [...activeSpinners];
  for (const spinner of paused) spinner.pause();
  return () => {
    for (const spinner of paused) spinner.resume();
  };
}

export class Spinner {
  private paused = false;
  private messages: string[];
  private interval: ReturnType<typeof setInterval> | null = null;
  private messageInterval: ReturnType<typeof setInterval> | null = null;
  private frameIndex = 0;
  private messageIndex = 0;
  private currentMessage: string;

  constructor(phase: "scan" | "sync") {
    this.messages = phase === "scan" ? SCAN_MESSAGES : SYNC_MESSAGES;
    this.currentMessage = this.messages[0]!;
  }

  start(): void {
    if (!process.stderr.isTTY || activeSpinners.has(this)) return;
    if (!activeSpinners.size) process.once("exit", restoreCursor);
    activeSpinners.add(this);
    this.paused = false;

    process.stderr.write("\x1B[?25l"); // hide cursor

    this.interval = setInterval(() => {
      this.frameIndex = (this.frameIndex + 1) % FRAMES.length;
      this.render();
    }, 80);

    this.messageInterval = setInterval(() => {
      this.messageIndex = (this.messageIndex + 1) % this.messages.length;
      this.currentMessage = this.messages[this.messageIndex]!;
    }, 2500);

    this.render();
  }

  resume(): void {
    if (this.paused) this.start();
  }

  pause(): void {
    if (!activeSpinners.delete(this)) return;
    this.paused = true;
    if (!activeSpinners.size) process.off("exit", restoreCursor);
    if (this.interval) clearInterval(this.interval);
    if (this.messageInterval) clearInterval(this.messageInterval);
    this.interval = null;
    this.messageInterval = null;

    restoreCursor();
  }

  stop(finalMessage?: string): void {
    this.pause();
    this.paused = false;
    if (process.stderr.isTTY && finalMessage) process.stderr.write(`${finalMessage}\n`);
  }

  private render(): void {
    const frame = FRAMES[this.frameIndex]!;
    process.stderr.write(`\r\x1B[2K\x1B[90m${frame} ${this.currentMessage}…\x1B[0m`);
  }
}
