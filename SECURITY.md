# Security

## Report a problem

Use **Security → Report a vulnerability** on GitHub. The report stays private. Please do not open a public issue.

Include the version or commit, the steps, and what an attacker could do. Never include real tokens or passwords.

## Supported versions

Fixes go to the latest release and to `main`.

## What Thira does

- Network tokens and AI keys are encrypted in the database with AES-GCM. The key is a Worker secret.
- Passwords are stored as PBKDF2 hashes with 600,000 rounds. Sign-in attempts are limited.
- Every request checks the workspace, the permission and the account limit.
- Addresses that people type cannot reach private networks.
- A new installation accepts its first account only with the setup code that `npm run deploy` writes on your computer.

## What you need to do

- Keep `SETUP_CODE.txt`, `.env` and `.dev.vars` private. Git ignores them.
- Never change or lose the `MASTER_KEY` secret. It also protects passwords: without it, nobody can sign in and every network must be connected again.
- Never set `ALLOW_PRIVATE_HOSTS` on a public installation. It is for tests on your own computer.
