/**
 * Formats server uptime in seconds into a human-readable days and hours string.
 * e.g. 90000 -> "1d 1h", 3600 -> "0d 1h", 0 -> "0d 0h"
 */
export function formatUptime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds || 0));
  const days = Math.floor(s / 86400);
  const hours = Math.floor((s % 86400) / 3600);
  return `${days}d ${hours}h`;
}
