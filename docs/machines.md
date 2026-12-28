---
title: "Working on your own machines"
permalink: /machines/
---

# Working on your own machines

A coding chat normally works in your container on the server. Some work needs a machine of your own: an iOS app needs Xcode, a program for macOS needs a
Mac, and some folders exist only there. You can connect such a machine, and a chat then works on it as if you had started Claude Code or Codex there
yourself. This holds for chats with Claude, Codex and OpenRouter.

In this version a machine is a Mac. Connecting needs a cbase server with a gateway, and a package of the service that the operator of the server has
signed ([DEPLOY.md](https://github.com/kiyanstenke/cbase/blob/main/DEPLOY.md#machine)).

## What stays where

| On the server | On the machine |
|---|---|
| the chats, their history and your approvals | the files the chat works on |
| the model of an OpenRouter chat, and its key | the commands, and Claude Code and Codex themselves |
| the work, once it came back as branches | the sign-ins of Claude Code and Codex for this machine |

The machine calls the server, never the other way round. You open no port and need no fixed address.

## Connect a machine

1. **In the desktop app:** open "Your machines" in the settings and connect this machine. The app names the account, the server and what a connection lets in,
   and the system asks you once more.
2. **Without the app:** "Your machines" shows a command. Run it on the machine and enter the code it shows. Only confirm a code you see on your own
   machine right now.

A connected machine may do nothing yet. **A connection is not a permission.**

## Allow what may work there

Allow a workspace or a single project. The permission holds only after you confirmed it **at the machine**, or with **an iPhone the machine knows**. A web
page, an agent or somebody with your password cannot confirm it.

To use your iPhone, add it once: the machine shows a code, and you scan it with the cbase app. From then on the app shows what is asked for, and you
confirm with Face ID or Touch ID, also when you are away.

Think of a permission like this: **whoever may work there can read and change what you can**, because the agents run as you. The same holds for whoever
takes over your server. Allow only what you need, and take it back when you are done; taking back needs no confirmation.

## Let a chat work there

Choose the machine where you choose the instance of a chat, for a new chat or for one that has begun. There are two ways:

- **In a copy of the project.** The machine gets the project with all branches and your open changes. The chat works in a folder of its own, and its work
  comes back to the server as branches. Of the files outside of Git the `.env` files go along if you choose nothing else, **with the secrets in them**; the
  dialog names them at the top, before anything moves, and in its list you choose.
- **In a folder that is there.** Nothing is copied, and nothing comes back. Use this for a project that lives on the machine.

An agent can move its own chat to a machine too, and start child chats there, but only on machines that are allowed for its project. For a folder of yours
it asks every time, for a child chat as well. From a copy on one machine it can send a child to another one or to the server, with its commits and open changes;
out of a folder of yours nothing is carried away. The folders cbase keeps there itself, its copies among them, cannot be chosen.

**When the machine is away** (asleep, no network), what runs there goes on as long as the machine is awake, and the chat shows what it missed when the
machine is back. An OpenRouter chat finishes its running command and then waits, because its model works on the server.

**Going on without the machine.** A chat that works in a copy waits for its machine. In the menu of its place you can choose "Go on on the server" instead; the
default for new chats of a project is on its "Instances" tab, with the two times.

- *Away.* If the machine has had no connection for five minutes and the chat has something to do (its turn was cut off, or a message waits), the chat goes on on
  the server, in a folder of its own, with the state that was fetched last. cbase fetches commits and open changes at the end of every turn and every few minutes
  during a long one. The agent is told what may be missing and what this place lacks, and puts what only the machine can do on its task list.
- *Back.* The first thing that happens when the machine is there again is that whatever the chat still had running there ends. When it has been connected for two
  minutes, the turn on the server comes to its end, and the chat goes back into its copy with its commits and open changes. Whatever was in the copy and is not
  part of what the chat goes on with is not mixed in: it stands beside it as a branch, and the history names it. If the copy cannot take the state (a merge is
  open there, a file is in the way), a new copy is made and the old one stays. Only the folder the chat worked in on the server goes back: if it is gone, the
  chat stays and says so.
- *What does not travel.* Ignored files such as a new `.env`, secrets, large files and stashes stay where they were made, on both ways. What was made of them on
  the server is named in the history when the chat goes back, by name only.
- *Together.* Chats that share a copy, such as a chat and its children, move together, also those in the archive. At most one of the two places is worked in at any
  time: the way back begins when none of them works any more, and as long as one does, the others are answered on the server.
- *Waiting all the same.* A chat waits if a workflow is open in it, if nobody is signed in to its provider on the server, or if you stopped the machine or took
  its permission back. After three moves within six hours it stays on the server until you choose the machine; then it goes back into the same copy.
- *Your word counts.* A chat you put on the server stays there, also when the others go back, until you choose its machine. "Wait" and "Stay here" count for all chats
  of the copy.

A machine without a connection that is awake works on until it is back. Services and databases that ran in the copy do not run on the server.

**When the chat comes back** to the server, it goes on in a working folder of its own, on a branch of its own. The project folder on the server stays as it is
until you bring the work in.

## Services and databases

The services of a project run on the machine too, in the folder of the chat. They can be reached from that machine only, unless their start command opens
them to everybody. Compose services get names, volumes and ports of their own, so your own containers stay untouched.

Before the first start the chat asks whether they get the data of the server or start empty. In this version only the data of PostgreSQL is copied; other
databases start empty, and the question says so.

Nothing is installed by itself. If Docker, a program or an image for the processor of your machine is missing, you hear it before anything starts.

## Stop everything

- in the desktop app: "Stop Agents on This Machine" in the menu. It works without a server too;
- in "Your machines": "Stop everything". If the machine is not connected, this takes effect at the next contact;
- in a terminal: `cbase-machine stop`. The command is there if you connected with the command from "Your machines"; the desktop app adds none.

After a stop nothing starts there until you allow it again, at the machine or with an iPhone it knows.

If an administrator locks your cbase account, all your machines are stopped the same way, one that is not connected at its next contact. What you allowed stays
allowed, and once the account is unlocked you start each machine again yourself. If an administrator sets a new password for you, the permissions go too.

A stop reaches everything cbase started there. It does not reach containers an agent started with `docker run`, simulators, or something an agent told the
system to start later.

## Remove a machine

Removing it in "Your machines" first ends what runs there, then fetches the work, and names what could not be fetched. You can also disconnect at the
machine. The sign-ins of Claude Code and Codex then stay for the next time you connect with the same account, unless you choose to remove them. Another
account never gets them.

Your own `~/.claude` and `~/.codex` are never touched: the service has folders of its own.

## Delete a workspace

The folders on your machines stay when you delete their workspace in cbase, and the question before it names them. If you tick it, the copies cbase made go to
the trash of their machines. A machine that is not connected does that at its next contact. A folder of your own is never moved. Databases of a copy in Docker
do not go to the trash: they are deleted with it, except on a machine that hears of it later and on which nothing else is allowed any more; there they stay. What
could not be moved is named afterwards.

## See what ran

The machine keeps a log of everything that was started there, with the command, the chat and the time. The desktop app shows it in the window of the machine, a
terminal with `cbase-machine log`; whether somebody changed it, `cbase-machine verify` says. The server knows only its length and its last line.
