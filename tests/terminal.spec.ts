import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const cmd = (page: Page) => page.locator('#cmd');
const log = (page: Page) => page.getByRole('log');
async function run(page: Page, line: string) {
  if (!(await cmd(page).isVisible())) await page.locator('.terminal-toggle').click();
  await cmd(page).fill(line);
  await cmd(page).press('Enter');
}
const editor = (page: Page, name: string) => page.getByRole('textbox', { name: `Contents of ${name}` });
const text = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('my-files') ?? '{}'));

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
});

test('Python, Java and JavaScript indent as they do in an IDE', async ({ page, isMobile }) => {
  const type = async (file: string, keys: string[]) => {
    await run(page, `nano ${file}`);
    await expect(editor(page, file)).toBeFocused();
    for (const k of keys) {
      await (/^(Enter|Backspace|Escape|Tab)$/.test(k) ? page.keyboard.press(k) : page.keyboard.type(k));
      // Android keys arrive late by design; leave the gap a fast typist would.
      if (isMobile) await page.waitForTimeout(120);
    }
  };
  await type('hello.py', ['def hi(name):', 'Enter', 'if name:', 'Enter', 'return name', 'Enter', 'Backspace', 'return None']);
  await type('Hello.java', ['public class Hello {', 'Enter', 'public static void main(String[] args) {', 'Enter', 'int x = 1;', 'Enter', 'x++;']);
  await type('app.js', ['function hi() {', 'Enter', 'return [1];']);
  await type('t.py', ['Tab', 'x']);
  await expect.poll(() => text(page)).toEqual({
    'hello.py': 'def hi(name):\n    if name:\n        return name\n    return None',
    'Hello.java': 'public class Hello {\n    public static void main(String[] args) {\n        int x = 1;\n        x++;\n    }\n}',
    'app.js': 'function hi() {\n  return [1];\n}',
    't.py': '    x',
  });
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes[0].html}`)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeFocused();
});

test('files survive a reload, show as text only, and stay private', async ({ page, browser }) => {
  await run(page, `mkdir src && echo '<img src=x onerror=alert(1)>' > src/a.html && open src/a.html`);
  await expect(page.locator('.cm-content')).toContainText('onerror');
  await page.reload();
  await expect(page.locator('.cm-content')).toContainText('onerror');
  await expect(page.locator('main img')).toHaveCount(0);
  await expect(page.locator('.tree a[aria-current]')).toHaveAttribute('title', 'src/a.html');
  await run(page, 'echo more >> src/a.html');
  await expect(page.locator('.cm-content')).toContainText('more');
  const download = page.waitForEvent('download');
  await run(page, 'download src/a.html');
  expect((await download).suggestedFilename()).toBe('a.html');
  await run(page, 'rm -r src');
  await expect(page.locator('h1')).toHaveText('No file called a.html');
  await run(page, 'undo');
  await expect(page.locator('.cm-content')).toContainText('onerror');
  const other = await (await browser.newContext()).newPage();
  await other.goto(page.url());
  await expect(other.locator('h1')).toHaveText('No file called a.html');
});

test('keys: history, Tab, Ctrl+C, Ctrl+U, Ctrl+L and !!', async ({ page }) => {
  await run(page, 'echo first');
  await run(page, '!!');
  await expect(log(page).locator('.out').last()).toContainText('first');
  await cmd(page).press('ArrowUp');
  await expect(cmd(page)).toHaveValue('echo first');
  await cmd(page).press('Control+u');
  await expect(cmd(page)).toHaveValue('');
  await cmd(page).fill('cat READ');
  await cmd(page).press('Tab');
  await expect(cmd(page)).toHaveValue('cat README.md ');
  await cmd(page).press('Control+c');
  await expect(log(page)).toContainText('cat README.md ^C');
  await expect(cmd(page)).toHaveValue('');
  await cmd(page).press('Control+l');
  await expect(log(page).locator('pre')).toHaveCount(0);
  await run(page, 'cd projects');
  await expect(page.locator('form .prompt')).toHaveText('lakshay@portfolio projects %');
  await run(page, 'open skills.toml');
  await expect(page.locator('h1')).toHaveText('Skills');
  await expect(cmd(page)).toBeFocused();
});

test('says so when the browser cannot store a file', async ({ page }) => {
  await run(page, 'nano a.py');
  await expect(editor(page, 'a.py')).toBeFocused();
  await page.evaluate(() => { Storage.prototype.setItem = () => { throw new Error('full'); }; });
  await page.keyboard.type('x');
  await expect(page.locator('#write-status')).toContainText('Not saved');
  await run(page, 'touch b.py');
  await expect(log(page)).toContainText('no room');
});

test('node runs code, loads local files and cannot reach the site', async ({ page }) => {
  await run(page, `echo 'module.exports = (n) => n * 2' > lib.js; echo 'console.log(require("./lib")(21), { a: [1, "b"] }, process.argv.slice(2)); setTimeout(() => console.log("later"), 50)' > app.js; node app.js x`);
  await expect(log(page)).toContainText("42 { a: [ 1, 'b' ] } [ 'x' ]");
  await expect(log(page).locator('.out').last()).toHaveText('later');
  await run(page, `node -e 'console.log(self.origin, typeof localStorage, typeof document)'`);
  await expect(log(page)).toContainText('null undefined undefined');
  await run(page, `node -e 'null.x' || echo failed`);
  await expect(log(page)).toContainText('Uncaught TypeError');
  await expect(log(page)).toContainText('failed');
  await run(page, `node -e 'while (true) {}'`);
  await page.waitForTimeout(300);
  await cmd(page).press('Control+c');
  await run(page, 'echo alive');
  await expect(log(page).locator('.out').last()).toContainText('alive');
  await expect.poll(() => page.workers().length).toBe(0); // the endless loop really ended
});

test('python3 runs files, imports, piped input and shows clean errors', async ({ page }) => {
  test.setTimeout(60_000);
  await run(page, `echo 'def hi(n): return f"Hello, {n}"' > greet.py; echo 'from greet import hi' > main.py; echo 'import sys; print(hi(input()), sys.argv[1:])' >> main.py; echo Asha | python3 main.py a b`);
  await expect(log(page)).toContainText("Hello, Asha ['a', 'b']", { timeout: 40_000 });
  await run(page, `python3 -c 'print(1/0)'`);
  await expect(log(page)).toContainText('ZeroDivisionError', { timeout: 40_000 });
  expect(await log(page).innerText()).not.toContain('_main');
});

test('Python can ask questions, and keeps the files it writes', async ({ page }) => {
  test.setTimeout(60_000);
  await run(page, 'touch old.txt keep.txt');
  await run(page, `echo 'import os; name = input("Name? "); print("Hello,", name); open("out.txt", "w").write(name); os.remove("old.txt"); open("README.md", "a").write("x")' > ask.py; python3 ask.py`);
  await expect(page.locator('form .prompt')).toHaveText('Name? ', { timeout: 40_000 });
  await run(page, 'Asha');
  await expect(log(page)).toContainText('Hello, Asha');
  await expect(log(page)).toContainText('README.md: not saved. Read-only file');
  await expect(page.locator('form .prompt')).toHaveText('lakshay@portfolio ~ %');
  const files = await text(page);
  expect(files['out.txt']).toBe('Asha');
  expect(Object.keys(files).sort()).toEqual(['ask.py', 'keep.txt', 'out.txt']);
  await run(page, `python3 -c 'input("Again? ")'`);
  await expect(page.locator('form .prompt')).toHaveText('Again? ', { timeout: 40_000 });
  await cmd(page).press('Control+d');
  await expect(log(page)).toContainText('EOFError');
});

test('publish asks first, hides the token and sends the right request', async ({ page }) => {
  const calls: { method: string; url: string; auth: string; body: any }[] = [];
  let reply = 201;
  await page.route('https://api.github.com/**', async (r) => {
    const q = r.request();
    if (q.method() !== 'OPTIONS') calls.push({ method: q.method(), url: q.url(), auth: q.headers().authorization, body: q.postDataJSON() });
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (q.method() === 'GET') return r.fulfill({ status: 404, headers, json: {} });
    return r.fulfill({ status: q.method() === 'OPTIONS' ? 204 : reply, headers, json: {} });
  });
  await run(page, 'echo "नमस्ते" > hi.py; publish hi.py');
  await run(page, 'n');
  await expect(log(page)).toContainText('Nothing changed');
  expect(calls).toEqual([]);

  await run(page, 'publish hi.py');
  await run(page, 'y');
  await expect(cmd(page)).toHaveAttribute('type', 'password');
  await run(page, 'secret-token');
  await expect(log(page)).toContainText('Published hi.py');
  const put = calls.find((c) => c.method === 'PUT')!;
  expect(put.url).toBe('https://api.github.com/repos/nickamma-kahika/portfolio/contents/files/hi.py');
  expect(put.auth).toBe('Bearer secret-token');
  expect(put.body).toMatchObject({ message: 'Add hi.py', branch: 'main' });
  expect(Buffer.from(put.body.content, 'base64').toString()).toBe('नमस्ते\n');
  expect(await page.evaluate(() => document.body.innerText + JSON.stringify(localStorage) + JSON.stringify(sessionStorage))).not.toContain('secret-token');
  await cmd(page).press('ArrowUp');
  await expect(cmd(page)).toHaveValue('publish hi.py');

  reply = 401;
  await run(page, 'publish hi.py');
  await run(page, 'y');
  await expect(log(page)).toContainText('did not accept that token');
  await run(page, 'logout');
  await expect(log(page)).toContainText('No token is held');
});

test('commands of several lines: for> prompts, history and pasting', async ({ page }) => {
  await run(page, 'for i in 1 2');
  await expect(page.locator('form .prompt')).toHaveText('for>');
  await cmd(page).fill('do echo "n$i"; done');
  await cmd(page).press('Enter');
  await expect(log(page).locator('.out').last()).toHaveText('n2');
  await cmd(page).press('ArrowUp');
  await expect(cmd(page)).toHaveValue('for i in 1 2\ndo echo "n$i"; done');
  await cmd(page).press('Control+u');
  await run(page, 'if true\nthen echo pasted\nfi');
  await expect(log(page).locator('.out').last()).toHaveText('pasted');
  await run(page, 'echo "open');
  await expect(page.locator('form .prompt')).toHaveText('dquote>');
  await cmd(page).press('Control+c');
  await expect(page.locator('form .prompt')).toHaveText('lakshay@portfolio ~ %');
  await cmd(page).fill('echo typed');
  for (const theme of ['light', 'dark']) {
    await page.evaluate((x) => (document.documentElement.dataset.theme = x), theme);
    const style = (sel: string) => page.locator(sel).last().evaluate((e) => [getComputedStyle(e).color, getComputedStyle(e).fontFamily]);
    expect(await style('#cmd')).toEqual(await style('.screen pre.in'));
  }
  const { violations } = await new AxeBuilder({ page }).include('.terminal').analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
});

test('an endless loop leaves the page usable and stops with Ctrl+C; shell scripts run', async ({ page }) => {
  await run(page, 'while true; do echo again; done');
  await expect(log(page)).toContainText('again');
  await cmd(page).press('Control+c');
  await run(page, `printf 'read -p "Name? " n\necho "hi $n"\n' > hi.sh; open hi.sh`);
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(page.locator('form .prompt')).toHaveText('Name?');
  await expect(cmd(page)).toBeFocused(); // the Run button had it
  await page.keyboard.type('Asha');
  await page.keyboard.press('Enter');
  await expect(log(page).locator('.out').last()).toHaveText('hi Asha');
});
