import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../i18n/LanguageContext';
import { ExerciseEditorView } from './ExerciseEditorView';

vi.mock('../components/layout/PageShell', () => ({
  PageShell: ({ children }: { children: React.ReactNode }) => children,
}));

afterEach(() => vi.unstubAllGlobals());

it('editing the first stored set does not change other weights, reps or targets', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div');
  const root = createRoot(container);
  try {
    await act(async () => root.render(
      <LanguageProvider>
        <ExerciseEditorView
          setView={vi.fn()} onBack={vi.fn()} onSave={vi.fn()}
          exercise={{
            id: 'test', name: 'Press', muscleGroup: 'Pectorales', measureUnit: 'kg',
            sets: [20, 30, 40].map((weight, index) => ({ weight, reps: 12 - index, setNumber: index + 1 })),
          }}
        />
      </LanguageProvider>,
    ));
    const inputs = (placeholder: string) =>
      Array.from(container.querySelectorAll<HTMLInputElement>('input[placeholder="' + placeholder + '"]'));
    const change = (input: HTMLInputElement, value: string) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    await act(async () => change(inputs('kg')[0], '22'));
    await act(async () => change(inputs('reps')[0], '8'));
    expect(inputs('kg').map(input => input.value)).toEqual(['22', '30', '40']);
    expect(inputs('reps').map(input => input.value)).toEqual(['8', '11', '10']);
    const failure = Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'Fallo');
    await act(async () => failure!.click());
    expect(inputs('reps').map(input => input.value)).toEqual(['11', '10']);
  } finally {
    await act(async () => root.unmount());
  }
});
