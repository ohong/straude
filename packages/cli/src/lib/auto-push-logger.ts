import {
  closeSync,
  fstatSync,
  openSync,
  readSync,
} from "node:fs";
import { AUTO_PUSH_LOG_FILE } from "../config.js";

const MAX_TAIL_READ_BYTES = 256 * 1024;

export function readLog(lines: number = 50): string[] {
  if (!Number.isInteger(lines) || lines <= 0) return [];

  let fd: number | undefined;
  try {
    fd = openSync(AUTO_PUSH_LOG_FILE, "r");
    const size = fstatSync(fd).size;
    const limit = Math.min(size, MAX_TAIL_READ_BYTES);
    // Most 50-line tails fit in one page. Retry at the original cap for long or blank lines.
    for (let bytes = Math.min(limit, 4096); ; bytes = limit) {
      const buffer = Buffer.allocUnsafe(bytes);
      const read = readSync(fd, buffer, 0, bytes, size - bytes);
      let content = buffer.toString("utf8", 0, read);
      if (size > bytes) {
        const firstNewline = content.indexOf("\n");
        content = firstNewline === -1 ? "" : content.slice(firstNewline + 1);
      }
      const tail = content.split("\n").filter(Boolean);
      if (bytes === limit || tail.length >= lines) return tail.slice(-lines);
    }
  } catch {
    return [];
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // Reading logs is best-effort.
      }
    }
  }
}
