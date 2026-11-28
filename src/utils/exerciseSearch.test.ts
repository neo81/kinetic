import { describe, it, expect } from 'vitest';
import { matchesExercise } from './exerciseSearch';

describe('catalog lookup', () => {
  it('finds accented names and names with connecting words', () => {
    expect(matchesExercise('biceps polea', 'Curl de bíceps en polea')).toBe(true);
    expect(matchesExercise('remo pecho apoyado', 'Remo con pecho apoyado')).toBe(true);
  });
  it('recognizes joined spellings and explicit aliases', () => {
    expect(matchesExercise('pullover', 'Pull Over')).toBe(true);
    expect(matchesExercise('mariposa', 'Pec Deck', 'Mariposa')).toBe(true);
    expect(matchesExercise('remo barra', 'Remo en polea')).toBe(false);
  });
});
