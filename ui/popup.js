'use strict';
const ICONS = { miner: '⛏️', password: '🔑', keylog: '⌨️', exfil: '📤', 'clipboard-read': '📋', 'clipboard-write': '📋', media: '🎥',
  screen: '🖥️', location: '📍', notifications: '🔔', downloads: '⬇️', files: '📁', folders: '🗂️', devices: '🔌', midi: '🎹', 'pointer-lock': '🖱️', 'keyboard-lock': '⌨️', nfc: '📶', popups: '🪟', redirects: '↪️' };
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
let tabId = null, site = '', categories = {};

function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
function ago(t) { const s = Math.round((Date.now() - t) / 1000); return s < 60 ? s + 's ago' : Math.round(s / 60) + 'm ago'; }
function hostname(u) { try { return new URL(u).hostname; } catch { return ''; } }
function describeRule(key) {
  const [cat, what] = key.split('|');
  const name = categories[cat] || cat;
  if (!what || what === '*') return name;
  return name + ' — ' + what.replace(/^(net|wasm|worker|pool):/, (m, k) => ({ net: 'address ', wasm: 'WebAssembly from ', worker: 'worker from ', pool: 'pool ' }[k]));
}

async function render() {
  const st = await chrome.runtime.sendMessage({ type: 'get-tab', tabId });
  site = st.site || site;
  $('site').textContent = site || 'This page cannot be checked (browser page)';
  const { sites = {} } = await chrome.storage.local.get('sites');
  const s = sites[site] || {};
  $('protect').checked = !s.paused;
  $('protectLabel').textContent = s.paused ? 'Off for this site' : 'Protected';

  const asks = st.prompts || [];
  $('askBox').hidden = !asks.length;
  $('asks').textContent = '';
  for (const p of asks) {
    const box = el('div', 'ask');
    box.appendChild(el('div', 't', (ICONS[p.category] || '⚠️') + ' ' + p.title));
    box.appendChild(el('div', 'd', p.detail + (p.source && !p.detail.includes(p.source) ? ' (from ' + p.source + ')' : '')));
    const btns = el('div', 'btns');
    const choices = p.kind === 'net' ? [['block-always', 'Keep blocked', 'block'], ['allow-always', 'Allow on this site', 'allow']]
      : [['block', 'Block', 'block'], ['block-always', 'Always block'], ['allow-once', 'Allow once', 'allow'], ['allow-always', 'Always allow', 'allow']];
    for (const [d, label, cls] of choices) {
      const b = el('button', cls || '', label);
      b.onclick = async () => { await chrome.runtime.sendMessage({ type: 'decide', tabId, pid: p.pid, decision: d }); render(); };
      btns.appendChild(b);
    }
    box.appendChild(btns);
    $('asks').appendChild(box);
  }

  $('events').textContent = '';
  if (!st.events.length) $('events').appendChild(el('div', 'empty', 'Nothing risky seen on this page.'));
  for (const e of st.events) {
    const box = el('div', 'ev');
    const row = el('div', 'row');
    row.appendChild(el('span', 't', (ICONS[e.category] || '⚠️') + ' ' + e.title + (e.count > 1 ? ' ×' + e.count : '')));
    row.appendChild(el('span', 'pill ' + e.action, e.action === 'asking' ? 'blocked, asking' : e.action));
    box.appendChild(row);
    const fh = hostname(e.frame);
    box.appendChild(el('div', 'd', [e.source && 'from ' + e.source, fh && fh !== site && 'in frame ' + fh, ago(e.time)].filter(Boolean).join(' · ')));
    $('events').appendChild(box);
  }

  $('rules').textContent = '';
  const rules = Object.entries(s.rules || {});
  if (!rules.length) $('rules').appendChild(el('div', 'empty', 'None yet. "Always allow" and "Always block" answers show here.'));
  for (const [key, verdict] of rules) {
    const row = el('div', 'rule');
    row.appendChild(el('span', '', describeRule(key)));
    const right = el('span');
    right.appendChild(el('span', 'pill ' + (verdict === 'allow' ? 'allowed' : 'blocked'), verdict === 'allow' ? 'allowed' : 'blocked'));
    const x = el('button', 'x', '✕'); x.title = 'Forget this choice (ask again)';
    x.onclick = async () => {
      const { sites = {} } = await chrome.storage.local.get('sites');
      delete sites[site].rules[key];
      if (key.startsWith('miner|net:')) await chrome.runtime.sendMessage({ type: 'clear-net-rules', site });
      await chrome.storage.local.set({ sites });
      render();
    };
    right.appendChild(x);
    row.appendChild(right);
    $('rules').appendChild(row);
  }
}

$('protect').onchange = async () => {
  if (!site) return;
  const { sites = {} } = await chrome.storage.local.get('sites');
  const s = sites[site] || (sites[site] = { rules: {} });
  s.paused = !$('protect').checked;
  await chrome.storage.local.set({ sites });
  render();
};
$('openOptions').onclick = (e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); };

(async () => {
  categories = await chrome.runtime.sendMessage({ type: 'categories' });
  if (params.get('tab')) tabId = Number(params.get('tab'));
  else { const [t] = await chrome.tabs.query({ active: true, currentWindow: true }); tabId = t.id; site = hostname(t.url || ''); }
  render();
  chrome.storage.onChanged.addListener(() => render());
})();
