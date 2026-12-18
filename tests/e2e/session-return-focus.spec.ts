import { expect, test, type Page } from '@playwright/test';

test.use({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true });

async function openSession(page: Page, legacy = false, profileDelay = 0, bodyweight = false, idle = false) {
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
      duration_minutes: null, duration_seconds: id === 'entry-5' ? 30 : null, target_type: id === 'entry-3' ? 'failure' : 'fixed_reps',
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
    if (table === 'last_exercise_sets') body = [1, 2].map(n => ({
      exercise_id: 'entry-4', ended_at: '2026-12-01T12:00:00Z', set_number: n,
      reps: 12 - n, weight: 21 + n, minutes: null, seconds: null, bodyweight: false,
    }));
    if (table === 'user') body = { id: userId };
    if (table === 'profiles') {
      profiles++;
      if (profileDelay) await new Promise(resolve => setTimeout(resolve, profileDelay));
    }
    if (table === 'profiles') body = { id: userId, full_name: 'Prueba', unit_system: 'kg', height_cm: null, body_weight_kg: null };
    if (table === 'user_preferences') body = { user_id: userId, theme: 'dark', language: 'es' };
    if (table === 'routines') body = [routine];
    if (idle && table === 'routine_sessions' && url.searchParams.get('limit') === '1') {
      body = [{ id: 'previous', routine_id: routine.id, routine_name_snapshot: routine.name,
        started_at: '2026-01-01T14:00:00Z', ended_at: '2026-01-01T15:00:00Z',
        session_day_logs: [{ day_type_snapshot: 'weekday', day_number_snapshot: 1, day_title_snapshot: 'Pecho' },
          { day_type_snapshot: 'core' }] }];
    }
    if (table === 'routine_sessions' && url.searchParams.has('id')) {
      body = { id: 'session-focus', routine_id: routine.id, status: 'in_progress' };
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });


  await page.addInitScript(({ userId, legacy, idle }) => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const token = `${btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${btoa(JSON.stringify({ sub: userId, exp, role: 'authenticated' }))}.fixture`;
    localStorage.setItem('sb-inbfezuypeneqjjusuug-auth-token', JSON.stringify({
      access_token: token, refresh_token: 'fixture', expires_at: exp, expires_in: 3600, token_type: 'bearer',
      user: { id: userId, aud: 'authenticated', role: 'authenticated', email: 'fixture@example.invalid', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' },
    }));
    if (idle) return;
    const capturedSet = { captured: true, actualReps: 10, actualWeight: 20, actualDurationMinutes: null, actualDurationSeconds: null };
    if (!localStorage.getItem('kinetic.activeSession:00000000-0000-4000-8000-000000000002')) {
      localStorage.setItem(legacy ? 'kinetic.activeSession' : 'kinetic.activeSession:' + userId, JSON.stringify({
        id: 'session-focus', routineId: 'routine-focus', routineName: 'Rutina de prueba',
        routineDayIds: ['day-1', 'day-2'], activeRoutineDayId: 'day-1', startTimeMs: Date.now(),
        completedExercises: ['entry-2'], skippedExercises: ['entry-1'], completedDayIds: [],
        performanceData: { 'entry-2': { 1: capturedSet, 2: capturedSet }, 'entry-4': { 1: capturedSet } },
      }));
    }
  }, { userId, legacy, idle });

  const start = Date.now();
  await page.goto('/');
  if (idle) return;
  await expect(page.getByRole('button', { name: /Entrenamiento activo/ })).toBeVisible();
  await expect(page.locator('.fixed.inset-0.z-\\[200\\]')).toHaveCount(0);
  if (profileDelay) {
    console.log({ startupMs: Date.now() - start, profiles });
    expect(profiles).toBe(1);
  }
  await page.getByRole('button', { name: /Entrenamiento activo/ }).click();
}

test('new routine draft needs a name before selecting the first exercise', async ({ page }) => {
  await openSession(page, false, 0, false, true);
  await page.getByRole('navigation').getByRole('button', { name: 'Rutinas', exact: true }).click();
  await page.getByRole('button', { name: 'Crear nueva rutina' }).click();
  await page.getByRole('button', { name: 'Agregar día' }).click();
  const day = page.getByRole('button', { name: 'Día 1', exact: true });
  await day.click();
  await expect(page.locator('#routine-name')).toBeFocused();
  await page.locator('#routine-name').fill('Rutina de prueba local');
  await day.click();
  await expect(page.getByText('Selector de precisión')).toBeVisible();
});

test('exercise editor shows the day and validates reps without losing the routine draft', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await openSession(page, false, 0, true, true);
  await page.getByRole('navigation').getByRole('button', { name: 'Rutinas', exact: true }).click();
  await page.getByRole('button', { name: /Acciones de rutina/ }).click();
  await page.getByRole('button', { name: 'Editar', exact: true }).click();
  await page.locator('#routine-name').fill('Rutina en edición');
  await page.getByRole('button', { name: /^Día 1 ·/ }).click();
  await page.locator('#active-day-exercises').getByTitle('Editar', { exact: true }).nth(3).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Fondos en paralelas con inclinación hacia adelante');
  await expect(page.getByText('Día 1 · Dia de prueba')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Peso corporal' })).toBeVisible();
  await expect(page.getByRole('navigation').getByRole('button', { name: 'Rutinas' })).toHaveAttribute('aria-current', 'page');
  const reps = page.getByPlaceholder('reps', { exact: true }).first();
  for (const value of ['', '0', '2,5']) {
    await reps.fill(value);
    await page.getByRole('button', { name: /Guardar ejercicio/i }).click();
    await expect(reps).toBeFocused();
    await expect(page.getByRole('alert').first()).toContainText('entera');
  }
  await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await expect(page.locator('#routine-name')).toHaveValue('Rutina en edición');
});

test('day editor offers only unused days and protects an edited name', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await openSession(page, false, 0, false, true);
  await page.getByRole('navigation').getByRole('button', { name: 'Rutinas', exact: true }).click();
  await page.getByRole('button', { name: /Acciones de rutina/ }).click();
  await page.getByRole('button', { name: 'Editar', exact: true }).click();
  const name = page.locator('#routine-name');
  await name.fill('Cambio temporal');
  const day = page.getByRole('button', { name: /^Día 1 ·/ });
  await day.click();
  await expect(page.locator('#active-day-exercises')).toBeVisible();
  await day.click();
  await expect(page.locator('#active-day-exercises')).toHaveCount(0);
  await page.getByRole('button', { name: 'Agregar día' }).click();
  await expect(page.getByRole('button', { name: 'Día 1', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Día 3', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'CORE · Opcional' })).toBeVisible();
  await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await page.getByRole('button', { name: 'Seguir editando' }).click();
  await expect(name).toHaveValue('Cambio temporal');
});

test('routine library keeps training and management separate on mobile', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await openSession(page, false, 0, false, true);
  await page.route('**/rest/v1/routines?*', route => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get('routine_sessions.limit') !== '1') return route.fallback();
    return route.fulfill({ json: [{ id: 'routine-focus', routine_sessions: [{ ended_at: '2026-01-01T15:00:00Z' }] }] });
  });
  await page.getByRole('navigation').getByRole('button', { name: 'Rutinas', exact: true }).click();
  const card = page.getByRole('article');
  await expect(card.getByText(/2 días · 6 ejercicios/)).toBeVisible();
  await expect(card.getByText(/2026/)).toBeVisible();
  const actions = card.getByRole('button', { name: /Acciones de rutina/ });
  await actions.click();
  await expect(card.getByText('Exportar rutina')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('menu.png'), animations: 'disabled' });
  await page.keyboard.press('Escape');
  await expect(actions).toHaveAttribute('aria-expanded', 'false');
  await actions.click();
  await card.getByText('Eliminar', { exact: true }).click();
  await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await card.getByText('Entrenar', { exact: true }).click();
  await expect(page.getByRole('button', { name: /Selecciona un día/i })).toBeDisabled();
});

test('dashboard suggests the next weekday without starting it after a quiet period', async ({ page }) => {
  await openSession(page, false, 0, false, true);
  await expect(page.getByText('Otro dia')).toBeVisible();
  await expect(page.getByRole('button', { name: /Última sesión.*Pecho/ })).toBeVisible();
  await page.getByRole('button', { name: /Entrenar ahora/i }).click();
  await expect(page.getByRole('button', { name: /Selecciona un día/i })).toBeDisabled();
});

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
  const summary = page.getByRole('dialog');
  await expect(summary.getByText('600 kg')).toBeVisible();
  await summary.getByText('Ver entrenamiento').click();
  await expect(summary.getByText('Objetivo en curso')).toBeVisible();
  await summary.getByRole('button', { name: 'Listo' }).click();
  const items = await page.evaluate(() => JSON.parse(localStorage.getItem('kinetic:sync-queue:v1:00000000-0000-4000-8000-000000000002')!).items);
  expect(items).toHaveLength(1);
  expect(items[0].payload.sessionData.sets).toHaveLength(3);
  expect(await page.evaluate(() => localStorage.getItem('kinetic.activeSession:00000000-0000-4000-8000-000000000002'))).toBeNull();
});

test('quick logging is reversible and previous values stay separate from the plan', async ({ page }) => {
  await openSession(page);
  const card = page.getByRole('heading', { name: 'Objetivo en curso' }).locator('../../../..');
  await card.getByText(/Última vez/).click();
  await expect(card.getByText('11 reps · 22 kg')).toBeVisible();
  const quick = card.getByRole('button', { name: /Registrar lo planificado/ });
  await quick.click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(card.getByRole('button', { name: /Serie 2 .*Registrado: 10 reps · 20 kg/ })).toBeVisible();
  await card.getByRole('button', { name: 'Deshacer' }).click();
  await expect(quick).toBeVisible();
  await card.getByRole('button', { name: /Serie 2 / }).click();
  await expect(page.getByRole('dialog').getByText('Última vez: 10 reps · 23 kg')).toBeVisible();
});

test('rest timer stays active across navigation and cancel resets it', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openSession(page);
  const timer = page.getByRole('button', { name: 'Reloj de descanso' });
  await timer.click();
  const modal = page.getByRole('dialog');
  await modal.getByRole('listbox').first().getByRole('option', { name: '01', exact: true }).click();
  await modal.getByRole('button', { name: 'Iniciar', exact: true }).click();
  await modal.getByRole('button', { name: 'Minimizar descanso' }).click();
  await expect(timer).toHaveText(/01:00|00:5/);
  await page.getByRole('navigation').getByRole('button', { name: 'Panel', exact: true }).click();
  await expect(timer).toHaveText(/00:5/);
  await timer.click();
  await modal.getByRole('button', { name: 'Pausar' }).click();
  await modal.getByRole('button', { name: 'Cancelar' }).click();
  await expect(timer).toHaveCount(0);
});

test('failure requires manual reps and confirmed summary lists changed loads', async ({ page }) => {
  await openSession(page);
  await page.route('**/end-session', route => route.fulfill({ json: { success: true } }));
  const failure = page.getByRole('button', { name: /Serie 1 Planificado: Al fallo/i }).first();
  await expect(failure).toBeEnabled();
  await expect(failure.locator('..').getByRole('button', { name: /Registrar lo planificado/ })).toHaveCount(0);
  const card = page.getByRole('heading', { name: 'Objetivo en curso' }).locator('../../../..');
  const modal = page.getByRole('dialog');
  await failure.click();
  await expect(modal.getByRole('button', { name: 'Confirmar' })).toBeDisabled();
  await modal.getByRole('button', { name: 'Cancelar' }).click();
  for (const n of [1, 2]) {
    await card.getByRole('button', { name: new RegExp('Serie ' + n + ' ') }).click();
    await modal.locator('#captured-set-load').fill('25');
    await modal.getByRole('button', { name: n === 1 ? 'Guardar cambios' : 'Confirmar' }).click();
  }
  await page.getByRole('button', { name: 'Finalizar entrenamiento', exact: true }).click();
  await page.getByRole('button', { name: 'Finalizar ahora' }).click();
  await expect(modal.getByText('20 → 25 kg')).toBeVisible();
  await expect(modal.getByText('900 kg')).toBeVisible();
});

test('pending workout closes at last activity rather than reload time', async ({page}) => {
  await openSession(page);
  const last = await page.evaluate(() => {
    const key = 'kinetic.activeSession:00000000-0000-4000-8000-000000000002';
    const lastActivityMs = Math.floor((Date.now() - 4 * 3600000) / 1000) * 1000;
    localStorage.setItem(key, JSON.stringify({...JSON.parse(localStorage.getItem(key)!), lastActivityMs, startTimeMs: lastActivityMs - 3600000}));
    return new Date(lastActivityMs).toISOString();
  });
  await page.reload();
  const dialog = page.getByRole('dialog', {name: 'Entrenamiento pendiente'});
  await dialog.getByRole('button', {name: 'Descartar sesión'}).click();
  await dialog.getByRole('button', {name: 'Volver'}).click();
  const req = page.waitForRequest(r => r.url().endsWith('/end-session'));
  await dialog.getByRole('button', {name: 'Finalizar y guardar'}).click();
  expect((await req).postDataJSON().endedAt).toBe(last);
  await expect(page.getByText('01:00:00')).toBeVisible();
});

test('temporary entries survive reload, undo substitution, and export only captured sets', async ({page}) => {
  await openSession(page);
  await page.route('**/rest/v1/exercises?*', route => route.fulfill({json:[
    {id:'catalog-extra',name:'Remo extra',user_id:'owner',muscle_groups:{name:'Pectorales',code:'pectorales'}}
  ]}));
  const pick = async (swap: boolean) => {
    await page.getByRole('button', {name:'Remo extra Pectorales'}).click();
    await expect(page.getByText('Solo para esta sesión', {exact:false})).toBeVisible();
    if (!swap) await page.locator('#editor-1-reps').fill('12');
    await expect(page.locator('#editor-1-metric')).toHaveValue('');
    await page.locator('#editor-1-metric').fill('25');
    if (swap) await page.locator('#editor-2-metric').fill('25');
    await page.getByRole('button', {name:/Guardar ejercicio/}).click();
  };
  await page.getByRole('button', {name:'Opciones de ejercicio: Salteado'}).click();
  await page.getByRole('button', {name:'Sustituir ejercicio'}).click();
  await pick(true);
  await expect(page.getByText('Sustituye a Salteado')).toBeVisible();
  await page.getByRole('button', {name:'Opciones de ejercicio: Remo extra'}).click();
  await page.getByRole('button', {name:'Restaurar original'}).click();
  await expect(page.getByRole('heading',{name:'Salteado'})).toBeVisible();
  await page.getByRole('button', {name:/Agregar ejercicio a esta sesión/}).click();
  await pick(false);
  const extra = page.getByRole('heading',{name:'Remo extra'}).locator('../../../..');
  await extra.getByRole('button',{name:/Registrar lo planificado/}).first().click();
  await page.reload();
  await expect(extra.getByRole('button',{name:/Registrado: 12 reps · 25 kg/})).toBeVisible();
  const req = page.waitForRequest(r => r.url().endsWith('/end-session'));
  await page.getByRole('button',{name:'Finalizar entrenamiento',exact:true}).click();
  await page.getByRole('button',{name:'Finalizar ahora'}).click();
  const payload = (await req).postDataJSON().sessionData;
  expect(payload.sets).toHaveLength(4);
  expect(payload.sets.at(-1)).toMatchObject({exercise_id:'catalog-extra',routine_day_exercise_id:null,actual_weight:25});
});
test('skipping the remaining sets preserves the completed set and allows resuming', async ({ page }) => {
  await openSession(page);
  const card = page.getByRole('heading', { name: 'Objetivo en curso' }).locator('../../../..');
  await card.getByRole('button', { name: 'Saltear', exact: true }).click();
  const recorded = card.getByRole('button', { name: /Serie 1 .*Registrado: 10 reps · 20 kg/ });
  await expect(recorded).toBeVisible();
  await expect(recorded).toBeDisabled();
  await card.getByRole('button', { name: 'Reanudar' }).click();
  await expect(recorded).toBeEnabled();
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
  await expect(page.getByRole('dialog').getByText(/Planificado: 30 /)).toBeVisible();
  await page.getByRole('button', { name: 'Guardar cambios' }).click();
  const response = page.waitForRequest(request => request.url().endsWith('/end-session'));
  await page.getByRole('button', { name: 'Finalizar entrenamiento', exact: true }).click();
  await page.getByRole('button', { name: 'Finalizar ahora' }).click();
  const payload = (await response).postDataJSON();
  expect(payload.sessionData.sets.at(-1)).toMatchObject({
    actual_duration_seconds: 45, planned_duration_seconds: 30, actual_weight: null, planned_weight: null,
  });
});
