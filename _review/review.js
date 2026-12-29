// "Request a change" for the preview site. Only runs for someone who opened the personal link.
import { connect, readKey } from './api.js';
import { describe, partAt } from './pick.js';

const key = readKey();
if (key) start(connect(key));

function start(api) {
  const DRAFTS = 'review-drafts';
  const LIMIT = 15 * 1024 * 1024;
  const page = location.pathname.replace(/index\.html$/, '');
  const files = new Map(); // photos wait in memory until they are sent
  let drafts = [];
  try { drafts = JSON.parse(localStorage.getItem(DRAFTS)) ?? []; } catch { /* nothing saved */ }
  let rounds = null;
  let editing = null;
  let picking = false;
  let busy = false;
  let error = '';
  let timer = 0;

  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;inset:0 auto auto 0;z-index:2147483000';
  document.body.append(host);
  const root = host.attachShadow({ mode: 'open' });
  const style = document.createElement('link');
  style.rel = 'stylesheet';
  style.href = new URL('review.css', import.meta.url).href;
  root.append(style);

  /** Builds an element. Text always goes in as text, never as markup. */
  const el = (tag, props = {}, ...children) => {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(props)) {
      if (name === 'on') for (const [event, fn] of Object.entries(value)) node.addEventListener(event, fn);
      else if (name in node && name !== 'style') node[name] = value;
      else node.setAttribute(name, value);
    }
    node.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
    return node;
  };

  const count = el('span', { className: 'count' });
  const label = el('span');
  const open = el('button', { className: 'open', type: 'button', on: { click: () => showPanel() } }, label, count);
  const pins = el('div');
  const panel = el('div', { className: 'panel', hidden: true, role: 'dialog' });
  panel.setAttribute('aria-label', 'Request a change');
  const shield = el('div', { className: 'catch', hidden: true });
  const outline = el('div', { className: 'outline', hidden: true });
  const hint = el('div', { className: 'hint', hidden: true },
    'Tap the part you want changed',
    el('button', { className: 'plain', type: 'button', on: { click: () => compose(null) } }, 'Whole page'),
    el('button', { className: 'plain', type: 'button', on: { click: () => { stopPicking(); showPanel(); } } }, 'Cancel'));
  root.append(pins, shield, outline, hint, panel, open);

  const save = () => {
    try { localStorage.setItem(DRAFTS, JSON.stringify(drafts)); } catch { /* private window */ }
  };

  /* ---------- the button and pins ---------- */

  function refresh() {
    const ready = rounds?.some((r) => r.state === 'ready' && isNew(r));
    const asking = rounds?.some((r) => r.state === 'ask');
    label.textContent = ready ? 'Your changes are ready' : asking ? 'A question for you' : rounds?.some((r) => r.state === 'working') ? 'Working on it' : 'Request a change';
    count.textContent = drafts.length;
    count.hidden = !drafts.length;
    open.hidden = !panel.hidden || picking;
    pins.replaceChildren(...drafts.filter((d) => d.page === page && d.path).map((d) => {
      const pin = el('button', { className: 'pin', type: 'button', on: { click: () => compose(null, d) } }, String(drafts.indexOf(d) + 1));
      pin.setAttribute('aria-label', `Request ${drafts.indexOf(d) + 1}: ${d.text}`);
      pin.draft = d;
      return pin;
    }));
    place();
  }

  function place() {
    for (const pin of pins.children) {
      const target = document.querySelector(pin.draft.path);
      const box = target?.getBoundingClientRect();
      pin.hidden = !box;
      if (box) { pin.style.left = `${box.left + box.width * pin.draft.at.x}px`; pin.style.top = `${box.top + box.height * pin.draft.at.y}px`; }
    }
  }
  addEventListener('scroll', place, { passive: true });
  addEventListener('resize', place);

  /* ---------- picking a part of the page ---------- */

  let target = null;
  function pick() {
    picking = true;
    panel.hidden = true;
    shield.hidden = hint.hidden = false;
    refresh();
  }
  function stopPicking() {
    picking = false;
    shield.hidden = hint.hidden = outline.hidden = true;
    refresh();
  }
  const partUnder = (e) => {
    shield.style.pointerEvents = 'none';
    const part = partAt(e.clientX, e.clientY, host);
    shield.style.pointerEvents = '';
    return part;
  };
  const frame = (part) => {
    outline.hidden = !part;
    if (!part) return;
    const box = part.getBoundingClientRect();
    Object.assign(outline.style, { left: `${box.left - 5}px`, top: `${box.top - 5}px`, width: `${box.width + 10}px`, height: `${box.height + 10}px` });
  };
  shield.addEventListener('pointermove', (e) => { target = partUnder(e); frame(target); });
  shield.addEventListener('click', (e) => {
    const part = partUnder(e);
    if (!part) return;
    const box = part.getBoundingClientRect();
    compose(part, null, { x: (e.clientX - box.left) / box.width, y: (e.clientY - box.top) / box.height });
    frame(part);
  });
  addEventListener('scroll', () => { if (picking) outline.hidden = true; }, { passive: true });

  /* ---------- writing a note ---------- */

  function compose(part, existing = null, at = { x: 0.5, y: 0.5 }) {
    stopPicking();
    editing = existing ?? { id: crypto.randomUUID(), page, at, text: '', files: [], ...prefix(describe(part)) };
    if (existing) outline.hidden = true;
    const added = [...(files.get(editing.id) ?? [])];

    const box = el('textarea', { value: editing.text, placeholder: 'For example: make this title bigger, or use this photo instead', maxLength: 4000 });
    box.setAttribute('aria-label', 'What would you like changed?');
    const problem = el('p', { className: 'error', hidden: true });
    const list = el('div', { className: 'files' });
    const input = el('input', { type: 'file', accept: 'image/*,.pdf', multiple: true, hidden: true, on: { change: () => {
      for (const file of input.files) {
        if (file.size > LIMIT) { problem.textContent = `${file.name} is over 15 MB. Try a smaller copy.`; problem.hidden = false; } else added.push(file);
      }
      input.value = '';
      showFiles();
    } } });
    const showFiles = () => list.replaceChildren(
      ...added.map((file, i) => {
        const drop = el('button', { type: 'button', on: { click: () => { added.splice(i, 1); showFiles(); } } }, '×');
        drop.setAttribute('aria-label', `Remove ${file.name}`);
        return el('div', { className: 'chip' }, el('span', {}, file.name), drop);
      }),
      el('button', { className: 'plain', type: 'button', on: { click: () => input.click() } }, 'Add photos'), input);
    showFiles();

    const done = () => {
      const text = box.value.trim();
      if (!text) { problem.textContent = 'Write what you want changed first.'; problem.hidden = false; box.focus(); return; }
      editing.text = text;
      editing.files = added.map((f) => f.name);
      files.set(editing.id, added);
      if (!drafts.includes(editing)) drafts.push(editing);
      save();
      showPanel();
    };
    panel.replaceChildren(
      el('header', {}, el('h2', {}, 'What should change?')),
      el('div', { className: 'body' },
        el('p', { className: 'where' }, editing.area + (editing.quote ? `: "${editing.quote}"` : '')), box, list, problem),
      el('div', { className: 'foot' },
        el('button', { className: 'main', type: 'button', on: { click: done } }, existing ? 'Save' : 'Add to my list'),
        el('button', { className: 'plain', type: 'button', on: { click: () => showPanel() } }, 'Cancel')));
    panel.hidden = false;
    refresh();
    box.focus();
  }
  const prefix = ({ area, text, path }) => ({ area, quote: text, path });

  /* ---------- the list, sending, and what happened to earlier requests ---------- */

  function showPanel() {
    outline.hidden = true;
    editing = null;
    const notes = drafts.map((d, i) => el('div', { className: 'note' },
      el('p', { className: 'where' }, `${i + 1}. ${d.area}`),
      el('p', {}, d.text),
      d.files.length > 0 && el('p', { className: 'where' }, files.get(d.id)?.length ? d.files.join(', ') : 'Add the photos again: they were lost when the page closed.'),
      el('div', { className: 'row' },
        el('button', { className: 'plain', type: 'button', disabled: busy, on: { click: () => compose(null, d) } }, 'Edit'),
        el('button', { className: 'plain', type: 'button', disabled: busy, on: { click: () => { drafts.splice(i, 1); files.delete(d.id); save(); showPanel(); } } }, 'Remove'))));

    panel.replaceChildren(
      el('header', {}, el('h2', {}, 'Request a change'), el('button', { className: 'plain', type: 'button', on: { click: hidePanel } }, 'Close')),
      el('div', { className: 'body' },
        ...(notes.length ? notes : [el('p', { className: 'empty' }, 'Tap anything on the page and say what you want. Add as many as you like, then send them together.')]),
        rounds?.length ? el('div', { className: 'sent' }, el('h3', {}, 'Already sent'), ...rounds.map(round)) : null),
      el('div', { className: 'foot' },
        error && el('p', { className: 'error', role: 'alert' }, error),
        drafts.length > 0 && el('button', { className: 'main', type: 'button', disabled: busy, on: { click: send } }, busy ? 'Sending' : `Send ${drafts.length === 1 ? '1 request' : `${drafts.length} requests`}`),
        el('button', { className: drafts.length ? 'plain' : 'main', type: 'button', disabled: busy, on: { click: pick } }, drafts.length ? 'Add another' : 'Pick a part of the page')));
    panel.hidden = false;
    refresh();
  }
  function hidePanel() {
    panel.hidden = true;
    seen();
    refresh();
    open.focus();
  }

  const STATES = { waiting: 'Sent', working: 'Working on it', ready: 'Ready', ask: 'A question for you' };
  function round(r) {
    const box = el('textarea', { placeholder: r.state === 'ask' ? 'Your answer' : 'Not quite right? Say what is off' });
    box.setAttribute('aria-label', 'Reply');
    box.dataset.round = r.number;
    const problem = el('p', { className: 'error', hidden: true });
    const answer = async (e) => {
      if (!box.value.trim()) return box.focus();
      e.target.disabled = true;
      try { await api.reply(r.number, box.value.trim()); box.value = ''; await check(); }
      catch (reason) { problem.textContent = reason.message; problem.hidden = false; e.target.disabled = false; }
    };
    const canReply = r.state === 'ready' || r.state === 'ask';
    return el('div', { className: 'round' },
      el('span', { className: `state ${r.state}` }, STATES[r.state]),
      el('ul', {}, ...r.notes.map((n) => el('li', {}, n))),
      ...r.talk.map((t) => el('p', { className: `say${t.mine ? ' mine' : ''}` }, t.text)),
      canReply && box, problem,
      canReply && el('div', { className: 'row' },
        r.state === 'ready' && el('button', { className: 'small go', type: 'button', on: { click: () => { seen(); location.reload(); } } }, 'Show me'),
        el('button', { className: 'small', type: 'button', on: { click: answer } }, 'Send reply')));
  }

  async function send() {
    busy = true;
    error = '';
    showPanel();
    try {
      const parts = [];
      for (const [i, d] of drafts.entries()) {
        const paths = [];
        // Remember finished uploads, so trying again does not send them twice.
        d.sent ??= {};
        for (const [k, file] of (files.get(d.id) ?? []).entries()) paths.push(d.sent[`${file.name}-${file.size}`] ??= await api.upload(file, `${i}${k}`));
        const facts = { page: d.page, area: d.area, text: d.quote, path: d.path, width: innerWidth, theme: document.documentElement.dataset.theme };
        parts.push(`### ${i + 1}. ${d.area}\n\n${d.text}\n\n${paths.length ? `Files:\n${paths.map((p) => `- ${p}`).join('\n')}\n\n` : ''}<details><summary>Where</summary>\n\n\`\`\`json\n${JSON.stringify(facts, null, 2)}\n\`\`\`\n</details>`);
      }
      const first = drafts[0].text.replace(/\s+/g, ' ').slice(0, 60);
      await api.send(drafts.length > 1 ? `${first} (and ${drafts.length - 1} more)` : first, parts.join('\n\n'));
      drafts = [];
      files.clear();
      save();
    } catch (reason) {
      error = reason.message;
    }
    busy = false;
    showPanel();
    if (!error) check();
  }

  /* ---------- keeping up with progress ---------- */

  const SEEN = 'review-seen';
  let lastSeen = '';
  try { lastSeen = localStorage.getItem(SEEN) ?? ''; } catch { /* private window */ }
  const isNew = (r) => r.updated > lastSeen;
  function seen() {
    lastSeen = rounds?.map((r) => r.updated).sort().at(-1) ?? lastSeen;
    try { localStorage.setItem(SEEN, lastSeen); } catch { /* private window */ }
  }

  async function check() {
    clearTimeout(timer);
    if (!document.hidden) {
      try {
        const before = JSON.stringify(rounds);
        rounds = await api.rounds();
        const typing = [...panel.querySelectorAll('textarea')].some((t) => t.value.trim());
        if (JSON.stringify(rounds) !== before) { if (!panel.hidden && !editing && !typing && !busy) showPanel(); else refresh(); }
      } catch (reason) {
        if (!panel.hidden && !editing && !rounds) { error = reason.message; showPanel(); }
      }
    }
    // Look often while something is under way, rarely otherwise.
    timer = setTimeout(check, rounds?.some((r) => r.state !== 'ready') ? 20_000 : 90_000);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (picking) { stopPicking(); showPanel(); } else if (!panel.hidden && !editing) hidePanel();
  });

  refresh();
  check();
}
