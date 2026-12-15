import { test, expect } from '@playwright/test';
async function openLauncherApp(page: import('@playwright/test').Page, name: string) {
  await page.getByRole('button', { name: 'Open app launcher' }).click();
  await page.getByRole('textbox', { name: 'Search launcher apps' }).fill(name);
  await page.locator('.launcher').getByRole('button', { name, exact: true }).click();
}
async function closeAllWindows(page: import('@playwright/test').Page) {
  await expect(page.locator('.dock button').nth(2)).toBeVisible();
  const controls = page.getByLabel('Close window');
  for (let count = await controls.count(); count > 0; count--) {
    await controls.last().evaluate(element => (element as HTMLButtonElement).click());
    await expect(controls).toHaveCount(count - 1);
  }
}
test.describe('offline desktop @local-browser', () => {
  test.beforeEach(async ({ page, baseURL }) => {
    // Keep this demo reproducible without network access.
    const web = new URL(baseURL!);
    const localOrigins = new Set([web.origin, 'http://localhost:8787', `http://127.0.0.1:${web.port === '35173' ? '39187' : '8787'}`]);
    await page.route(/^https?:/, (route) => localOrigins.has(new URL(route.request().url()).origin)
      ? route.continue() : route.abort());
    await page.goto('/');
    await expect(page.locator('.dock button').nth(2)).toBeVisible();
    await closeAllWindows(page);
  });

  test('finds, installs, opens, saves and resumes a local notebook', async ({ page }, testInfo) => {
    const app = 'Local Demo Notebook';
    await page.getByRole('button', { name: 'Open app launcher' }).click();
    const search = page.getByRole('textbox', { name: 'Search launcher apps' });
    await search.fill(app);
    await expect(page.getByText(`No installed app matches “${app}”.`)).toBeVisible();
    await page.getByRole('button', { name: 'Search in App Shop' }).click();
    const shop = page.getByRole('article', { name: 'App Shop', exact: true });
    await expect(shop.getByRole('heading', { name: 'App Shop' })).toBeVisible();
    await expect(shop.getByRole('textbox', { name: 'Search apps' })).toHaveValue(app);
    await shop.getByRole('button', { name: 'Install', exact: true }).click();
    const open = shop.getByRole('button', { name: `Open ${app}` });
    await expect(open).toBeEnabled();
    await expect(shop.getByRole('button', { name: 'Install', exact: true })).toBeDisabled();
    await page.screenshot({ path: testInfo.outputPath('01-installed.png'), animations: 'disabled' });
    await open.click();
    const notebook = page.getByRole('article', { name: app, exact: true });
    const frame = notebook.frameLocator('iframe');
    await expect(frame.getByRole('heading', { name: app })).toBeVisible();
    const notes = frame.getByRole('textbox', { name: 'Notes' });
    const save = frame.getByRole('button', { name: 'Save note' });
    await notes.fill('Saved before refresh.');
    await save.click();
    await expect(frame.getByRole('status')).toHaveText('Note saved.');
    await page.reload();
    await expect(notes).toHaveValue('Saved before refresh.');
    await notes.fill('Edited and saved after refresh.');
    await save.click();
    await expect(frame.getByRole('status')).toHaveText('Note saved.');
    await notebook.getByRole('button', { name: 'Close window' }).click();
    await expect(notebook).toHaveCount(0);
    await page.getByRole('button', { name: 'Open app launcher' }).click();
    await search.fill(app);
    await page.getByRole('button', { name: app, exact: true }).click();
    await expect(notes).toHaveValue('Edited and saved after refresh.');
    await page.screenshot({ path: testInfo.outputPath('02-notebook-restored.png'), animations: 'disabled' });
  });

  test('a named world remembers its stars, exports a postcard and keeps a second world separate', async ({ page }) => {
    const install = async (name: string) => {
      await page.getByLabel('App name', { exact: true }).fill(name);
      await page.getByLabel('App name', { exact: true }).press('Enter');
      const shop = page.getByRole('article', { name: 'App Shop' });
      await expect(shop.getByLabel('Search apps')).toHaveValue(name);
      await shop.getByRole('button', { name: 'Install', exact: true }).click();
      await shop.getByRole('button', { name: 'Open ' + name }).click();
      const frame = page.getByRole('article', { name, exact: true }).frameLocator('iframe');
      await expect(frame.getByLabel('Notes', { exact: true })).toBeEditable();
      return frame;
    };

    await expect(page.getByRole('heading', { name: 'Name a planet.' })).toBeVisible();
    const journal = await install('鲸落');
    const note = journal.getByLabel('Notes', { exact: true });
    const serial = await journal.locator('#serial').innerText();
    await note.fill('First light');
    await journal.getByRole('button', { name: 'Save note' }).click();
    await expect(journal.getByRole('status')).toHaveText('Note saved.');
    await journal.getByRole('button', { name: 'New note' }).click();
    await note.fill('第二颗星');
    await journal.getByRole('button', { name: 'Save note' }).click();
    await expect(journal.getByText('2 stars')).toBeVisible();
    await page.reload();
    await expect(note).toHaveValue('第二颗星');
    await note.fill('draft');
    await journal.getByRole('button', { name: 'Read note 1' }).click();
    await journal.getByRole('button', { name: 'Keep editing' }).click();
    await expect(note).toHaveValue('draft');
    await journal.getByRole('button', { name: 'Read note 1' }).click();
    await journal.getByRole('button', { name: 'Discard', exact: true }).click();
    await expect(note).toHaveValue('First light');
    const download = page.waitForEvent('download');
    await journal.getByRole('button', { name: /Postcard/ }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^Orbit-[0-9A-F]{8}-1\.png$/);
    const { readFile } = await import('node:fs/promises');
    const png = await readFile(await file.path());
    expect(png.subarray(1,4).toString()).toBe('PNG');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1000,1260]);
    await closeAllWindows(page);
    await page.setViewportSize({ width: 390, height: 844 });
    const other = await install('星海');
    await expect(other.locator('#serial')).not.toHaveText(serial);
    await expect(other.getByLabel('Notes', { exact: true })).toHaveValue('');
    await expect(other.getByText('No stars yet')).toBeInViewport();
    await expect(other.getByRole('button', { name: 'Save note' })).toBeInViewport();
  });

  test('Settings changes execution sliders using current values', async ({ page }) => {
    await openLauncherApp(page, 'Settings');
    const settings = page.getByRole('article', { name: 'Settings', exact: true });
    await expect(settings.getByRole('heading', { name: 'Generation', exact: true })).toBeVisible();
    const effort = settings.getByRole('slider', { name: 'Effort level' });
    await effort.fill('3');
    await expect(effort).toHaveValue('3');
    await expect(effort).toHaveAttribute('aria-valuetext', 'ultra');
    await settings.getByRole('slider', { name: 'Search level' }).fill('1');
    await expect(settings.getByLabel('Knowledge generation access')).toHaveValue('recommended');
    await expect(settings.getByLabel('Assets generation access')).toHaveValue('off');
  });

  test('Settings Appearance applies and restores a theme and background mode', async ({ page }, testInfo) => {
    await openLauncherApp(page, 'Settings');
    const settings = page.getByRole('article', { name: 'Settings', exact: true });
    const appearance = settings.getByRole('button', { name: 'Appearance', exact: true });
    await appearance.click();
    await expect(appearance).toHaveAttribute('aria-pressed', 'true');
    await expect(settings.getByRole('heading', { name: 'Appearance', exact: true })).toBeVisible();
    const desert = settings.getByRole('button', { name: 'Desert', exact: true });
    await desert.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'desert');
    const background = settings.getByRole('combobox', { name: 'Background mode' });
    await background.selectOption('pad');
    await expect(page.locator('.os')).toHaveAttribute('data-background-mode', 'pad');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'desert');
    await appearance.click();
    await expect(desert).toHaveAttribute('aria-pressed', 'true');
    await expect(background).toHaveValue('pad');
    await page.screenshot({ path: testInfo.outputPath('03-appearance-restored.png'), animations: 'disabled' });
  });

  test('Settings Appearance moves the dock and hides chrome when maximized', async ({ page }) => {
    await openLauncherApp(page, 'Settings');
    const settings = page.getByRole('article', { name: 'Settings', exact: true });
    await settings.getByRole('button', { name: 'Appearance', exact: true }).click();
    const autoHide = settings.getByRole('checkbox', { name: 'Auto-hide system bars when maximized' });
    if (!(await autoHide.isChecked())) await autoHide.click();
    await expect(autoHide).toBeChecked();
    await settings.getByRole('button', { name: 'Left', exact: true }).click();
    await expect(page.locator('.os')).toHaveAttribute('data-dock-position', 'left');
    await settings.getByRole('button', { name: 'Maximize window' }).click();
    await expect(page.locator('.os')).toHaveClass(/auto-hide-chrome/);
  });
});
test('App Shop publishes an app identity, then opening and reopening publishes its surface', async ({ page }) => {
  await page.goto('/');
  await closeAllWindows(page);
  const name = 'Browser E2E Test App';
  await openLauncherApp(page, 'App Shop');
  const shop = page.getByRole('article').filter({ hasText: 'App Shop' }).last();
  await expect(shop.getByRole('heading', { name: 'App Shop' })).toBeVisible();
  await shop.getByLabel('Search apps').fill(name);
  const icon = 'http://localhost:8787/assets/apps/app-browser-e2e-test-app/icon.svg';
  expect((await page.request.get(icon)).status()).toBe(404);
  await shop.getByRole('button', { name: 'Install' }).click();
  await expect.poll(async () => (await page.request.get(icon)).status()).toBe(200);
  const row = shop.locator('.shop-results p').filter({ hasText: name });
  await expect(row.locator('strong')).toHaveText(name);
  await expect(row).toContainText('set up on first open');

  const entry = 'http://localhost:8787/generated/apps/app-browser-e2e-test-app/index.html';
  expect((await page.request.get(entry)).status()).toBe(404);
  const openApp = async () => {
    await openLauncherApp(page, name);
    const frame = page.frameLocator(`iframe[title="${name}"]`);
    await expect(frame.getByRole('heading', { name, exact: true })).toBeVisible();
    await expect(frame.getByText('The workspace is ready.')).toBeVisible();
  };
  await openApp();
  const published = await (await page.request.get(entry)).text();
  expect(published).toContain('The workspace is ready.');
  const app = page.locator('.window').filter({ has: page.locator('iframe[title="Browser E2E Test App"]') });
  await app.getByLabel('Close window').click();
  await expect(app).toHaveCount(0);
  await openApp();
  expect(await (await page.request.get(entry)).text()).toBe(published);
});
test('Firefox address navigation opens cached Google and Baidu pages in the same app', async ({ page }) => {
  await page.goto('/');
  await closeAllWindows(page);
  await openLauncherApp(page, 'Firefox');
  const firefox = page.getByRole('article').filter({ hasText: 'Firefox' }).last();
  const address = firefox.getByLabel('Search or enter address');
  await address.fill('google.com');
  await address.press('Enter');
  await expect(firefox.locator('.surface-copy')).toContainText('Google');
  await address.fill('baidu.com');
  await address.press('Enter');
  await expect(firefox.locator('.surface-copy')).toContainText('百度一下');
});
test('Browser address navigation reuses cached Google and Baidu surfaces', async ({ page }) => {
  await page.goto('/');
  await closeAllWindows(page);
  await openLauncherApp(page, 'Browser');
  const browser = page.getByRole('article').filter({ hasText: 'Browser' }).last();
  const address = browser.locator('.address');
  await address.fill('google.com');
  await address.press('Enter');
  await expect(browser.getByRole('heading', { name: 'Google' })).toBeVisible();
  const nextAddress = browser.getByLabel('Search Google');
  await nextAddress.fill('baidu.com');
  await nextAddress.press('Enter');
  await expect(browser).toContainText('百度一下');
});
