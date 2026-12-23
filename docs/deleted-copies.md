---
title: "cbase: getting work back from a deleted copy"
permalink: /deleted-copies/
---

# Getting work back from a deleted copy

Before cbase deletes a copy of a project it saves what was written in it. Most of it is ordinary git in the main instance; the rest
lies in a backup folder on the server. cbase never deletes that folder, and there is no button for it yet — this page shows the
commands. `<copy>` is the name of the copy, for example `k1`.

## In the repos of the main instance

| What | Where |
| --- | --- |
| branches | `copy/<copy>/<branch>` |
| open changes and new files | `copy/<copy>/wip`, of a worktree `copy/<copy>/wip-<worktree>` |
| stashes, commits only the reflog knew, changes a stopped rebase put aside | `copy/<copy>/stash-<n>`, `reflog-<n>`, `autostash-<n>` |
| tags and other refs, notes | tags `copy/<copy>/<tag>`, notes `copy/<copy>/<ref>` |

```sh
git branch --list 'copy/k1/*'                     # what is there
git checkout copy/k1/wip -- path/to/file          # one file of the open work
git cherry-pick -n copy/k1/stash-0 -m 1           # a stash
```

## In the backup folder

What no commit in the main instance can hold lies in `copies-backup/<project id>/<copy>/` below the data folder of the user's
container (`/home/agent/cbase/data` in the published image). The message about the deletion names the full path. Copy the files to
where you need them, for example with
`docker cp cbase-u-<user id>:/home/agent/cbase/data/copies-backup/<project id>/k1 .`

**`n0.bundle`, `n1.bundle`, …** — one per repo the copy had and the main instance does not, submodules included.

```sh
git clone n0.bundle restored && cd restored
git fetch ../n0.bundle 'refs/*:refs/*' --update-head-ok   # stashes, open work, everything besides the branches
git for-each-ref refs/cbase                               # refs/cbase/wip/clone is the open work of the repo
git checkout refs/cbase/wip/clone -- .                    # bring it into the folder
```

A repo cloned with `--depth` has a file `n0.shallow` next to its bundle. `git clone` cannot read such a bundle; do this instead:

```sh
git init restored && cp n0.shallow restored/.git/shallow && cd restored
git fetch ../n0.bundle 'refs/*:refs/*' --update-head-ok
git checkout main                                          # or another branch from: git branch
```

**`open.tar`** — files no commit holds: files in no repo, files the agent was not allowed to read, repos git could not read. The
paths are relative to the project folder; `worktrees/…` are worktrees outside of it.

```sh
tar -tf open.tar                            # what is in it
tar -xf open.tar -C /some/empty/folder      # unpack it next to the project first, not over it
```

If a repo lies in it as a folder with its own `.git`, run `git init` once in the unpacked folder: a tar of files does not hold the
empty folders git expects there, and `git init` adds them without changing anything else.

**`ignored.tar`** — only if the copy was deleted together with its project or workspace: the files git ignores, without dependency
folders such as `node_modules`.

## If a copy was deleted anyway

If something cannot be saved, cbase stops and keeps the copy. A person can then choose “Delete anyway”: cbase still saves every repo,
branch and file it can, and the message about the deletion names what it could not save. That part is gone.
