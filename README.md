# ecloud

**English** | [Tiếng Việt](README.vi.md)

A Windows drive whose files live on your own Telegram account, encrypted before they leave your PC. On a Mac, the same store opens as a folder to look into.

## What it does

- **A drive in File Explorer.** Every folder and path is there, but the files are not stored on your PC. Opening a file fetches only the pieces being read. Other programs, including AI assistants running on your PC, read it like any other drive.
- **Create, edit, rename and delete** as on a normal disk. If the connection drops or the PC shuts down midway, sending resumes next time.
- **End-to-end encryption** with AES-256-GCM. Telegram sees neither the contents nor the file names.
- **No server and no other account.** The catalogue of file and folder names stays on your PC and is backed up to Telegram automatically, also encrypted.
- [MIT](LICENSE) license.

## Before you start

- This is a personal project, not affiliated with Telegram. If Telegram blocks your account you can lose the whole store, so read [Keep your store safe](#keep-your-store-safe).
- **If you lose the recovery code and your PC breaks, nobody can open your files again.**
- Speed depends on Telegram and your connection. Code projects with thousands of small files are better kept on a real disk.
- Open the store on one Windows PC at a time. A Mac only looks, so it can be open at the same moment.

## Install

You need Windows 10 or 11 and a Telegram account. ecloud asks before installing anything else it needs.

1. Get the code: click **Code → Download ZIP** and extract it, or run `git clone https://github.com/huyhoang-ec/ecloud.git`. Put the folder somewhere permanent.
2. Double-click **`ecloud.cmd`**.

The first time, choose English or Vietnamese, and the ecloud window takes you through each step:

1. Install [Node.js](https://nodejs.org), [WinFsp](https://winfsp.dev) and [rclone](https://rclone.org) if they are missing. All three are free.
2. Create an `API_ID` and `API_HASH`. ecloud opens [my.telegram.org](https://my.telegram.org) and tells you what to do. Telegram requires every user to have their own pair, so this step cannot be skipped.
3. Sign in to Telegram with your phone number and the code it sends you.
4. Store your **recovery code**, then type its last 4 characters to confirm.

The drive then appears, along with an **ecloud** shortcut on your Desktop. From then on, just open the shortcut; it asks nothing more. Closing the ecloud window turns the drive off.

The drive uses the letter `E:`, or the next free one if `E:` is taken. If you move the ecloud folder, run `create-shortcut.cmd` again.

### On a Mac

A Mac can open and copy out everything in the store, but not add or change files. Create the store on Windows first. You need macOS 13.5 or newer.

1. Get the code as above and put the folder somewhere permanent.
2. Open **Terminal**, type `bash` and a space, drag **`ecloud.command`** into the window and press Enter. macOS blocks a double-click on a downloaded script; the shortcut from step 4 does open with a double-click.
3. Answer the questions. ecloud downloads Node.js and rclone for itself if needed, then asks for the `API_ID` and `API_HASH`, your Telegram sign-in and the recovery code.
4. The store appears in Finder as `ecloud-drive` in your home folder, along with an **eCloud** shortcut on your Desktop.

The Mac shows the store as it was when ecloud opened. Close and reopen it to see newer files. While it is open, other accounts on the same Mac may be able to read the store, so do not use it on a shared Mac.

## Keep your store safe

Each time it opens, ecloud checks steps 2 and 3 and reminds you if one is not done.

1. **Keep the recovery code in two places outside this PC**, for example on paper and in a password manager. Never send it in a chat.
2. **Turn on two-step verification** in Telegram: *Settings → Privacy and Security → Two-Step Verification*.
3. **Add a spare account.** In Telegram, open the channel that holds the store (named `ecloud storage` at first), add another account of your own, and make it an admin allowed to post, edit and delete messages and to add admins. This only works while you can still get into your main account.
4. **Keep another copy of anything you cannot afford to lose**, for example on an external disk. If Telegram blocks the channel itself, the spare account cannot get in either.
5. **Do not delete the channel or any message in it.** Each message is a piece of a file.

**If your main account is blocked:** close ecloud, delete `edrive.session` and any `edrive.session-*` files in `%LOCALAPPDATA%\ecloud`, open ecloud again and sign in with the spare account. On a new PC, install as usual, sign in with the spare account and enter the recovery code.

## Using it

- A file you copy in is only certain to be in the store once the window says `Saved to the store`.
- To change the language, the drive letter, or the location or size of the cache, see `.env.example`. The cache holds **decrypted** copies of recently opened files, so keep it where other people cannot read it.
- Your sign-in and the catalogue are in `%LOCALAPPDATA%\ecloud`, or `~/Library/Application Support/ecloud` on a Mac. To stop using ecloud on a PC, delete that folder, then end the session under Devices in Telegram.

**New or broken PC:** install as above. ecloud finds the store on Telegram and asks for the recovery code.

**See the recovery code again** on a PC that already uses the store: `npm run code`

**Deleted or overwrote something by mistake:** the file leaves the drive but its data stays on Telegram and is never cleaned up automatically. Close ecloud, then run:

```
npm run undelete            list the latest deletions
npm run undelete -- 123     bring back number 123
```

**"The store was just used on another PC":** if this PC has no changes of its own, just open ecloud again. If it does, ecloud stops so that no file is lost. Close ecloud on the other PC, copy this PC's new files somewhere else, rename `%LOCALAPPDATA%\ecloud\catalog.db` to keep it, open ecloud to fetch the latest catalogue, then copy those files back in. Files you have no other copy of are still on Telegram, and the renamed catalogue knows where they are.

## For developers

```
npm ci
npm run check
npm test
npm run test:drive
```

`src/words.ts` holds everything the window says in each language, `src/gate.ts` handles sign-in and recovery, `src/catalog.ts` is the catalogue (SQLite), `src/store.ts` handles the folder tree and all reading and writing, and `src/server.ts` is the local WebDAV endpoint that rclone and WinFsp turn into a drive, and `src/mac.ts` holds what a Mac does differently. The tests use a fake Telegram and never touch your store. `test:drive` also creates a real `X:` drive for about a minute. GitHub Actions runs all of this on real Macs and a real Windows PC.

The word `edrive` that remains in the code is the project's old name. **Do not change it**: the encryption keys and the saved session depend on it.
