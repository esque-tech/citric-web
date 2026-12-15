# Citric: daily code puzzles that wash the rust off

Citric is a daily code-puzzle app for iPhone. Each day brings a few short puzzles: trace what a
piece of code does, patch a bug, find the input that breaks a function. They exercise the habits
real engineering runs on: aliasing, off-by-one slices, retries that multiply. Every official answer
is checked by running the code.

This repo is a small public web demo of Citric's main feature, **Today's puzzles**: three
entry-level Trace puzzles from the app's library, free, with no login and no paywall. Read the
Python, pick what you think it leaves behind, press `check()`, and read the official explanation:
what happened, step by step, the rule, the tempting wrong answer, and where it bites in real
systems. A wrong `check()` wakes the day's boss, the Mine Lurker.

## Run it locally

You need Node 20 or later. There is nothing to install and no build step.

```sh
node dev-server.mjs        # or: npm run dev
```

Open http://127.0.0.1:3000 (set `PORT` to change it). `dev-server.mjs` serves the static files the
way Vercel does.

## Deploy

Import the repo into Vercel as is: framework preset "Other", no build command, no environment
variables. The page's `<head>` holds the placeholder comment `<!-- MERRY_SHIPMAS_COUNTER -->` where
the visitor-counter script line goes.

## Files

| File | Purpose |
|---|---|
| `index.html`, `styles.css`, `app.js` | The page: today's puzzles, `check()`, and the official explanation. Plain HTML, CSS and JS, no external fonts or CDNs. |
| `puzzles.json` | The three puzzles: id, title, concepts, Python code, question, answer and its kind, choices, official explanation. |
| `library.json` | The index of the app's 319 puzzles: id, title, family, difficulty and concepts (no code or answers). |
| `dev-server.mjs` | A tiny local server with no dependencies. |
| `assets/mine-lurker.png` | The Mine Lurker, the app's day-one boss (pixel art from the app). A wrong `check()` wakes it: a red WARNING flashes and the sprite shakes, without motion when the system asks for reduced motion. |

The three puzzles are `trace.extra-item`, `trace.keep-zero` and `trace.during-the-outage`. In the
app each asks two questions; the demo asks the one that carries the trap.
