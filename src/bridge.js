// Site Guard bridge (isolated world). Connects guard.js in the page to the
// extension, keeps it up to date with your saved choices, and shows the
// "Blocked — allow?" cards in the top page.
(() => {
  'use strict';
  if (window.__siteGuardBridge) return;
  window.__siteGuardBridge = true;

  const IS_TOP = window.top === window;
  function topSite() {
    if (IS_TOP && location.hostname) return location.hostname;
    try {
      const ao = location.ancestorOrigins;
      if (ao && ao.length) return new URL(ao[ao.length - 1]).hostname;
    } catch { /* ignore */ }
    return location.hostname || '';
  }
  const SITE = topSite();
  let port = null;

  function safeSend(msg) {
    try { return chrome.runtime.sendMessage(msg).catch(() => {}); } catch { return Promise.resolve(); }
  }
  if (IS_TOP) safeSend({ type: 'page-start', site: SITE, url: location.href });

  // ---- channel from guard.js (first init message only) ----
  window.addEventListener('message', function onInit(e) {
    if (e.source !== window || !e.data || e.data.__siteGuardInit !== true || !e.ports || !e.ports[0]) return;
    e.stopImmediatePropagation();
    window.removeEventListener('message', onInit, true);
    port = e.ports[0];
    port.onmessage = (ev) => fromPage(ev.data);
    pushConfig();
  }, true);

  function fromPage(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'event' && msg.event) safeSend({ type: 'event', site: SITE, event: msg.event });
    if (msg.type === 'ask' && msg.ask) safeSend({ type: 'ask', site: SITE, ask: msg.ask });
  }

  async function pushConfig() {
    if (!port) return;
    const { settings, sites } = await chrome.storage.local.get(['settings', 'sites']);
    const s = settings || {};
    const site = (sites || {})[SITE] || {};
    port.postMessage({
      type: 'config',
      config: { enabled: s.enabled !== false, paused: !!site.paused, modes: s.modes || null, rules: site.rules || {} }
    });
  }
  // Report links you click yourself, so the pop-up backstop never closes a tab you opened.
  function reportLink(e) {
    if (!e.isTrusted) return;
    for (const n of (e.composedPath ? e.composedPath() : [e.target])) {
      if (n && (n.tagName === 'A' || n.tagName === 'AREA') && n.href) { safeSend({ type: 'user-link', href: n.href }); return; }
    }
  }
  for (const type of ['click', 'auxclick', 'contextmenu']) window.addEventListener(type, reportLink, true);
  window.addEventListener('keydown', (e) => { if (e.isTrusted && e.key === 'Enter') reportLink(e); }, true);

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes.settings || changes.sites)) pushConfig();
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg) return;
    if (msg.type === 'answer' && port) port.postMessage({ type: 'answer', ruleKey: msg.ruleKey, decision: msg.decision });
    if (IS_TOP && msg.type === 'prompts') renderPrompts(msg.prompts || []);
  });

  // ---- prompt cards (top frame only) ----
  if (!IS_TOP) return;
  let host = null, root = null;
  const ICONS = {
    miner: '⛏️', password: '🔑', keylog: '⌨️', exfil: '📤', 'clipboard-read': '📋', 'clipboard-write': '📋', media: '🎥',
    screen: '🖥️', location: '📍', notifications: '🔔', downloads: '⬇️', files: '📁', folders: '🗂️', devices: '🔌', midi: '🎹', 'pointer-lock': '🖱️', 'keyboard-lock': '⌨️', nfc: '📶', popups: '🪟', redirects: '↪️'
  };
  const CSS = `
    :host { all: initial; }
    .wrap { position: fixed; right: 16px; bottom: 16px; z-index: 2147483647; display: flex; flex-direction: column; gap: 10px;
      width: 360px; max-width: calc(100vw - 32px); font: 13px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
    .card { background: #fff; color: #1d1d1f; border-radius: 12px; box-shadow: 0 8px 30px rgba(0,0,0,.28); border-left: 5px solid #d92d20;
      padding: 12px 14px; animation: in .18s ease-out; }
    @keyframes in { from { transform: translateY(12px); opacity: 0; } to { transform: none; opacity: 1; } }
    .top { display: flex; align-items: center; gap: 8px; font-size: 11px; color: #b42318; font-weight: 700; letter-spacing: .03em; text-transform: uppercase; }
    .shield { width: 16px; height: 16px; }
    .title { font-size: 15px; font-weight: 700; margin: 6px 0 4px; display: flex; gap: 8px; align-items: baseline; }
    .detail { color: #444; margin: 0 0 6px; }
    .src { color: #666; font-size: 12px; margin-bottom: 10px; word-break: break-all; }
    .src b { color: #222; }
    .btns { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
    button { all: unset; cursor: pointer; text-align: center; padding: 7px 8px; border-radius: 8px; font-weight: 600; font-size: 12.5px;
      border: 1px solid #d0d5dd; color: #1d1d1f; background: #fff; }
    button:hover { background: #f2f4f7; }
    button.block { background: #d92d20; border-color: #d92d20; color: #fff; }
    button.block:hover { background: #b42318; }
    button.allow { color: #067647; border-color: #abefc6; }
    .more { font-size: 11px; color: #888; margin-top: 6px; text-align: right; }
    @media (prefers-color-scheme: dark) {
      .card { background: #1f2124; color: #eee; } .detail { color: #c8c8c8; } .src { color: #aaa; } .src b { color: #fff; }
      button { color: #eee; border-color: #444; background: #2a2d31; } button:hover { background: #33373c; }
      button.allow { color: #75e0a7; border-color: #285a43; }
    }`;

  function ensureRoot() {
    if (host && host.isConnected) return;
    host = document.createElement('site-guard-prompt');
    host.style.setProperty('all', 'initial', 'important');
    root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = CSS;
    root.appendChild(style);
    const wrap = document.createElement('div');
    wrap.className = 'wrap';
    root.appendChild(wrap);
    (document.documentElement || document).appendChild(host);
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function renderPrompts(prompts) {
    if (!prompts.length) { if (host) host.remove(); return; }
    if (!document.documentElement) { setTimeout(() => renderPrompts(prompts), 50); return; }
    ensureRoot();
    const wrap = root.querySelector('.wrap');
    wrap.textContent = '';
    const shown = prompts.slice(0, 3);
    for (const p of shown) {
      const card = el('div', 'card');
      const top = el('div', 'top');
      top.innerHTML = '<svg class="shield" viewBox="0 0 24 24"><path fill="#d92d20" d="M12 2 4 5v6c0 5 3.4 9.7 8 11 4.6-1.3 8-6 8-11V5l-8-3z"/><path fill="#fff" d="M11 7h2v6h-2zm0 8h2v2h-2z"/></svg>';
      top.appendChild(document.createTextNode(p.kind === 'net' ? 'Site Guard blocked this' : 'Site Guard blocked this — allow it?'));
      card.appendChild(top);
      const title = el('div', 'title');
      title.appendChild(el('span', '', ICONS[p.category] || '⚠️'));
      title.appendChild(el('span', '', p.title));
      card.appendChild(title);
      card.appendChild(el('p', 'detail', p.detail));
      const src = el('div', 'src');
      src.appendChild(document.createTextNode('On '));
      src.appendChild(el('b', '', p.site || SITE));
      if (p.source && p.source !== p.site) { src.appendChild(document.createTextNode(' · from ')); src.appendChild(el('b', '', p.source)); }
      card.appendChild(src);
      const btns = el('div', 'btns');
      const choices = p.kind === 'net'
        ? [['block-always', 'Keep blocked', 'block'], ['allow-always', 'Allow on this site (reload)', 'allow']]
        : [['block', 'Block', 'block'], ['block-always', 'Always block'], ['allow-once', 'Allow once', 'allow'], ['allow-always', 'Always allow here', 'allow']];
      for (const [decision, label, cls] of choices) {
        const b = el('button', cls || '', label);
        b.addEventListener('click', (e) => {
          if (!e.isTrusted) return; // the page cannot click for you
          e.stopPropagation();
          card.remove();
          safeSend({ type: 'decide', pid: p.pid, decision });
        });
        btns.appendChild(b);
      }
      card.appendChild(btns);
      wrap.appendChild(card);
    }
    if (prompts.length > shown.length) wrap.appendChild(el('div', 'more', '+' + (prompts.length - shown.length) + ' more in the Site Guard icon'));
  }
})();
