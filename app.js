// Citric web demo: today's puzzles, check(), and "Ask why" through an open model.
'use strict';

const KEYWORDS = new Set([
  'and', 'as', 'assert', 'break', 'class', 'continue', 'def', 'del', 'elif', 'else', 'except',
  'False', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'None',
  'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'True', 'try', 'while', 'with', 'yield',
]);
// comment | string | number | name | space | anything else
const TOKEN_RE = /(#.*$)|('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")|(\b\d+(?:\.\d+)?\b)|([A-Za-z_]\w*)|(\s+)|([\s\S])/g;

const solved = new Set();

// Small DOM helper. Strings become text nodes, never HTML.
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat()) {
    if (child !== undefined && child !== null && child !== false) node.append(child);
  }
  return node;
}

// `backticks` in puzzle text become <code>.
function withCode(text) {
  return text.split('`').map((part, i) => (i % 2 ? el('code', {}, part) : part));
}

function highlight(line) {
  const out = [];
  let prevName = '';
  for (const m of line.matchAll(TOKEN_RE)) {
    const [token, comment, string, number, name] = m;
    if (comment) out.push(el('span', { class: 'tok-com' }, comment));
    else if (string) out.push(el('span', { class: 'tok-str' }, string));
    else if (number) out.push(el('span', { class: 'tok-num' }, number));
    else if (name) {
      const callsIt = /^\s*\(/.test(line.slice(m.index + name.length));
      if (KEYWORDS.has(name)) out.push(el('span', { class: 'tok-kw' }, name));
      else if (prevName === 'def' || callsIt) out.push(el('span', { class: 'tok-fn' }, name));
      else out.push(name);
    } else out.push(token);
    if (name) prevName = name;
    else if (token.trim()) prevName = '';
  }
  return out;
}

function codeBlock(puzzle, n) {
  const lines = puzzle.code.map((line, i) =>
    el('span', { class: 'line' }, el('span', { class: 'ln' }, String(i + 1)), ...highlight(line), '\n'));
  return el('figure', { class: 'code', tabindex: '0', 'aria-label': `Puzzle ${n} code, Python, ${puzzle.code.length} lines` },
    el('pre', {}, el('code', {}, lines)));
}

function answerOptions(puzzle, n) {
  const values = puzzle.kind === 'integer'
    ? Array.from({ length: puzzle.max - puzzle.min + 1 }, (_, i) => String(puzzle.min + i))
    : puzzle.choices;
  return el('div', { class: `options options--${puzzle.kind === 'integer' ? 'int' : 'choice'}` },
    values.map((value, i) => {
      const id = `p${n}-opt${i}`;
      return el('div', { class: 'opt' },
        el('input', { type: 'radio', name: `p${n}-answer`, id, value }),
        el('label', { for: id }, el('span', { class: 'value' }, value), el('span', { class: 'mark', 'aria-hidden': 'true' })));
    }));
}

function explanationBlock(e) {
  const part = (title, body) => [el('h4', {}, title), body];
  return el('section', { class: 'explanation', 'aria-label': 'Official explanation' },
    part('// what happened', el('p', {}, withCode(e.happened))),
    e.walkthrough ? part('// step by step', el('ol', {}, e.walkthrough.map((s) => el('li', {}, s)))) : null,
    part('// the rule', el('p', {}, e.rule)),
    part('// the tempting wrong answer', el('p', {}, e.wrongApproach)),
    part('// in real systems', el('p', {}, e.engineering)));
}

function updateProgress() {
  document.getElementById('solved').textContent = String(solved.size);
}

function renderPuzzle(puzzle, index, total) {
  const n = index + 1;
  const titleId = `p${n}-title`;
  const hint = el('p', { class: 'pick-hint', 'aria-live': 'polite' });
  const checkButton = el('button', { type: 'submit', class: 'btn btn-primary' }, 'check', el('span', { class: 'paren' }, '()'));
  const fieldset = el('fieldset', {},
    el('legend', { class: 'question' }, withCode(puzzle.question)),
    answerOptions(puzzle, n));
  const form = el('form', { class: 'answer-form', novalidate: true },
    fieldset,
    el('div', { class: 'actions' }, checkButton, hint));
  const result = el('div', { class: 'result', tabindex: '-1', hidden: true });

  const card = el('article', { class: 'puzzle', 'aria-labelledby': titleId },
    el('p', { class: 'puzzle-meta' }, `${String(n).padStart(2, '0')}/${String(total).padStart(2, '0')} · trace · entry`),
    el('h3', { id: titleId }, puzzle.title),
    el('ul', { class: 'tags', 'aria-label': 'Concepts' }, puzzle.concepts.map((c) => el('li', {}, c))),
    puzzle.context ? el('p', { class: 'context' }, withCode(puzzle.context)) : null,
    codeBlock(puzzle, n),
    form,
    result);

  form.addEventListener('change', () => { hint.textContent = ''; });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const picked = form.querySelector('input[type=radio]:checked');
    if (!picked) {
      hint.textContent = 'Pick an answer first.';
      return;
    }
    check(puzzle, form, fieldset, picked, result);
  });
  return el('li', {}, card);
}

function check(puzzle, form, fieldset, picked, result) {
  const answer = picked.value;
  const correct = answer === puzzle.answer;

  for (const input of fieldset.querySelectorAll('input')) {
    const label = input.nextElementSibling;
    const mark = label.querySelector('.mark');
    if (input.value === puzzle.answer) {
      label.classList.add('is-answer');
      mark.textContent = '✓';
      label.append(el('span', { class: 'sr-only' }, ' (correct answer)'));
    } else if (input === picked) {
      label.classList.add('is-wrong');
      mark.textContent = '✗';
      label.append(el('span', { class: 'sr-only' }, ' (your answer)'));
    }
  }
  fieldset.disabled = true;
  form.querySelector('.actions').hidden = true;

  const verdict = correct
    ? el('div', { class: 'verdict ok' },
        el('p', { class: 'verdict-title' }, '✓ Correct'),
        el('p', { class: 'verdict-detail' }, el('code', {}, `${puzzle.expression} == ${puzzle.answer}`)))
    : el('div', { class: 'verdict bad' },
        el('p', { class: 'verdict-title' }, '✗ Not quite'),
        el('p', { class: 'verdict-detail' }, 'You said ', el('code', {}, answer), '. ', el('code', {}, `${puzzle.expression} == ${puzzle.answer}`), '.'));

  const askButton = el('button', { type: 'button', class: 'btn btn-secondary' }, 'Ask why (open model)');
  const out = el('div', { class: 'why-out', 'aria-live': 'polite' });
  askButton.addEventListener('click', () => askWhy(puzzle, answer, askButton, out));

  result.replaceChildren(
    verdict,
    explanationBlock(puzzle.explanation),
    el('div', { class: 'why' }, askButton, out));
  result.hidden = false;
  result.focus();

  if (correct) {
    solved.add(puzzle.id);
    updateProgress();
  } else {
    document.dispatchEvent(new CustomEvent('citric:wrong', { detail: { puzzleId: puzzle.id } }));
  }
}

async function askWhy(puzzle, answer, button, out) {
  button.disabled = true;
  out.setAttribute('aria-busy', 'true');
  out.replaceChildren(el('p', { class: 'why-status' }, 'Asking the open model…'));
  try {
    const response = await fetch('/api/explain', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ puzzleId: puzzle.id, answer }),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data || typeof data.text !== 'string') {
      throw new Error((data && data.error) || `The server answered HTTP ${response.status}.`);
    }
    const tokens = data.usage && Number.isFinite(data.usage.total_tokens) ? data.usage.total_tokens : null;
    out.replaceChildren(
      el('p', { class: 'badge' },
        el('span', { 'aria-hidden': 'true' }, `⚡ ${data.model} · ${data.latencyMs} ms`),
        tokens !== null ? el('span', { class: 'usage', 'aria-hidden': 'true' }, `· ${tokens} tokens`) : null,
        el('span', { class: 'sr-only' }, `Answered by ${data.model} in ${data.latencyMs} milliseconds.`)),
      el('p', { class: 'why-text' }, data.text));
  } catch (error) {
    out.replaceChildren(el('p', { class: 'why-error' }, `Couldn't get an explanation: ${error.message}`));
  } finally {
    button.disabled = false;
    out.removeAttribute('aria-busy');
  }
}

// A wrong answer wakes the boss: a WARNING alert that flashes and shakes for a moment.
let bossTimer;
document.addEventListener('citric:wrong', () => {
  const alert = document.getElementById('boss-alert');
  if (!alert) return;
  alert.hidden = true;
  void alert.offsetWidth; // restart the animations
  alert.hidden = false;
  clearTimeout(bossTimer);
  bossTimer = setTimeout(() => { alert.hidden = true; }, 1800);
});

async function main() {
  const list = document.getElementById('puzzles');
  try {
    const response = await fetch('puzzles.json', { cache: 'no-cache' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const { puzzles } = await response.json();
    document.getElementById('total').textContent = String(puzzles.length);
    list.replaceChildren(...puzzles.map((p, i) => renderPuzzle(p, i, puzzles.length)));
  } catch (error) {
    list.replaceChildren(el('li', { class: 'loading' }, `Couldn't load today's puzzles (${error.message}). Reload to try again.`));
  }
}

main();
