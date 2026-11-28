---
name: project-conventions
description: Arrmy's house rules for code, links and wording. Use when writing or editing anything in src/, test/ or the docs.
user-invocable: false
---

- Use the terms in GLOSSARY.md (Admin, Requester, Request, Media Type, Available...) in code, UI text and commits. Avoid the words it lists under _Avoid_.
- Decision logic lives in pure `src/lib/*rules.ts` modules (`logrules`, `botrules`, `bookrules`, `titlerules`) with tests in `test/`; keep I/O out of them.
- Every link the Discord bot posts goes through `publicUrl` in `src/lib/discord.ts` (`https://<app>.craftyplayz.com`). Never a LAN IP. An app with no published address gets no link.
- Tests run with `npm test` (`node --test`); type-check with `npx tsc --noEmit`.
- Never touch `.env`; add new settings to `.env.example`.
- Other Claude sessions edit this tree at the same time: never `git add -A`, `git commit -a`, `git stash` or `git checkout` over files you did not change.
