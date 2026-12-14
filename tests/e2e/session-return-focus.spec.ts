import { expect, test, type Page } from '@playwright/test';

test.use({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true });

async function openSession(page: Page, legacy = false, profileDelay = 0, bodyweight = false) {
  let profiles = 0;
  const userId = '00000000-0000-4000-8000-000000000002';
  const makeExercise = (id: string, name: string, position: number, dayId = 'day-1') => ({
    id,
    routine_day_id: dayId,
    exercise_id: id,
    position,
    measure_unit: id === 'entry-5' ? 'sec' : 'kg',
    load_type: bodyweight && id === 'entry-4' ? 'bodyweight' : 'external',
    notes: null,
    rest_seconds: null,
    exercises: { id, name, name_en: name, muscle_groups: { code: 'pectorales', name: 'Pectorales' } },
    exercise_sets: [1, 2].map(setNumber => ({
      set_number: setNumber, reps: 10, weight: 20,
      duration_minutes: null, duration_seconds: id === 'entry-5' ? 30 : null, target_type: 'fixed_reps',
    })),
  });
  const routine = {
    id: 'routine-focus',
    user_id: userId,
    name: 'Rutina de prueba',
    notes: null,
    is_active: true,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
    routine_days: [{
      id: 'day-1', routine_id: 'routine-focus', day_type: 'weekday', day_number: 1,
      title: 'Dia de prueba', position: 1, created_at: '2026-11-01T00:00:00Z',
      routine_day_exercises: [
        makeExercise('entry-1', 'Salteado', 1),
        makeExercise('entry-2', 'Completo', 2),
        makeExercise('entry-3', 'Pendiente anterior', 3),
        makeExercise('entry-4', bodyweight ? 'Fondos en paralelas con inclinación hacia adelante' : 'Objetivo en curso', 4),
        makeExercise('entry-5', 'Pendiente posterior', 5),
      ],
    }, {
      id: 'day-2', routine_id: 'routine-focus', day_type: 'weekday', day_number: 2,
      title: 'Otro dia', position: 2, created_at: '2026-11-01T00:00:00Z',
      routine_day_exercises: [makeExercise('entry-6', 'Siguiente ejercicio', 1, 'day-2')],
    }],
  };

  await page.route('**/*.supabase.co/**', async route => {
    const url = new URL(route.request().url());
    const table = url.pathname.split('/').at(-1);
    let body: unknown = [];
    if (table === 'end-session') return route.fulfill({ status: 400, json: { error: 'simulated offline' } });
    if (table === 'user') body = { id: userId };
    if (table === 'profiles') {
      profiles++;
      if (profileDelay) await new Promise(resolve => setTimeout(resolve, profileDelay));
    }
    if (table === 'profiles') body = { id: userId, full_name: 'Prueba', unit_system: 'kg', height_cm: null, body_weight_kg: null };
    if (table === 'user_preferences') body = { user_id: userId, theme: 'dark', language: 'es' };
    if (table === 'routines') body = [routine];
    if (table === 'routine_sessions' && url.searchParams.has('id')) {
      body = { id: 'session-focus', routine_id: routine.id, status: 'in_progress' };
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });

  await page.addInitScript(({ userId, legacy }) => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const token = `${btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${btoa(JSON.stringify({ sub: userId, exp, role: 'authenticated' }))}.fixture`;
    localStorage.setItem('sb-inbfezuypeneqjjusuug-auth-token', JSON.stringify({
      access_token: token, refresh_token: 'fixture', expires_at: exp, expires_in: 3600, token_type: 'bearer',
      user: { id: userId, aud: 'authenticated', role: 'authenticated', email: 'fixture@example.invalid', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' },
    }));
    const capturedSet = { captured: true, actualReps: 10, actualWeight: 20, actualDurationMinutes: null, actualDurationSeconds: null };
    if (!localStorage.getItem('kinetic.activeSession:00000000-0000-4000-8000-000000000002')) {
      localStorage.setItem(legacy ? 'kinetic.activeSession' : 'kinetic.activeSession:' + userId, JSON.stringify({
        id: 'session-focus', routineId: 'routine-focus', routineName: 'Rutina de prueba',
        routineDayIds: ['day-1', 'day-2'], activeRoutineDayId: 'day-1', startTimeMs: Date.now(),
        completedExercises: ['entry-2'], skippedExercises: ['entry-1'], completedDayIds: [],
        performanceData: { 'entry-2': { 1: capturedSet, 2: capturedSet }, 'entry-4': { 1: capturedSet } },
      }));
    }
  }, { userId, legacy });

  const start = Date.now();
  await page.goto('/');
  await expect(page.getByRole('button', { name: /Entrenamiento activo/ })).toBeVisible();
  await expect(page.locator('.fixed.inset-0.z-\\[200\\]')).toHaveCount(0);
  if (profileDelay) {
    console.log({ startupMs: Date.now() - start, profiles });
    expect(profiles).toBe(1);
  }
  await page.getByRole('button', { name: /Entrenamiento activo/ }).click();
}

test('stacked notices leave the last set and workout controls accessible', async ({ page }) => {
  await openSession(page);
  const last = page.getByRole('heading', { name: 'Pendiente posterior' }).locator('../../../..').getByRole('button', { name: /Serie 2/i });
  await expect(last).toBeVisible();
  await page.locator('.app-notices').evaluate(stack => {
    for (const height of [52, 48, 104]) {
      const sample = document.createElement('div');
      sample.style.height = height + 'px';
      stack.appendChild(sample);
    }
  });
  for (const [width, height] of [[360, 640], [393, 852]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }));
    const box = async (selector: string) => page.locator(selector).first().evaluate(el => {
      const { top, bottom } = el.getBoundingClientRect();
      return { top, bottom };
    });
    const stack = await box('.app-notices');
    const finish = await box('[aria-label="Finalizar entrenamiento"]');
    expect(stack.top).toBeGreaterThanOrEqual((await box('header.fixed')).bottom);
    expect(stack.bottom).toBeLessThan(finish.top);
    expect(finish.bottom).toBeLessThan((await box('nav.liquid-glass-bottom-nav')).top);
    await last.click({ trial: true, timeout: 2500 });
  }
});

test('set editor contains focus and Escape returns to the same set', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openSession(page);
  const card = page.getByRole('heading', { name: 'Objetivo en curso' }).locator('../../../..');
  const set = card.getByRole('button', { name: /Serie 2/i });
  await set.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Cerrar' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(set).toBeFocused();
});

test('workout card fits phone widths with large text and both themes', async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openSession(page, false, 0, true);
  const heading = page.getByRole('heading', { name: /Fondos en paralelas/ });
  const card = heading.locator('../../../..');
  await expect(heading).toBeVisible();
  for (const width of [360, 393]) {
    await page.setViewportSize({ width, height: width === 360 ? 640 : 852 });
    for (const theme of ['light', 'dark']) {
      await page.evaluate(theme => {
        document.documentElement.dataset.theme = theme;
        document.documentElement.style.fontSize = '112.5%';
      }, theme);
      await page.evaluate(() => document.fonts.ready);
      await card.getByRole('button', { name: /Serie 2/i }).evaluate(el => el.scrollIntoView({ block: 'end', behavior: 'instant' }));
      const finish = await page.getByRole('button', { name: 'Finalizar entrenamiento', exact: true }).boundingBox();
      expect(finish!.x + finish!.width).toBeLessThanOrEqual(width - 12);
      await card.getByRole('button', { name: /Serie 2/i }).click({ trial: true });
      for (const el of [heading, card.getByRole('button', { name: /Serie 1/i }), card.getByRole('button', { name: /Serie 2/i })]) {
        expect(await el.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
      }
      await page.screenshot({ path: testInfo.outputPath(theme + width + '.png'), animations: 'disabled', scale: 'css' });
    }
  }
});

test('startup measurement without history', async ({ page }) => {
  const images: string[] = [];
  page.on('request', request => {
    if (/body-(front|back)\.webp/.test(request.url())) images.push(request.url());
  });
  await openSession(page, false, 800);
  expect(images).toEqual([]);
});

test('a cached workout resumes with captured sets before remote data arrives', async ({ page }) => {
  await openSession(page);
  const target = page.getByRole('heading', { name: 'Objetivo en curso' });
  await expect(target).toBeVisible();
  let unblock!: () => void;
  const blocked = new Promise<void>(resolve => { unblock = resolve; });
  await page.route('**/*.supabase.co/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/routine_sessions') && url.searchParams.has('id')) {
      return route.fulfill({ status: 400, json: { message: 'offline' } });
    }
    if (/\/(profiles|routines)$/.test(url.pathname)) await blocked;
    return route.fallback();
  });
  try {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(target).toBeVisible({ timeout: 3000 });
    await expect.poll(async () => (await target.boundingBox())?.y ?? 1000).toBeLessThan(360);
    const snapshot = await page.evaluate(() => JSON.parse(localStorage.getItem('kinetic.activeSession:00000000-0000-4000-8000-000000000002')!));
    expect(snapshot.performanceData['entry-4'][1].actualWeight).toBe(20);
  } finally {
    unblock();
  }
});

test('foreground preserves an open set and leaving the workout disables automatic return', async ({ page }) => {
  await openSession(page);
  const card = page.getByRole('heading', { name: 'Pendiente posterior' }).locator('../../../..');
  await card.getByRole('button', { name: /Serie 1/i }).click();
  const time = page.getByPlaceholder('30', { exact: true });
  await time.fill('42');
  await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(time).toHaveValue('42');
  await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await page.getByRole('navigation').getByRole('button', { name: 'Panel', exact: true }).click();
  const shortcut = page.getByRole('button', { name: /Entrenamiento activo/ });
  await expect(shortcut).toBeVisible();
  await page.reload();
  await expect(shortcut).toBeVisible();
  await expect(card).toHaveCount(0);
});

test('active-session shortcut opens the exercise in progress, not skipped or completed exercises', async ({ page }) => {
  await openSession(page, true);
  expect(await page.evaluate(() => localStorage.getItem('kinetic.activeSession'))).toBeNull();
  const target = page.getByRole('heading', { name: 'Objetivo en curso' });
  await expect(target).toBeVisible();
  await expect.poll(async () => (await target.boundingBox())?.y ?? 1000).toBeLessThan(360);
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('kinetic.activeSession:00000000-0000-4000-8000-000000000002')!).skippedExercises)).toEqual(['entry-1']);

  await page.evaluate(() => {
    const session = JSON.parse(localStorage.getItem('kinetic.activeSession:00000000-0000-4000-8000-000000000002')!);
    session.skippedExercises = ['entry-1', 'entry-3', 'entry-4', 'entry-5'];
    localStorage.setItem('kinetic.activeSession:00000000-0000-4000-8000-000000000002', JSON.stringify(session));
  });
  await page.reload();
  const nextDayTarget = page.getByRole('heading', { name: 'Siguiente ejercicio' });
  await expect(nextDayTarget).toBeVisible();
  await expect.poll(async () => (await nextDayTarget.boundingBox())?.y ?? 1000).toBeLessThan(360);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('kinetic.activeSession:00000000-0000-4000-8000-000000000002')!).activeRoutineDayId)).toBe('day-2');
});

test('failed completion keeps captured sets until a durable retry is available', async ({ page }) => {
  await openSession(page);
  await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith('kinetic:sync-queue:')) throw new DOMException('Full', 'QuotaExceededError');
      write.call(this, key, value);
    };
  });
  const finish = async () => {
    await page.getByRole('button', { name: 'Finalizar entrenamiento', exact: true }).click();
    await page.getByRole('button', { name: 'Finalizar ahora' }).click();
  };
  await finish();
  await expect(page.getByText(/La sesión sigue activa/)).toBeVisible();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('kinetic.activeSession:00000000-0000-4000-8000-000000000002')!));
  expect(saved.performanceData['entry-4'][1].actualWeight).toBe(20);
  await page.reload();
  await finish();
  await expect(page.getByText(/Guardado en este dispositivo/)).toBeVisible();
  const items = await page.evaluate(() => JSON.parse(localStorage.getItem('kinetic:sync-queue:v1:00000000-0000-4000-8000-000000000002')!).items);
  expect(items).toHaveLength(1);
  expect(items[0].payload.sessionData.sets).toHaveLength(3);
  expect(await page.evaluate(() => localStorage.getItem('kinetic.activeSession:00000000-0000-4000-8000-000000000002'))).toBeNull();
});

test('skipping the remaining sets preserves the completed set and allows resuming', async ({ page }) => {
  await openSession(page);
  const card = page.getByRole('heading', { name: 'Objetivo en curso' }).locator('../../../..');
  await card.getByRole('button', { name: 'Saltear', exact: true }).click();
  await expect(card.getByText('10 reps · 20 kg').first()).toBeVisible();
  await expect(card.getByText('Registrado')).toBeVisible();
  await card.getByRole('button', { name: 'Reanudar' }).click();
  await expect(card.getByText('Registrado')).toBeVisible();
  await expect(card.getByRole('button', { name: /Serie 2/i })).toBeEnabled();
});

test('a timed set reopens with the actual duration and exports no weight', async ({ page }) => {
  await openSession(page);
  const card = page.getByRole('heading', { name: 'Pendiente posterior' }).locator('../../../..');
  const chip = card.getByRole('button', { name: /Serie 1/i });
  await chip.click();
  await page.getByPlaceholder('30', { exact: true }).fill('45');
  await page.getByRole('button', { name: 'Confirmar', exact: true }).click();
  await chip.click();
  await expect(page.getByPlaceholder('45', { exact: true })).toHaveValue('45');
  await page.getByRole('button', { name: 'Guardar cambios' }).click();
  const response = page.waitForRequest(request => request.url().endsWith('/end-session'));
  await page.getByRole('button', { name: 'Finalizar entrenamiento', exact: true }).click();
  await page.getByRole('button', { name: 'Finalizar ahora' }).click();
  const payload = (await response).postDataJSON();
  expect(payload.sessionData.sets.at(-1)).toMatchObject({
    actual_duration_seconds: 45, planned_duration_seconds: 30, actual_weight: null, planned_weight: null,
  });
});
