'use strict';
const $ = (id) => document.getElementById(id);
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
const MODES = [['ask', 'Block and ask me'], ['block', 'Always block (no question)'], ['allow', 'Allow (do not check)']];

async function render() {
  const categories = await chrome.runtime.sendMessage({ type: 'categories' });
  const { settings = {}, sites = {} } = await chrome.storage.local.get(['settings', 'sites']);
  $('enabled').checked = settings.enabled !== false;
  const modes = settings.modes || {};
  const tbl = $('modes');
  while (tbl.rows.length > 1) tbl.deleteRow(1);
  for (const [key, label] of Object.entries(categories)) {
    const tr = tbl.insertRow();
    tr.insertCell().textContent = label;
    const sel = el('select');
    for (const [v, t] of MODES) { const o = el('option', '', t); o.value = v; sel.appendChild(o); }
    sel.value = modes[key] || 'ask';
    sel.onchange = async () => {
      const { settings = {} } = await chrome.storage.local.get('settings');
      settings.modes = { ...(settings.modes || {}), [key]: sel.value };
      await chrome.storage.local.set({ settings });
    };
    tr.insertCell().appendChild(sel);
  }
  const st = $('sites');
  st.textContent = '';
  const list = Object.entries(sites).filter(([, s]) => s.paused || Object.keys(s.rules || {}).length);
  if (!list.length) st.insertRow().insertCell().textContent = 'None yet.';
  for (const [site, s] of list.sort()) {
    const tr = st.insertRow();
    const c = tr.insertCell();
    c.appendChild(el('div', 'site', site + (s.paused ? ' (protection off)' : '')));
    const rules = Object.entries(s.rules || {}).map(([k, v]) => (v === 'allow' ? '✓ ' : '✕ ') + (categories[k.split('|')[0]] || k) + (k.split('|')[1] !== '*' ? ' (' + k.split('|')[1] + ')' : ''));
    c.appendChild(el('div', 'rules', rules.join(' · ')));
    const b = el('button', '', 'Forget');
    b.onclick = async () => {
      const { sites = {} } = await chrome.storage.local.get('sites');
      delete sites[site];
      await chrome.storage.local.set({ sites });
      await chrome.runtime.sendMessage({ type: 'clear-net-rules', site });
      render();
    };
    tr.insertCell().appendChild(b);
  }
  try {
    const r = await (await fetch(chrome.runtime.getURL('rules/miners.json'))).json();
    $('minerCount').textContent = r[0].condition.requestDomains.length + ' addresses';
  } catch { $('minerCount').textContent = '?'; }
}
$('enabled').onchange = async () => {
  const { settings = {} } = await chrome.storage.local.get('settings');
  settings.enabled = $('enabled').checked;
  await chrome.storage.local.set({ settings });
};
$('resetAll').onclick = async () => {
  await chrome.storage.local.set({ sites: {} });
  await chrome.runtime.sendMessage({ type: 'clear-net-rules' });
  render();
};
render();
