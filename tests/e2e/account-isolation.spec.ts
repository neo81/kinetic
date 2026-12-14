import { expect, test } from '@playwright/test';

test('a second account with a failed query cannot see or send cached work of the first', async ({ page }) => {
  const a = '00000000-0000-4000-8000-000000000001';
  const b = '00000000-0000-4000-8000-000000000002';
  const authKey = 'sb-inbfezuypeneqjjusuug-auth-token';
  let owner = a;
  const sent: string[] = [];
  await page.route('**/*.supabase.co/**', async route => {
    const url = new URL(route.request().url());
    const table = url.pathname.split('/').at(-1);
    if (table === 'end-session') sent.push(owner);
    if (table === 'routines' && owner === b) {
      return route.fulfill({ status: 400, json: { message: 'simulated query failure' } });
    }
    let json: unknown = [];
    if (table === 'user' || table === 'profiles') json = { id: owner, full_name: 'Fixture' };
    if (table === 'user_preferences') json = { user_id: owner, theme: 'dark', language: 'es' };
    if (table === 'routines') json = [{
      id: 'routine-a', user_id: a, name: 'Privada A', routine_days: [],
      is_active: true, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    }];
    await route.fulfill({ status: 200, json });
  });
  await page.addInitScript(({ a, authKey }) => {
    const id = sessionStorage.getItem('fixture-account') ?? a;
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const token = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' })) + '.' +
      btoa(JSON.stringify({ sub: id, exp, role: 'authenticated' })) + '.fixture';
    localStorage.setItem(authKey, JSON.stringify({
      access_token: token, refresh_token: 'fixture', expires_at: exp, expires_in: 3600, token_type: 'bearer',
      user: { id, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} },
    }));
  }, { a, authKey });
  await page.goto('/');
  const routines = page.getByRole('navigation').getByRole('button', { name: 'Rutinas', exact: true });
  await routines.click();
  await expect(page.getByText('Privada A').first()).toBeVisible();
  await page.evaluate(({ a, b, authKey }) => {
    const cache = localStorage.getItem('kinetic:v1:routines-local-cache:' + a)!;
    localStorage.setItem('kinetic:v1:routines-local-cache', cache);
    localStorage.setItem('kinetic:sync-queue:v1:' + a, JSON.stringify({ version: 1, items: [{
      id: 'aa', type: 'session_end', priority: 'high', attemptCount: 0, createdAt: Date.now(),
      payload: { sessionId: 'a-only', endedAt: new Date().toISOString(), sessionData: { days: [], exercises: [], sets: [] } },
    }] }));
    localStorage.removeItem(authKey);
    new BroadcastChannel(authKey).postMessage({ event: 'SIGNED_OUT', session: null });
    sessionStorage.setItem('fixture-account', b);
  }, { a, b, authKey });
  await expect(routines).toHaveCount(0);
  await page.reload();
  await routines.click();
  await expect(page.getByText('Privada A')).toHaveCount(0);
  expect(sent).toEqual([]);
  expect(await page.evaluate(a => localStorage.getItem('kinetic:sync-queue:v1:' + a), a)).toContain('a-only');
});
