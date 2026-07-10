export function parseIsoDuration(duration: string): number {
  const match = duration.match(
    /P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?/,
  );

  if (!match) return 0;

  const [, years, months, weeks, days, hours, minutes, seconds] = match.map(
    (v) => Number(v ?? 0),
  );

  return (
    years * 365 * 86400 +
    months * 30 * 86400 +
    weeks * 7 * 86400 +
    days * 86400 +
    hours * 3600 +
    minutes * 60 +
    seconds
  );
}

export function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;

  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function daysSince(dateIso: string): number {
  const published = new Date(dateIso).getTime();
  const now = Date.now();
  return Math.max(1, (now - published) / (1000 * 60 * 60 * 24));
}

export function hoursSince(dateIso: string): number {
  const published = new Date(dateIso).getTime();
  const now = Date.now();
  return Math.max(1, (now - published) / (1000 * 60 * 60));
}

export function viewsPerDay(views: number, publishedAt: string): number {
  return views / daysSince(publishedAt);
}

export function viewsPerHour(views: number, publishedAt: string): number {
  return views / hoursSince(publishedAt);
}

export function engagementRate(
  likes: number,
  comments: number,
  views: number,
): number {
  if (views <= 0) return 0;
  return ((likes + comments) / views) * 100;
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1]! + sorted[mid]!) / 2
    : sorted[mid]!;
}
