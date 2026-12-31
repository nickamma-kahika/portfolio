import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { newSim, seeded, send, setBank, stats } from '../src/lib/routing';

const pages = ['home', 'routing', 'backoffice', 'experience', 'skills', 'contact'];

for (const id of pages) {
  test(`${id}: one heading, no sideways scroll, accessible in both themes and views`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(id === 'home' ? '/' : `/${id}`);
    for (const view of ['Preview', 'Source']) {
      await page.getByRole('button', { name: view, exact: true }).click();
      await expect(page.locator('h1')).toHaveCount(1);
      expect(await page.evaluate(() => {
        const m = document.querySelector('main')!;
        return Math.max(document.documentElement.scrollWidth - innerWidth, m.scrollWidth - m.clientWidth);
      })).toBeLessThanOrEqual(0);
      for (const theme of ['light', 'dark']) {
        await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
        const { violations } = await new AxeBuilder({ page }).analyze();
        expect(violations.map((v) => `${v.id}: ${v.nodes[0].html}`)).toEqual([]);
      }
    }
    expect(errors).toEqual([]);
  });
}

test('router learns the best bank and leaves it when it goes down', () => {
  let better = 0;
  let behind = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const rng = seeded(seed);
    let sim = send(newSim(), 3000, rng);
    if (stats(sim).smart > stats(sim).even) better++;
    if (stats(sim).smart < stats(sim).even) behind++;
    sim = send(setBank(sim, 1, false), 600, rng);
    expect(stats(sim).share[1]).toBeLessThan(10);
    expect(stats(sim).share.reduce((a, b) => a + b)).toBe(100);
    expect(stats(sim).smart).toBeGreaterThan(stats(sim).even);
  }
  expect(better).toBeGreaterThanOrEqual(17);
  // Now and then exploring costs more than it gains, but it must stay rare.
  expect(behind).toBeLessThanOrEqual(1);
});

test('no page is taller than the window, so scrolling never pushes the site away', async ({ page }) => {
  for (const id of pages) {
    await page.goto(id === 'home' ? '/' : `/${id}`);
    await expect(page.locator('h1')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight), id).toBeLessThanOrEqual(0);
  }
});

test('on a narrow phone all pages show in the strip; on a short screen the bars scroll away', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/');
  for (const a of await page.locator('.tree a').all()) {
    const box = (await a.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(360);
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  await page.setViewportSize({ width: 640, height: 360 });
  await page.goto('/experience');
  await page.evaluate(() => scrollTo(0, 400));
  expect((await page.locator('.bar').boundingBox())!.y).toBeLessThan(-48);
  await expect(page.locator('.terminal-bar')).toBeInViewport();
  await page.locator('.next a').click();
  await expect(page.locator('h1')).toHaveText('Skills');
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await page.goBack();
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(300);
});

test('the first screen says who, where and what, and each project has one home', async ({ page }) => {
  await page.goto('/');
  const bottom = (await page.locator('.terminal').boundingBox())!.y;
  for (const fact of ['Easebuzz', '1.5 years', 'Email me']) {
    const box = (await page.locator('.hero').getByText(fact).first().boundingBox())!;
    expect(box.y + box.height, fact).toBeLessThanOrEqual(bottom);
  }
  // The routing work is told once, on its own page.
  for (const path of ['/', '/experience']) {
    await page.goto(path);
    await expect(page.locator('h1')).toBeVisible();
    await expect(page.locator('main .flow, main .figures')).toHaveCount(0);
    await expect(page.locator('main')).not.toContainText('400 TPS');
  }
  await page.goto('/');
  await page.locator('main').getByRole('link', { name: /^Bank routing/ }).click();
  await expect(page.locator('main .figures')).toContainText('400 TPS');
});

test('each project page offers its demo on the first screen', async ({ page, isMobile }) => {
  await page.setViewportSize(isMobile ? { width: 360, height: 640 } : { width: 1280, height: 720 });
  for (const [path, action] of [['/routing', 'Take a bank down'], ['/backoffice', 'Try to approve it']]) {
    await page.goto(path);
    const box = (await page.getByRole('button', { name: action }).boundingBox())!;
    expect(box.y + box.height, path).toBeLessThanOrEqual((await page.locator('.terminal').boundingBox())!.y);
  }
});

test('taking a bank down starts the simulator and moves payments', async ({ page, isMobile }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' }); // starts paused
  await page.goto('/routing');
  await expect(page.locator('.flow')).toHaveCount(0);
  const opener = page.getByRole('button', { name: 'Take a bank down' });
  await opener.click();
  const modal = page.getByRole('dialog', { name: 'Take a bank down' });
  await expect(modal).toBeVisible();
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes[0].html}`)).toEqual([]);
  }
  expect(await modal.evaluate((m) => m.scrollWidth - m.clientWidth)).toBeLessThanOrEqual(0);
  await page.getByRole('button', { name: 'Take down bank B' }).click();
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  const share = page.locator('.flow li').nth(1).locator('b');
  await expect.poll(async () => parseInt(await share.innerText()), { timeout: 12_000 }).toBeLessThan(10);
  await page.getByRole('button', { name: 'Restore bank B' }).click();
  await page.getByRole('button', { name: 'Reset' }).click();
  await expect(page.getByRole('button', { name: 'Send payments' })).toBeVisible();
  // Escape, the Close button and a click outside all close it, and focus goes back.
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  await expect(opener).toBeFocused();
  await opener.click();
  await modal.evaluate((m) => m.scrollTo(0, 9999));
  await modal.getByRole('button', { name: 'Close' }).click();
  await expect(modal).toHaveCount(0);
  if (isMobile) return; // it fills the screen there
  await opener.click();
  await page.mouse.click(5, 5);
  await expect(modal).toHaveCount(0);
});

test('theme is remembered, links work, the resume downloads and Back works', async ({ page, request }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /theme|Light|Dark/ }).first().click();
  const theme = await page.evaluate(() => document.documentElement.dataset.theme);
  await page.reload();
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
  await page.locator('.tree a[href="/contact"]').click();
  await expect(page.locator('main a[href="mailto:vardhanlakshay@gmail.com"]')).toBeVisible();
  await expect(page.locator('main')).toBeFocused();
  const frame = () => page.locator('main').evaluate((m) => getComputedStyle(m).outlineStyle);
  expect(await frame()).toBe('none');
  await page.goBack();
  await expect(page.locator('h1')).toHaveText('Lakshay Vardhan');
  expect(await frame()).toBe('none');
  const pdf = await request.get('/Lakshay_Vardhan_Resume.pdf');
  expect((await pdf.body()).subarray(0, 4).toString()).toBe('%PDF');
});
