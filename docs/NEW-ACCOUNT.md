# Continuing in a new Claude account

For Matthew. The code, the live site and these notes belong to the GitHub account `pugman100`, not to a
Claude account, so nothing has to be moved. The new Claude only needs access to the repository.

## Steps

1. Check that you can sign in to GitHub as `pugman100` and that its email address (GitHub → Settings → Emails) is one you
   will keep.
2. Merge the pull request that adds these notes, if it is still open.
3. Sign in to Claude with the new account.
4. Connect GitHub at https://claude.ai/connect-github, signed in to GitHub as `pugman100`. If asked, install the Claude GitHub App
   and give it access to `ClientView`.
5. Create a project and add the repository `pugman100/ClientView` in its settings.
6. Send this as the first message:

   > This project continues ClientView, which was built with Claude in another account. Read CLAUDE.md and everything in
   > docs/ first, and save what a future session needs to project memory. Then tell me what is built, what is
   > still open, and what you suggest doing next.

7. When the new Claude answers with the right picture of the project, you can remove the old account's access: on
   GitHub, go to Settings → Applications. Remove it only after the new account works, and check that the new one still does.

## What the repository does not hold

- **The earlier conversations.** Their requests, decisions and results are summed up in these notes, not copied word for word.
- **Your other Claude projects.** The real-estate delivery tool that the stacking rules come from is not in this repository.
  Only the part of its specification that was given to ClientView is here, in [SPEC.md](SPEC.md). If you need that tool, move it
  separately.
- **Your screenshot from the iPhone.** It shows real photos and this repository is public, so it was left out. What it
  showed is described in [BACKLOG.md](BACKLOG.md).
- **Tags stored on your phone or computer.** They live in the browser on each device and are not tied to any Claude account.
  Changing account doesn't touch them, and neither does this repository back them up.

There were no scheduled tasks, secrets, API keys or paid services attached to the project.
