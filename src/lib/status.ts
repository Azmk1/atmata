import type { ClickerStatus } from "./types";

export function statusLabel(status: ClickerStatus): string {
  switch (status.state) {
    case "idle":
      return "Idle";
    case "running":
      return "Running";
    case "stopping":
      return "Stopping…";
    case "finished":
      return "Finished";
    case "stopped":
      return "Stopped";
    case "error":
      return "Error";
  }
}
