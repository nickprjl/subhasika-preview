// Talks to the private requests page. The key arrives in her personal link and stays in her browser.
const REPO = 'https://api.github.com/repos/nickprjl/subhasika-requests';
const MINE = '<!-- claude -->'; // marks replies written by Claude
const KEY = 'review-key';

export function readKey() {
  const found = location.hash.match(/^#review=(github_pat_\w+)$/);
  try {
    if (found) {
      localStorage.setItem(KEY, found[1]);
      history.replaceState(null, '', location.pathname + location.search);
    }
    return localStorage.getItem(KEY);
  } catch {
    return found?.[1] ?? null;
  }
}

export function connect(key) {
  const call = async (path, options = {}) => {
    let reply;
    try {
      reply = await fetch(REPO + path, {
        ...options,
        cache: 'no-store',
        headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${key}`, 'X-GitHub-Api-Version': '2022-11-28' },
      });
    } catch {
      throw new Error("Couldn't connect. Check your internet and press Send again. Your notes are safe.");
    }
    if (reply.status === 401 || reply.status === 403 || reply.status === 404) throw new Error('This link has stopped working. Ask for a new one. Your notes are safe.');
    if (!reply.ok) throw new Error(`That didn't send (error ${reply.status}). Your notes are safe, so try again in a minute.`);
    return reply.json();
  };

  const encode = (file) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(new Error(`Couldn't read ${file.name}. Try adding it again.`));
    reader.readAsDataURL(file);
  });

  return {
    async upload(file, index) {
      const safe = file.name.replace(/[^\w.-]+/g, '-').slice(-60);
      const path = `uploads/${Date.now()}-${index}-${safe}`;
      await call(`/contents/${path}`, { method: 'PUT', body: JSON.stringify({ message: 'Add a file', content: await encode(file) }) });
      return path;
    },
    send: (title, body) => call('/issues', { method: 'POST', body: JSON.stringify({ title, body }) }),
    reply: (number, body) => call(`/issues/${number}/comments`, { method: 'POST', body: JSON.stringify({ body }) }),
    async rounds() {
      const issues = (await call('/issues?state=all&per_page=8&sort=created')).filter((i) => !i.pull_request);
      return Promise.all(issues.map(async (issue) => {
        const comments = issue.comments ? await call(`/issues/${issue.number}/comments?per_page=100`) : [];
        const labels = issue.labels.map((l) => l.name);
        const talk = comments.map((c) => ({ mine: !c.body.startsWith(MINE), text: c.body.replace(MINE, '').trim() }));
        const waiting = talk.length > 0 && talk.at(-1).mine;
        const state = labels.includes('working') ? 'working' : waiting ? 'waiting' : labels.includes('question') ? 'ask' : labels.includes('done') || issue.state === 'closed' ? 'ready' : 'waiting';
        const notes = [...(issue.body ?? '').matchAll(/^### \d+\. .*\n\n([\s\S]*?)(?=\n\n(?:Files:|<details>))/gm)].map((m) => m[1]);
        return { number: issue.number, state, notes: notes.length ? notes : [issue.title], talk, updated: issue.updated_at };
      }));
    },
  };
}
