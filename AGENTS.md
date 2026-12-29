# AGENTS.md

Seneschal is a Windows desktop app to prepare and run Vampire: Dark Ages campaigns.

## Never

- Send hidden names, hidden stats, notes or other secrets to the TV window, not even unrendered. It only receives `tvView.ts`.

## Code

- Code, comments and identifiers in English; interface in Spanish, with every string in `src/ui/strings.ts`.
- `src/core` is pure TypeScript, without Tauri or React. `src/main` owns the state, in a worker of the DM window, and both windows subscribe to it.
- `src/tauri` is the shell, in Rust: files, windows, media and printing. It knows nothing of campaigns or rules. Only the DM window may call it for them.
- Works offline, apart from YouTube.
- Both windows must look right at any size and shape. Use `rem` and container queries, not the sizes of one screen.
- Campaign files stay readable with clean diff.

## Interface

- Excellent, calm and distinctive, Dark Medieval. Show less rather than more.
- One action for anything frequent, with a keyboard route. No confirmation dialogs: undo instead.

## Working

- After each stage, run the app, fix what looks wrong, stop, and say briefly what can be tried.
