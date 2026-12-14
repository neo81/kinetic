export function externalVolume(set: { reps?: number | null; weight?: number | null; load_type?: string | null; duration_minutes?: number | null; duration_seconds?: number | null }) {
  if (set.load_type === 'bodyweight' || Number(set.duration_minutes) > 0 || Number(set.duration_seconds) > 0) return 0;
  return Math.max(0, Number(set.reps ?? 0)) * Math.max(0, Number(set.weight ?? 0));
}

export const percentageChange = (current: number, previous: number) =>
  previous > 0 ? (current - previous) / previous * 100 : null;

export function chartPositions(dates: string[], sequential = false) {
  const times = dates.map(Date.parse);
  const span = times[times.length - 1] - times[0];
  return times.map((time, i) => !sequential && span > 0 && Number.isFinite(time)
    ? (time - times[0]) / span : times.length > 1 ? i / (times.length - 1) : 0.5);
}
