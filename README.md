# Lakshay Vardhan, portfolio

A portfolio that works like a small Python project: each section is a file with a preview and a source view, plus a terminal and a live bank-routing simulator. React, TypeScript and Vite; no backend.

```bash
pnpm install
pnpm dev      # work on it
pnpm build    # type-check, build and pre-render each page to dist/
pnpm test     # browser tests against the build
```

- `src/content.ts` holds all the facts and copy. Edit this to update the site.
- `src/source.ts` holds what the Source view shows.
- `src/lib/routing.ts` is the simulator: discounted Thompson Sampling over made-up banks. It is not Easebuzz's code or data.
- `src/shell.ts` is the terminal's zsh-style shell: `src/syntax.ts` reads what is typed, `src/expand.ts` handles variables, sums and wildcards, and `src/tools.ts` holds sed, diff, printf and the like. `src/disk.ts` is its file system and `src/run.ts` runs Python (Pyodide, from jsDelivr) and JavaScript in an isolated worker. Files a Python program writes are copied back when it ends.
- `src/routes.ts` holds each page's address, title and description.
- `src/Approval.tsx` is the maker-checker demo, with a made-up merchant.
- `scripts/images.mjs` redraws the share image and touch icon.
- `files/` holds extra files shown to every visitor. Files made in the terminal stay in that browser until published.
- `public/Lakshay_Vardhan_Resume.pdf` is the resume visitors download.

## Hosting

`vercel.json` has the build command, addresses and security headers for Vercel. On another host, set `SITE_URL=https://…` when building so canonical links, the share image and the sitemap get full addresses, send `/files/*` to `file.html`, and copy the headers. If the inline theme script in `index.html` changes, its hash in `vercel.json` must change too: the page tests fail until it does.

## Publishing from the terminal

`publish hello.py` commits the file to `files/` in the repo named in `src/content.ts`; `unpublish` removes it. Both ask for a fine-grained GitHub token limited to that repo, with Contents: read and write. The token is held in memory until the page is closed or `logout` is run. The host must rebuild the site on each push for visitors to see the change.

The idea of a portfolio as a code editor was inspired by [aahanabobade.com](https://www.aahanabobade.com/). The design and code here are original.
