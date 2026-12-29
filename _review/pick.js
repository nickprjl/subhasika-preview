// Works out which part of the page she tapped, and describes it for whoever makes the change.
const PARTS = 'h1, h2, h3, p, li, a, button, img, figure, canvas, blockquote, dl, .item, .camera, .printer, .patch, .figure';
const NAMES = { home: 'Opening', work: 'Selected work', journey: 'Journey', testimonials: 'What people say', about: 'Bag', 'all-work': 'Work page', hello: 'About introduction', mentors: 'Mentors', life: 'Life outside Figma', contact: 'Contact and pixel street' };

export function partAt(x, y, host) {
  const hit = document.elementsFromPoint(x, y).find((el) => el !== host && el !== document.documentElement && el !== document.body);
  if (!hit) return null;
  return hit.closest('.item, .polaroid, .receipt') ?? hit.closest(PARTS) ?? hit.closest('section, header, footer, article') ?? hit;
}

function pathTo(el) {
  const steps = [];
  for (let at = el; at && at !== document.body; at = at.parentElement) {
    if (at.id) { steps.unshift(`#${at.id}`); break; }
    if (at.dataset.id) { steps.unshift(`[data-id="${at.dataset.id}"]`); continue; }
    const same = [...(at.parentElement?.children ?? [])].filter((s) => s.tagName === at.tagName);
    steps.unshift(at.tagName.toLowerCase() + (same.length > 1 ? `:nth-of-type(${same.indexOf(at) + 1})` : ''));
  }
  return steps.join(' > ');
}

export function describe(el) {
  if (!el) return { area: 'Whole page', text: '', path: '' };
  const section = el.closest('section[id], footer[id]');
  const area = NAMES[section?.id] ?? (el.closest('body > header') ? 'Menu' : el.closest('.hero') ? 'Top of the page' : document.querySelector('article')?.contains(el) ? 'Case study' : 'Page');
  const words = (el.getAttribute('alt') || el.getAttribute('aria-label') || el.innerText || '').replace(/\s+/g, ' ').trim();
  const text = words.length > 90 ? `${words.slice(0, 89)}…` : words;
  return { area, text, path: pathTo(el) };
}
