---
title: "cbase for iOS: privacy policy"
permalink: /privacy/
---

# cbase for iOS: privacy policy

Last updated: 27 December 2026

cbase for iOS is a client for a cbase server that you, your organisation or someone you trust runs ("your server"). The
developer of the app does not operate a service for it, and the app itself sends nothing to the developer.

## What the app sends, and where

The app talks only to the server address you enter when you sign in. Everything you do in the app — signing in, chats, messages,
files and photos you choose to attach, projects and settings — is sent to your server and stored there, under the rules of
whoever operates it.

Links you tap, for example in a chat, open in your browser (Safari), outside the app. The license, source code and privacy
links in the app's settings open the project's pages on GitHub in your browser as well.

The app connects over https. Plain http is accepted only for servers on your local network; over plain http, what you send
travels unencrypted on that network.

The app contains no analytics, no tracking, no advertising and no third-party SDKs. It does not collect data for the developer
or for anyone else. If you opt in on your device, Apple may share anonymous crash and usage statistics with app developers; this
is Apple's own feature, controlled in the iOS settings under Privacy & Security > Analytics & Improvements.

Your password itself is not sent to a server of version 0.16 or newer, only a proof that you know it (an account from before sends it once
more, at its first sign-in there).

## Logins in the password vault

If you set up the password vault, the app encrypts your logins on your device before it sends them. Your server stores them, but it can read
neither passwords, notes nor the keys for one-time codes. It can read which websites and user names there are, and when a login was used. If you
give a login a standing permission, your server keeps a copy of its password, and of its one-time code key if you choose so, that it can read.

Your server also keeps a log of the vault for up to 180 days. An entry has the time and what happened, and for a login that was used the website, the
user name, the chat and the agent that asked, the name of the device you approved it on, and whether it worked. It never holds a password or a code.

You can open the vault with Face ID or Touch ID. Face ID and Touch ID are handled by iOS; the app never receives your face or fingerprint data.

## On your device

The app keeps on your device what it needs to work: the server address, your session with the server, your preferences, and
drafts of messages you have not sent yet. This data stays on the device; deleting the app removes it.

For the password vault it also keeps which state of the vault it saw last, the name and the account you signed in with last, and which of your logins
have a standing permission, so that a server cannot claim something else without you noticing. If you use Face ID or Touch ID, it keeps half of a key in the iOS
keychain and the other half with the app's data. Deleting the app removes that second half, which makes the first one useless. Neither is part of a backup. Logins are not
stored on the device.

## Notifications

If you allow notifications, the app registers your device's push token with your server. Your server then sends notifications
through the Apple Push Notification service (APNs). A notification may contain the title of a chat and a short excerpt of
its content, for example a question an agent asks you. When an agent uses a login with a standing permission, a notification names the website and
the user name of that login. You can turn notifications off at any time in the iOS settings.

## Your server and AI providers

Which AI providers your server uses, and what they receive, is decided by the operator of your server, not by the app. Messages
you send to an agent are passed by your server to the provider the operator configured. Their terms and privacy policies apply
to that part.

Your server stores the sign-in or key of every provider account you connect. Agents that run in a project's container can read the sign-ins of
all your connected Claude and Codex accounts, not only of the ones the workspace uses. If you choose another account for a workspace, its chats go on
with their previous content under that account.

## Deleting your data

You can delete your account in the app under Settings > Account > Delete account (or Profile > Account). This
removes from your server the account, its workspaces, chats, projects, provider logins and password vault.
Copies of the server's database that the operator keeps, among them those an update of the server puts aside, still hold the account and the
encrypted logins until the copies are removed.
You can also ask the operator of your server to delete it. Deleting the app removes the data kept on your device.

## Children

The app is a tool for software development and is not directed at children.

## Changes and contact

If this policy changes, the new version is published on this page with a new date; the history of the page is public in
the [repository](https://github.com/kiyanstenke/cbase).

Questions about this policy: open an issue at [GitHub](https://github.com/kiyanstenke/cbase/issues). Anything private or security-related: use the private
vulnerability report described in [SECURITY.md](https://github.com/kiyanstenke/cbase/blob/main/SECURITY.md). Questions about the data on your server go
to its operator.
