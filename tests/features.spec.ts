import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const cmd = (page: Page) => page.locator('#cmd');
async function run(page: Page, line: string) {
  if (!(await cmd(page).isVisible())) await page.locator('.terminal-toggle').click();
  await cmd(page).fill(line);
  await cmd(page).press('Enter');
}
const clean = async (page: Page) => expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => `${v.id}: ${v.nodes[0].html}`)).toEqual([]);
test.beforeEach(({ page }) => page.emulateMedia({ reducedMotion: 'reduce' }));

test('every page is readable without JavaScript and has its own title and description', async ({ browser, baseURL }) => {
  const page = await (await browser.newContext({ javaScriptEnabled: false, baseURL })).newPage();
  const seen = new Set<string>();
  for (const path of ['/', '/routing', '/backoffice', '/experience', '/skills', '/contact']) {
    await page.goto(path);
    await expect(page.locator('h1')).toBeVisible();
    seen.add((await page.title()) + (await page.locator('meta[name=description]').getAttribute('content')));
  }
  expect(seen.size).toBe(6);
});

test('addresses: old links, unknown pages, files, and Back keeps your place', async ({ page }) => {
  await page.goto('/#/skills');
  await expect(page).toHaveURL(/\/skills$/);
  await expect(page.locator('h1')).toHaveText('Skills');
  await page.goto('/nope');
  await expect(page.locator('h1')).toHaveText('This page does not exist');
  await page.locator('main').getByRole('link', { name: 'Go to the home page' }).click();
  await expect(page.locator('h1')).toHaveText('Lakshay Vardhan');
  await page.locator('.tree a[href="/routing"]').click();
  await expect(page).toHaveTitle(/Bank routing/);
  await page.locator('main').evaluate((m) => m.scrollTo(0, 400));
  await page.locator('.tree a[href="/backoffice"]').click();
  await expect(page).toHaveTitle(/Back office/);
  expect(await page.locator('main').evaluate((m) => m.scrollTop)).toBe(0);
  await page.goBack();
  await expect.poll(() => page.locator('main').evaluate((m) => m.scrollTop)).toBe(400);
  await run(page, 'mkdir "my notes" && echo hi > "my notes/a b.txt" && open "my notes/a b.txt"');
  await expect(page).toHaveURL(/\/files\/my%20notes\/a%20b\.txt$/);
  await expect(page.locator('.cm-content')).toContainText('hi');
  await expect(page.locator('.tree a[aria-current]')).toHaveCount(1);
});

test('a maker cannot approve their own change', async ({ page }) => {
  await page.goto('/backoffice');
  await page.getByRole('button', { name: 'Try to approve it' }).click();
  await expect(page.getByRole('dialog', { name: 'Try to approve your own change' })).toBeVisible();
  const rate = page.getByTestId('live-rate');
  await page.getByLabel('New rate').fill('9');
  await page.getByRole('button', { name: 'Ask for approval' }).click();
  await expect(page.locator('#approval-status')).toHaveText('Enter a rate from 0 to 5.');
  await page.getByLabel('New rate').fill('1.5');
  await page.getByRole('button', { name: 'Ask for approval' }).click();
  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(page.locator('#approval-status')).toContainText('cannot approve it');
  await expect(rate).toHaveText('1.80%');
  await clean(page);
  await page.getByRole('button', { name: 'Checker', exact: true }).click();
  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(rate).toHaveText('1.50%');
  await expect(page.locator('.audit li').first()).toHaveText('Checker approved 1.50%');
  await page.getByRole('button', { name: 'Maker', exact: true }).click();
  await page.getByLabel('New rate').fill('2');
  await page.getByRole('button', { name: 'Ask for approval' }).click();
  await page.getByRole('button', { name: 'Checker', exact: true }).click();
  await page.getByRole('button', { name: 'Reject' }).click();
  await expect(rate).toHaveText('1.50%');
});

test('search opens pages and files with the keyboard', async ({ page, isMobile }) => {
  await page.goto('/');
  await run(page, 'echo hi > note.txt');
  if (isMobile) await page.getByRole('button', { name: 'Search' }).click();
  else {
    await page.locator('main').focus();
    await page.keyboard.press('Control+k');
  }
  const box = page.getByRole('combobox');
  await expect(box).toBeFocused();
  await clean(page);
  await box.fill('zzz');
  await expect(page.getByText('Nothing matches')).toBeVisible();
  await expect(page.getByRole('option')).toHaveCount(2); // Skills and the resume, as a way on
  for (const [word, label] of [['django', 'Skills'], ['cognizant', 'Experience'], ['cv', 'Download resume']]) {
    await box.fill(word);
    await expect(page.getByRole('option').filter({ hasText: label })).toHaveCount(1);
  }
  await clean(page);
  await box.fill('note');
  await box.press('Enter');
  await expect(page).toHaveURL(/\/files\/note\.txt$/);
  await expect(page.locator('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Search' }).click();
  await box.press('ArrowDown');
  await box.press('Enter');
  await expect(page.locator('.tree a[aria-current]')).toHaveCount(1);
  await page.getByRole('button', { name: 'Search' }).click();
  await box.press('Escape');
  await expect(page.locator('dialog')).toHaveCount(0);
});

test('Run button and Ctrl+Enter run the open file', async ({ page, isMobile }) => {
  await page.goto('/');
  await run(page, `echo 'console.log(6 * 7)' > "my app.js"; open "my app.js"`);
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(page.getByRole('log').locator('.out').last()).toHaveText('42');
  if (isMobile) return;
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.locator('.cm-content').click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('console.log("again")');
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(page.getByRole('log').locator('.out').last()).toHaveText('again');
});

test('command history survives a reload and never holds a token', async ({ page }) => {
  await page.route('https://api.github.com/**', (r) => r.fulfill({ status: 401, json: { message: 'Bad credentials' } }));
  await page.goto('/');
  await run(page, 'echo remembered');
  await run(page, 'touch a.txt');
  await run(page, 'publish a.txt');
  for (let i = 0; i < 3; i++) {
    if ((await cmd(page).getAttribute('type')) === 'password') break;
    await cmd(page).fill('y');
    await cmd(page).press('Enter');
  }
  await expect(cmd(page)).toHaveAttribute('type', 'password');
  await cmd(page).fill('github_pat_secret');
  await cmd(page).press('Enter');
  await expect(cmd(page)).not.toHaveAttribute('type', 'password');
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain('github_pat_secret');
  await page.reload();
  if (!(await cmd(page).isVisible())) await page.locator('.terminal-toggle').click();
  for (let i = 0; i < 3; i++) await cmd(page).press('ArrowUp');
  await expect(cmd(page)).toHaveValue('echo remembered');
});

test('the terminal grows with the keyboard and by dragging', async ({ page, isMobile }) => {
  await page.goto('/');
  await run(page, 'help');
  const edge = page.getByRole('separator', { name: 'Terminal height' });
  const height = () => page.locator('.screen').evaluate((e) => (e as HTMLElement).offsetHeight);
  const before = await height();
  await edge.press('ArrowUp');
  await expect.poll(height).toBeGreaterThan(before + 20);
  if (isMobile) return;
  const now = await height();
  const at = (await edge.boundingBox())!;
  await page.mouse.move(at.x + 200, at.y + 4);
  await page.mouse.down();
  await page.mouse.move(at.x + 200, at.y - 76, { steps: 4 });
  await page.mouse.up();
  expect(Math.abs((await height()) - now - 80)).toBeLessThan(3);
  await page.mouse.move(at.x + 200, 100);
  expect(Math.abs((await height()) - now - 80)).toBeLessThan(3);
});

test('the site\'s own Python files do something when run', async ({ page, isMobile }) => {
  test.skip(isMobile, 'same code as desktop');
  test.setTimeout(60_000);
  for (const [path, output] of [['/routing', 'Bank D: '], ['/backoffice', 'MDR 1.65% approved']]) {
    await page.goto(path);
    await page.getByRole('button', { name: 'Source', exact: true }).click();
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    await expect(page.getByRole('log')).toContainText(output, { timeout: 25_000 });
  }
});
