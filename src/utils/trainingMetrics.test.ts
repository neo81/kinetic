import { describe, expect, it } from 'vitest';
import { chartPositions, externalVolume, percentageChange } from './trainingMetrics';
import { formatSessionVolume } from './formatting';

describe('training metrics', () => {
  it('counts external resistance only', () => {
    expect(3 * externalVolume({ reps: 10, weight: 60 }) + externalVolume({ reps: 30, weight: 80, load_type: 'bodyweight' })).toBe(1800);
    expect(externalVolume({ reps: 10, weight: 45, duration_seconds: 45 })).toBe(0);
    expect(formatSessionVolume(0, 1 + 45 / 60)).toBe('1m 45s');
  });
  it('does not invent a percentage without a baseline', () => {
    expect([percentageChange(120, 100), percentageChange(0, 100), percentageChange(120, 0)]).toEqual([20, -100, null]);
  });
  it('distinguishes date and set axes', () => {
    const dates = ['2026-12-01', '2026-12-02', '2026-12-25'];
    expect(chartPositions(dates)).toEqual([0, 1 / 24, 1]);
    expect(chartPositions(dates, true)).toEqual([0, 0.5, 1]);
  });
});
