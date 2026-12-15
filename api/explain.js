// POST /api/explain  {"puzzleId": "trace.extra-item", "answer": "2"}
//   200 {"text": "...", "model": "<model id Nebius returned>", "latencyMs": 812, "usage": {...}}
//
// "Ask why": an open model on Nebius Token Factory explains one of today's puzzles, grounded in
// the puzzle's code, its official answer and its official explanation. The puzzle is looked up
// here, on the server, and the answer must be one the puzzle itself offers (a whole number in its
// range or one of its choices), so visitors can't send their own text to the model: this is not
// an open proxy. The key comes from the environment and is never in the repo.
//
// Vercel-style Node function: default export handler(req, res). It also runs under plain
// node:http (dev-server.mjs), so it only uses statusCode, setHeader and end on res.

import { readFileSync } from 'node:fs';
import path from 'node:path';

const NEBIUS_URL = 'https://api.tokenfactory.nebius.com/v1/chat/completions';
const MAX_ANSWER_LENGTH = 64; // characters
const MAX_BODY_BYTES = 2048;
const UPSTREAM_TIMEOUT_MS = 25_000;
const RATE_LIMIT = { windowMs: 60_000, max: 20 }; // per client IP, per warm instance (best effort)

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

let puzzlesById;
function loadPuzzles() {
  if (!puzzlesById) {
    let raw;
    try {
      raw = readFileSync(new URL('../puzzles.json', import.meta.url), 'utf8');
    } catch {
      raw = readFileSync(path.join(process.cwd(), 'puzzles.json'), 'utf8');
    }
    puzzlesById = new Map(JSON.parse(raw).puzzles.map((p) => [p.id, p]));
  }
  return puzzlesById;
}

const hits = new Map();
function isRateLimited(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const ip = String(req.headers['x-real-ip'] || '') || forwarded || req.socket?.remoteAddress || '?';
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < RATE_LIMIT.windowMs);
  const limited = recent.length >= RATE_LIMIT.max;
  if (!limited) recent.push(now);
  if (hits.size > 5000) hits.clear(); // keep memory bounded
  hits.set(ip, recent);
  return limited;
}

async function readJsonBody(req) {
  let body;
  try {
    body = req.body; // Vercel parses JSON bodies itself, and throws on invalid JSON
  } catch {
    throw new HttpError(400, 'The request body is not valid JSON.');
  }
  if (body === undefined || body === null) {
    if (req.readableEnded || typeof req[Symbol.asyncIterator] !== 'function') return {};
    const chunks = []; // plain node:http (dev-server.mjs): read the stream, capped
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) throw new HttpError(413, `The request body is over ${MAX_BODY_BYTES} bytes.`);
      chunks.push(chunk);
    }
    body = Buffer.concat(chunks).toString('utf8');
  }
  if (Buffer.isBuffer(body)) body = body.toString('utf8');
  if (typeof body === 'string') {
    if (Buffer.byteLength(body) > MAX_BODY_BYTES) throw new HttpError(413, `The request body is over ${MAX_BODY_BYTES} bytes.`);
    if (!body.trim()) return {};
    try {
      body = JSON.parse(body);
    } catch {
      throw new HttpError(400, 'The request body is not valid JSON.');
    }
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new HttpError(400, 'Send a JSON object: {"puzzleId": "...", "answer": "..."}.');
  }
  return body;
}

// Returns the answer in the puzzle's canonical form, or throws a 4xx.
function checkAnswer(puzzle, value) {
  if (typeof value !== 'string' && typeof value !== 'number') {
    throw new HttpError(400, 'answer is required: a string or a number.');
  }
  const raw = String(value);
  if (raw.length > MAX_ANSWER_LENGTH) {
    throw new HttpError(413, `answer is longer than ${MAX_ANSWER_LENGTH} characters.`);
  }
  const answer = raw.trim();
  if (puzzle.kind === 'integer') {
    const n = /^-?\d+$/.test(answer) ? Number(answer) : NaN;
    if (!Number.isInteger(n) || n < puzzle.min || n > puzzle.max) {
      throw new HttpError(400, `answer must be a whole number from ${puzzle.min} to ${puzzle.max} for this puzzle.`);
    }
    return String(n);
  }
  if (puzzle.kind === 'choice') {
    if (!puzzle.choices.includes(answer)) throw new HttpError(400, "answer must be one of this puzzle's choices.");
    return answer;
  }
  throw new HttpError(500, 'This puzzle has an answer kind the server does not know.');
}

function buildMessages(puzzle, answer, correct) {
  const e = puzzle.explanation;
  const code = puzzle.code.map((line, i) => `${String(i + 1).padStart(2)} | ${line}`).join('\n');
  const system = [
    'You are the coach in Citric, a daily code-puzzle app for programmers. A player has just answered a Python code-tracing puzzle.',
    'The official answer and explanation below were verified by running the code. They are always right: never contradict them, never doubt them, and never offer a different answer.',
    'Use only the code and the facts given. Do not invent behaviour the code does not have.',
    "Trace the code step by step, in at most 5 short numbered steps that end at the official answer. If the player's answer is wrong, finish with one sentence on where their trace most likely went off and the belief that leads there. If it is right, finish with one sentence on the rule worth remembering.",
    'Write at most 120 words of plain text: no headings, no code fences, no bold.',
  ].join('\n');
  const user = [
    `Puzzle: ${puzzle.title}`,
    puzzle.context ? `Setting: ${puzzle.context}` : '',
    `Code (Python 3; the line numbers are not part of the code):\n${code}`,
    `Question: ${puzzle.question.replaceAll('`', '')}`,
    `Official answer: ${puzzle.expression} == ${puzzle.answer}`,
    `Official explanation: ${e.happened} ${e.rule}`,
    `The usual wrong trace: ${e.wrongApproach}`,
    e.walkthrough ? `Official walkthrough:\n${e.walkthrough.map((s) => `- ${s}`).join('\n')}` : '',
    `The player answered: ${answer} (${correct ? 'correct' : `wrong; the official answer is ${puzzle.answer}`}).`,
  ].filter(Boolean).join('\n\n');
  // Qwen3 hybrid models think before answering unless told not to (Qwen's /no_think switch).
  const modelId = process.env.NEBIUS_MODEL_ID || '';
  const noThink = /qwen3/i.test(modelId) && !/instruct/i.test(modelId);
  return [
    { role: 'system', content: system },
    { role: 'user', content: noThink ? `${user}\n\n/no_think` : user },
  ];
}

async function askNebius(messages) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  const started = performance.now();
  let response;
  let data = null;
  try {
    response = await fetch(NEBIUS_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.NEBIUS_API_KEY}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        model: process.env.NEBIUS_MODEL_ID,
        messages,
        temperature: 0.2,
        max_tokens: 1024, // room for a reasoning model's thinking; the reply itself is ~120 words
      }),
      signal: controller.signal,
    });
    data = await response.json().catch(() => null);
  } catch (error) {
    if (error?.name === 'AbortError') throw new HttpError(504, `The model did not answer within ${UPSTREAM_TIMEOUT_MS / 1000} s.`);
    throw new HttpError(502, 'Could not reach Nebius Token Factory.');
  } finally {
    clearTimeout(timer);
  }
  const latencyMs = Math.round(performance.now() - started);

  if (!response.ok) {
    // Log the provider's message for the owner; don't pass it on to visitors.
    console.error(`explain: Nebius answered HTTP ${response.status}:`, JSON.stringify(data)?.slice(0, 500));
    if (response.status === 401 || response.status === 403) throw new HttpError(502, 'Nebius rejected the server key (check NEBIUS_API_KEY).');
    if (response.status === 404) throw new HttpError(502, 'Nebius does not know this model (check NEBIUS_MODEL_ID).');
    if (response.status === 429) throw new HttpError(429, 'The model is busy right now. Try again in a moment.');
    throw new HttpError(502, `Nebius answered HTTP ${response.status}.`);
  }

  const content = data?.choices?.[0]?.message?.content;
  // Reasoning models may wrap their thinking in <think> tags: show only the answer.
  const text = typeof content === 'string' ? content.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim() : '';
  if (!text) throw new HttpError(502, 'The model returned an empty reply.');
  const model = typeof data.model === 'string' && data.model ? data.model : process.env.NEBIUS_MODEL_ID;
  return { text, model, latencyMs, usage: data.usage ?? null };
}

// MOCK_NEBIUS=1 with no key: a canned reply built from the official explanation, so the whole
// flow can be tested without a key. latencyMs is still measured, not invented.
function mockReply(puzzle, answer, correct) {
  const started = performance.now();
  const e = puzzle.explanation;
  const steps = (e.walkthrough ?? [e.happened]).map((s, i) => `${i + 1}. ${s}`).join('\n');
  const last = correct
    ? `Your answer, ${answer}, is right. ${e.rule.split('. ')[0].replace(/\.$/, '')}.`
    : `You answered ${answer}; the official answer is ${puzzle.answer}. ${e.wrongApproach}`;
  const text = `(Mock reply: no model was called.)\n${steps}\n${last}`;
  return { text, model: 'mock', latencyMs: Math.round(performance.now() - started), usage: null };
}

function send(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(payload));
}

export default async function handler(req, res) {
  try {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      throw new HttpError(405, 'Use POST with a JSON body: {"puzzleId": "...", "answer": "..."}.');
    }
    if (isRateLimited(req)) throw new HttpError(429, 'Too many requests. Try again in a minute.');

    const { puzzleId, answer: rawAnswer } = await readJsonBody(req);
    if (typeof puzzleId !== 'string' || !puzzleId || puzzleId.length > 100) {
      throw new HttpError(400, 'puzzleId is required: one of the ids in puzzles.json.');
    }
    const puzzle = loadPuzzles().get(puzzleId);
    if (!puzzle) throw new HttpError(404, 'Unknown puzzleId: only the puzzles in puzzles.json can be explained.');
    const answer = checkAnswer(puzzle, rawAnswer);
    const correct = answer === puzzle.answer;

    if (!process.env.NEBIUS_API_KEY) {
      if (process.env.MOCK_NEBIUS === '1') return send(res, 200, mockReply(puzzle, answer, correct));
      throw new HttpError(503, 'Ask why is not set up on this server yet (NEBIUS_API_KEY is unset).');
    }
    if (!process.env.NEBIUS_MODEL_ID) throw new HttpError(503, 'Ask why is not set up on this server yet (NEBIUS_MODEL_ID is unset).');

    return send(res, 200, await askNebius(buildMessages(puzzle, answer, correct)));
  } catch (error) {
    if (error instanceof HttpError) return send(res, error.status, { error: error.message });
    console.error('explain: unexpected error', error);
    return send(res, 500, { error: 'Something went wrong on the server.' });
  }
}
