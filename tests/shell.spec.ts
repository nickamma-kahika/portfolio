import { expect, test } from '@playwright/test';
import { copyOwn, Disk, type Own } from '../src/disk';
import { complete, newSession, prompt, runLine, type Host } from '../src/shell';

// The shell has no page in it, so these run without a browser.
test.skip(({ isMobile }) => isMobile, 'same code on every screen');

function setup(published: [string, string][] = [], typed: string[] = []) {
  let own: Own = { files: new Map(), dirs: new Set() };
  const shipped = new Map(published);
  const s = newSession();
  const opened: string[] = [];
  const h = {
    current: () => new Disk(shipped, own),
    change: (edit) => { const next = copyOwn(own); edit(new Disk(shipped, next)); own = next; },
    open: (p, e) => void opened.push(`${e ? 'edit' : 'read'} ${p}`),
    openUrl: (u) => void opened.push(u), clear: () => {}, theme: () => {}, download: () => {}, forgetToken: () => false,
    read: async (p) => (opened.push(`ask ${p}`), typed.shift() ?? null), exit: () => void opened.push('exit'),
    run: async (_l, _n, code, args, _c, stdin, say) => (say(`${code}|${args}|${stdin}`), 0),
    publish: async (paths, _r, say) => (say(paths.join(',')), 0),
  } satisfies Host;
  const sh = async (line: string) => {
    let text = '';
    s.history.push(line);
    await runLine(line, s, h, (t) => (text += t));
    return text;
  };
  return { sh, s, h, opened };
}

test('folders: mkdir, cd, pwd, ls, rmdir', async () => {
  const { sh, s } = setup();
  expect(await sh('pwd')).toBe('/Users/lakshay\n');
  expect(await sh('mkdir -p a/b && cd a/b && pwd')).toBe('/Users/lakshay/a/b\n');
  expect(prompt(s)).toBe('lakshay@portfolio b %');
  expect(await sh('cd - && ls a')).toBe('b\n');
  expect(await sh('cd ../..')).toContain('not permitted');
  expect(await sh('cd nope')).toBe('cd: no such file or directory: nope\n');
  expect(await sh('cd README.md')).toContain('not a directory');
  expect(await sh('mkdir a')).toContain('File exists');
  expect(await sh('mkdir x/y')).toContain('No such file or directory');
  expect(await sh('rmdir a')).toContain('not empty');
  expect(await sh('rmdir a/b a; ls a')).toContain('No such file');
  expect(await sh('ls')).toContain('README.md\ncontact.sh\nexperience.log\nprojects\nskills.toml');
});

test('files: redirects, cp, mv, rm, undo and read-only pages', async () => {
  const { sh } = setup([['live.py', 'x']]);
  expect(await sh('echo one > n.txt; echo two >> n.txt; cat n.txt')).toBe('one\ntwo\n');
  await sh('mkdir d; cp n.txt d; mv n.txt d/m.txt');
  expect(await sh('ls d')).toBe('m.txt\nn.txt\n');
  expect(await sh('cp d e')).toContain('-r');
  expect(await sh('cp -r d e; ls e')).toBe('m.txt\nn.txt\n');
  expect(await sh('mv e f; ls f; ls e')).toBe('m.txt\nn.txt\nls: e: No such file or directory\n');
  expect(await sh('mv f f/g')).toContain('inside itself');
  expect(await sh('rm d')).toContain('Use -r');
  await sh('rm -r d');
  expect(await sh('cat d/m.txt')).toContain('No such file');
  expect(await sh('undo; cat d/m.txt')).toContain('one\ntwo');
  expect(await sh('rm f/*.txt; ls f')).toBe('');
  for (const bad of ['rm README.md', 'echo x > README.md', 'mv README.md z', 'rm -r projects', 'nano README.md']) expect(await sh(bad)).toContain('Read-only');
  expect(await sh('rm live.py')).toContain('unpublish');
  expect(await sh('echo y > nope/x')).toContain('No such file or directory: nope/x');
  expect(await sh('touch "my file.txt" && ls *file*')).toBe('my file.txt\n');
  expect(await sh('touch __proto__ && ls __proto__')).toBe('__proto__\n');
});

test('pipes, quotes, variables and operators', async () => {
  const { sh } = setup();
  expect(await sh(`echo "b;|&& c" 'd  e' f\\ g # note`)).toBe('b;|&& c d  e f g\n');
  await sh('echo b > l; echo a >> l; echo b >> l');
  expect(await sh('cat l | sort | uniq -c')).toBe('   1 a\n   2 b\n');
  expect(await sh('sort -ru l | head -n 1')).toBe('b\n');
  expect(await sh('grep -n b l')).toBe('1:b\n3:b\n');
  expect(await sh('cat l | wc -l')).toBe('       3\n');
  expect(await sh('grep -c zzz l; echo $?')).toBe('0\n1\n');
  expect(await sh('X=5; echo "$X ${X} \\$X" $HOME ~')).toBe('5 5 $X /Users/lakshay /Users/lakshay\n');
  expect(await sh('false && echo no || echo yes; true || echo no | sort; echo end')).toBe('yes\nend\n');
  expect(await sh('nope')).toBe('zsh: command not found: nope\n');
  expect(await sh('git push')).toContain('does not run in the browser');
  expect(await sh('constructor')).toContain('command not found');
  expect(await sh('ls -z')).toContain('illegal option');
  expect(await sh('echo "a')).toContain('unmatched "');
  expect(await sh('| ls')).toContain('parse error');
  expect(await sh('ls *.zzz')).toContain('no matches found: *.zzz');
  expect(await sh("find . -name '*.py'")).toBe('./projects/backoffice.py\n./projects/routing.py\n');
  expect(await sh('tree projects')).toBe('projects\n├── backoffice.py\n└── routing.py\n');
  expect(await sh('man grep')).toContain('usage: grep');
});

test('programs, publishing and opening get the right input', async () => {
  const { sh, opened } = setup();
  await sh("echo 'print(1)' > a.py; mkdir k; touch k/b.js k/c.js");
  expect(await sh('echo 5 | python3 a.py x y')).toBe('print(1)\n|x,y|5\n');
  expect(await sh('node none.js')).toBe('node: none.js: No such file or directory\n');
  expect(await sh('publish k a.py')).toBe('k/b.js,k/c.js,a.py');
  expect(await sh('publish README.md')).toContain('already part of the site');
  await sh('nano new.java; open a.py; open routing.py');
  expect(opened).toEqual(['edit new.java', 'read a.py', 'read projects/routing.py']);
});

test('Tab completion', async () => {
  const { sh, s, h } = setup();
  await sh('mkdir src; touch src/hello.py src/help.py "src/my file"');
  const tab = (l: string) => complete(l, s, h.current());
  expect(tab('pyth')).toEqual({ line: 'python', choices: [] });
  expect(tab('cat REA').line).toBe('cat README.md ');
  expect(tab('cd sr').line).toBe('cd src/');
  expect(tab('cat src/h').line).toBe('cat src/hel');
  expect(tab('cat src/hel').choices).toEqual(['hello.py', 'help.py']);
  expect(tab('cat src/m').line).toBe('cat src/my\\ file ');
  expect(tab('ls | gre').line).toBe('ls | grep ');
});

// Each of these was compared with the real zsh on a Mac.
test('redirects, heredocs and command output', async () => {
  const { sh } = setup();
  expect(await sh('ls nope 2> err.txt; echo $?; cat err.txt')).toBe('1\nls: nope: No such file or directory\n');
  expect(await sh('{ echo out; nope; } > all 2>&1; wc -l < all')).toBe('       2\n');
  expect(await sh('nope 2>/dev/null || echo $?')).toBe('127\n');
  expect(await sh('cat < missing')).toBe('zsh: no such file or directory: missing\n');
  expect(await sh('cat <<END\none $((1+2)) $(echo two)\nEND')).toBe('one 3 two\n');
  expect(await sh("cat <<'END' > raw\n$HOME\nEND\ncat raw")).toBe('$HOME\n');
  expect(await sh('while read a b; do echo "$b-$a"; done <<< "1 2"')).toBe('2-1\n');
});

test('loops, conditions, functions and sums', async () => {
  const { sh, s } = setup();
  expect(await sh('for i in {1..3}; do [ $i = 2 ] && continue; echo $i; done')).toBe('1\n3\n');
  expect(await sh('i=0; while ((i < 3)); do ((i++)); done; echo $i $((i ** 2)) $((7 / 2))')).toBe('3 9 3\n');
  expect(await sh('if [[ a.py == *.py && ! -f a.py ]]; then echo yes; else echo no; fi')).toBe('yes\n');
  expect(await sh('case x.js in *.py) echo py;; *.js|*.ts) echo js;; esac')).toBe('js\n');
  expect(await sh('hi() { local n=$1; echo "hi $n"; return 3; }; hi Asha; echo $? "[$n]"')).toBe('hi Asha\n3 []\n');
  expect(await sh('f=a/b.tar.gz; echo ${f##*/} ${f%.*} ${#f} ${f/tar/zip} ${none:-other}')).toBe('b.tar.gz a/b.tar 10 a/b.zip.gz other\n');
  expect(await sh('(cd projects; X=1); pwd; echo "[$X]"; echo a | read v; echo $v')).toBe('/Users/lakshay\n[]\na\n');
  expect(await sh('ls *.zzz; echo on; echo *.zzz; echo off')).toBe('zsh: no matches found: *.zzz\non\nzsh: no matches found: *.zzz\n');
  expect(await sh('echo $((1/0))')).toContain('division by zero');
  expect(await sh('f() { f; }; f')).toContain('too many functions');
  expect(s.functions.has('hi')).toBe(true);
  expect(await sh('sleep 1 &')).toContain('background jobs');
});

test('scripts: sh, ./file, source, set -e, exit and arguments', async () => {
  const { sh, opened } = setup();
  await sh("printf '#!/bin/sh\\nset -e\\nfor w in $2; do echo \"$1 $w\"; done\\nfalse\\necho never\\n' > run.sh");
  expect(await sh('sh run.sh a "b c"; echo $?')).toBe('a b\na c\n1\n');
  expect(await sh('./run.sh x y; echo $#')).toBe('x y\n0\n');
  expect(await sh("echo 'V=5; exit 2; echo no' > v; sh v; echo \"$? [$V]\"; echo 'V=6' > v; source v; echo $V")).toBe('2 []\n6\n');
  expect(await sh('sh contact.sh; ./README.md')).toContain('permission denied');
  expect(opened[0]).toMatch(/^mailto:/);
  await sh('exit');
  expect(opened.at(-1)).toBe('exit');
});

test('printf, sed, tr, cut, diff, grep, xargs, seq and alias', async () => {
  const { sh } = setup();
  expect(await sh("printf '%05.1f|%-4s|%s\\n' 3.14159 ab c")).toBe('003.1|ab  |c\n');
  expect(await sh("echo 'john smith' | sed -E 's/([a-z]+) ([a-z]+)/\\2 \\1/'")).toBe('smith john\n');
  expect(await sh("seq 5 | sed -n '2,3p' | tr '\\n' ,")).toBe('2,3,');
  expect(await sh("echo a,b,c | cut -d, -f2-; echo hi | tr a-z A-Z")).toBe('b,c\nHI\n');
  expect(await sh("printf '1\\n2\\n' > p; printf '1\\n3\\n' > q; diff p q; echo $?; sed -i '' s/3/2/ q; diff p q; echo $?")).toBe('2c2\n< 2\n---\n> 3\n1\n0\n');
  expect(await sh("printf 'a+b\\naab\\n' | grep 'a+b'; echo x12 | grep -oE '[0-9]+'")).toBe('a+b\n12\n');
  expect(await sh("echo a b | xargs -n 1 echo got; alias hi='echo hello'")).toBe('got a\ngot b\n');
  expect(await sh('hi you; ll > /dev/null; echo $?; which hi')).toBe('hello you\n0\nhi: aliased to echo hello\n');
  expect(await sh('ls --help')).toContain('usage: ls');
  const short = await sh('help');
  expect(short.split('\n').length).toBeLessThan(20);
  expect(short).not.toContain('publish');
  expect(await sh('help all')).toMatch(/xargs[\s\S]*publish/);
  expect(await sh('contact; projects')).toContain('open routing.py');
});

test('waits for the rest of a command, and asks questions', async () => {
  const { sh, opened } = setup([], ['echo $i', 'done', 'Asha', 'line', null as never]);
  expect(await sh('for i in 1 2; do')).toBe('1\n2\n');
  expect(await sh('read "name?Name: "; echo "hi $name"')).toBe('hi Asha\n');
  expect(await sh('cat > note; cat note')).toBe('line\n');
  expect(opened).toEqual(['ask for> ', 'ask for> ', 'ask Name: ', 'ask ', 'ask ']);
  expect(await sh('echo )')).toContain("parse error near `)'");
  expect(await sh('done')).toContain("parse error near `done'");
});

test('an endless loop can be stopped, and endless output stops itself', async () => {
  const { s, h, sh } = setup();
  let stop = false;
  setTimeout(() => (stop = true), 100);
  await runLine('while true; do :; done', s, h, () => {}, () => stop);
  expect(await sh('x=$(while true; do echo aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa; done)')).toContain('too much output');
  expect(await sh('echo fine')).toBe('fine\n');
});
