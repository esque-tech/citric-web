# Citric: daily code puzzles that wash the rust off

Citric is a daily code-puzzle app for iPhone. Each day brings a few short puzzles: trace what a
piece of code does, patch a bug, find the input that breaks a function. They exercise the habits
real engineering runs on: aliasing, off-by-one slices, retries that multiply. Every official answer
is checked by running the code.

This repo is a small public web demo of Citric's main feature, **Today's puzzles**: three
entry-level Trace puzzles from the app's library, free, with no login and no paywall. Read the
Python, pick what you think it leaves behind, press `check()`, and read the official explanation.
Then **Ask why (open model)** has an open model on Nebius Token Factory walk through the trace and
say where a wrong trace probably went off. The reply carries a badge with the model id that
answered and the measured latency, for example `⚡ <model id> · 812 ms`.

## How it uses Nebius Token Factory

The browser posts `{puzzleId, answer}` to `/api/explain`. The function in
[`api/explain.js`](api/explain.js) looks the puzzle up on the server and calls Token Factory's
OpenAI-compatible chat completions endpoint:

- **Endpoint:** `https://api.tokenfactory.nebius.com/v1/chat/completions` (line 16).
- **The call:** `askNebius`, lines 144 to 190. The `fetch` at line 151 sends
  `Authorization: Bearer ${NEBIUS_API_KEY}` (line 154) and `model: process.env.NEBIUS_MODEL_ID`
  (line 159), with `temperature: 0.2` and `max_tokens: 1024` (lines 161 and 162).
- **Latency, model and tokens:** the server times the round trip to Token Factory (line 173) and
  returns `{text, model, latencyMs, usage}` with the model id and token usage that Token Factory
  reports (line 189). The badge on the page shows exactly these values, so the token count can be
  checked against Token Factory's own usage records.
- **Grounding:** `buildMessages` (lines 114 to 142) gives the model the puzzle's code with line
  numbers, the question, the official answer, the official explanation and walkthrough, and the
  player's answer. The model is told to trace step by step in at most about 120 words, to say where
  a wrong trace likely went off, and never to contradict the official answer.

Guardrails, so the endpoint is not an open proxy to the model:

- Only puzzles in `puzzles.json` can be explained: an unknown `puzzleId` gets 404.
- The answer must be one this puzzle offers (a whole number in its range, or one of its choices),
  so visitors can't send their own text to the model. Answers over 64 characters get 413, as do
  request bodies over 2 KB.
- A best-effort limit of 20 requests a minute per IP on each warm instance (429), and no CORS
  headers, so other sites' pages can't read its replies.
- Errors come back as JSON with a clear status: 400, 404, 405, 413 or 429 for bad requests, 502 or
  504 when the model call fails, 503 when the server isn't configured. Token Factory's own error
  messages are logged on the server and not passed on.

## Environment variables

| Name | What it is |
|---|---|
| `NEBIUS_API_KEY` | Your Token Factory API key. Secret: set it in Vercel (Project Settings, Environment Variables) or in a local `.env`. |
| `NEBIUS_MODEL_ID` | The id of an open model from the Token Factory model list, copied exactly as the list shows it. Prefer an instruct (non-reasoning) model: it answers faster. A reasoning model thinks first, inside the 1,024-token budget; for Qwen3 hybrid models the server adds Qwen's `/no_think` switch. |
| `MOCK_NEBIUS` | Optional, for local testing: with `MOCK_NEBIUS=1` and no key, the function returns a canned reply built from the official explanation, with model `mock`. |

**The key is never in this repo.** The function reads it from `process.env` on the server only; the
browser never sees it. `.gitignore` covers every `.env*` file except `.env.example`, which has empty
values.

## Run it locally

You need Node 20 or later (tested with Node 25). There is nothing to install and no build step.

```sh
# Without a key: canned replies, model "mock"
MOCK_NEBIUS=1 node dev-server.mjs          # or: npm run dev:mock

# With a key: real calls to Token Factory
cp .env.example .env                       # then fill in NEBIUS_API_KEY and NEBIUS_MODEL_ID
node --env-file=.env dev-server.mjs
```

Open http://127.0.0.1:3000 (set `PORT` to change it). `dev-server.mjs` serves the static files the
way Vercel does and routes `/api/explain` to the same handler. To try the API directly:

```sh
curl -s -X POST localhost:3000/api/explain -H 'Content-Type: application/json' \
  -d '{"puzzleId": "trace.during-the-outage", "answer": "6"}'
```

## Deploy

Import the repo into Vercel as is: framework preset "Other", no build command. Set
`NEBIUS_API_KEY` and `NEBIUS_MODEL_ID` in the project's environment variables. `vercel.json`
bundles `puzzles.json` with the function. The page's `<head>` holds the placeholder comment
`<!-- MERRY_SHIPMAS_COUNTER -->` where the visitor-counter script line goes.

## Files

| File | Purpose |
|---|---|
| `index.html`, `styles.css`, `app.js` | The page: today's puzzles, `check()`, and Ask why. Plain HTML, CSS and JS, no external fonts or CDNs. |
| `puzzles.json` | The three puzzles: id, title, concepts, Python code, question, answer and its kind, choices, official explanation. |
| `api/explain.js` | The Vercel-style serverless function (`export default handler(req, res)`) that calls Token Factory. |
| `dev-server.mjs` | A tiny local server with no dependencies. |
| `vercel.json` | Includes `puzzles.json` in the function bundle. |
| `assets/mine-lurker.png` | The Mine Lurker, the app's day-one boss (pixel art from the app). A wrong `check()` wakes it: a red WARNING flashes and the sprite shakes, without motion when the system asks for reduced motion. |
| `.env.example` | The environment variables, with empty values. |

The three puzzles are `trace.extra-item`, `trace.keep-zero` and `trace.during-the-outage`. In the
app each asks two questions; the demo asks the one that carries the trap.
