import { test, expect } from '@playwright/test';

test.describe('AnchorCCTP Demo E2E (Chromium + Live SIM Server)', () => {
  test('renders landing page, catalog, and /api/config without console or page errors', async ({ page, request }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    await page.goto('/');

    await expect(page.locator('h1')).toBeVisible();
    await expect(page.locator('#catalog')).toBeVisible();

    const configRes = await request.get('/api/config');
    expect(configRes.status()).toBe(200);
    const configJson = (await configRes.json()) as { network?: string; simMode?: boolean };
    expect(typeof configJson.network).toBe('string');

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('rejects invalid JSON on /api/receive/initiate through Vite proxy', async ({ request }) => {
    const res = await request.post('/api/receive/initiate', {
      headers: {
        'content-type': 'application/json',
        origin: 'http://localhost:5173',
      },
      data: 'not-valid-json',
    });

    expect(res.status()).toBe(400);
    const body = (await res.json()) as { error?: { code?: string } };
    expect(['INVALID_JSON', 'INVALID_PARAMS']).toContain(body.error?.code);
  });
});
