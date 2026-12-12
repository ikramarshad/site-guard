// Site Guard background: keeps each tab's log and open questions, saves your
// per-site choices, and handles known crypto-miner addresses (network rules).
'use strict';
importScripts('party.js');

const CATEGORIES = {
  miner: 'Crypto-miners',
  password: 'Scripts reading password fields',
  keylog: 'Scripts logging your typing',
  exfil: 'Passwords sent to another site',
  'clipboard-read': 'Reading your clipboard',
  'clipboard-write': 'Changing your clipboard',
  media: 'Camera and microphone',
  screen: 'Screen recording',
  location: 'Your location',
  notifications: 'Notifications',
  downloads: 'Downloads without a click',
  files: 'Opening or saving files on your computer',
  folders: 'Opening a whole folder on your computer',
  devices: 'USB, Bluetooth, serial and HID devices',
  midi: 'MIDI devices',
  'pointer-lock': 'Locking your mouse pointer',
  'keyboard-lock': 'Capturing system keys (Esc, Alt+Tab)',
  nfc: 'NFC tags and cards',
  popups: 'Pop-up tabs and windows',
  redirects: 'Sending you to another website by itself'
};
const DEFAULT_SETTINGS = { enabled: true, modes: Object.fromEntries(Object.keys(CATEGORIES).map((k) => [k, 'ask'])) };

chrome.runtime.onInstalled.addListener(async () => {
  const { settings } = await chrome.storage.local.get('settings');
  const merged = { ...DEFAULT_SETTINGS, ...(settings || {}) };
  merged.modes = { ...DEFAULT_SETTINGS.modes, ...((settings && settings.modes) || {}) };
  await chrome.storage.local.set({ settings: merged });
  if (chrome.storage.session.setAccessLevel) chrome.storage.session.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
});

// ---- per-tab state in storage.session (survives the worker sleeping) ----
let lock = Promise.resolve();
function withTab(tabId, fn) {
  const run = lock.then(async () => {
    const key = 'tab:' + tabId;
    const got = await chrome.storage.session.get(key);
    const st = got[key] || { site: '', events: [], prompts: [] };
    const out = await fn(st);
    await chrome.storage.session.set({ [key]: st });
    return out;
  });
  lock = run.catch(() => {});
  return run;
}
async function getTab(tabId) {
  const key = 'tab:' + tabId;
  const got = await chrome.storage.session.get(key);
  return got[key] || { site: '', events: [], prompts: [] };
}
chrome.tabs.onRemoved.addListener((tabId) => chrome.storage.session.remove('tab:' + tabId));

function updateBadge(tabId, st) {
  const n = st.events.filter((e) => e.action !== 'allowed').length;
  chrome.action.setBadgeBackgroundColor({ tabId, color: st.prompts.length ? '#d92d20' : '#667085' }).catch(() => {});
  chrome.action.setBadgeText({ tabId, text: n ? String(n > 99 ? '99+' : n) : '' }).catch(() => {});
}
function showPrompts(tabId, st) {
  chrome.tabs.sendMessage(tabId, { type: 'prompts', prompts: st.prompts.filter((p) => !p.hidden) }, { frameId: 0 }).catch(() => {});
  updateBadge(tabId, st);
}
function addEvent(st, ev) {
  const same = st.events.find((e) => e.ruleKey === ev.ruleKey && e.frame === ev.frame);
  if (same) { same.count = (same.count || 1) + 1; same.action = ev.action; same.time = Date.now(); return; }
  st.events.unshift({ ...ev, time: Date.now(), count: 1 });
  if (st.events.length > 200) st.events.length = 200;
}

let pidSeq = Date.now();

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const tabId = sender.tab ? sender.tab.id : msg.tabId;
  const frameId = sender.frameId || 0;
  switch (msg && msg.type) {
    case 'page-start':
      withTab(tabId, (st) => { st.site = msg.site; st.events = []; st.prompts = []; updateBadge(tabId, st); });
      break;
    case 'event':
      withTab(tabId, (st) => { if (!st.site) st.site = msg.site; addEvent(st, msg.event); updateBadge(tabId, st); });
      break;
    case 'ask':
      withTab(tabId, (st) => {
        const a = msg.ask;
        let p = st.prompts.find((x) => x.ruleKey === a.ruleKey && x.kind !== 'net');
        if (p) { if (!p.frames.includes(frameId)) p.frames.push(frameId); }
        else {
          p = { pid: ++pidSeq, kind: 'api', site: msg.site, category: a.category, ruleKey: a.ruleKey, title: a.title,
            detail: a.detail, source: a.source, url: a.url || '', frames: [frameId], time: Date.now() };
          st.prompts.push(p);
        }
        showPrompts(tabId, st);
      });
      break;
    case 'decide':
      decide(tabId, msg.pid, msg.decision).then(() => sendResponse({ ok: true }));
      return true;
    case 'get-tab':
      getTab(msg.tabId).then(sendResponse);
      return true;
    case 'user-link':
      if (tabId != null && msg.href) {
        const list = userLinks.get(tabId) || [];
        list.push({ href: msg.href, time: Date.now() });
        userLinks.set(tabId, list.filter((x) => Date.now() - x.time < 5000));
      }
      break;
    case 'categories':
      sendResponse(CATEGORIES);
      break;
    case 'clear-net-rules':
      clearNetRules(msg.site).then(() => sendResponse({ ok: true }));
      return true;
  }
  return false;
});

async function saveRule(site, ruleKey, verdict) {
  const { sites = {} } = await chrome.storage.local.get('sites');
  const s = sites[site] || (sites[site] = { rules: {} });
  s.rules = s.rules || {};
  s.rules[ruleKey] = verdict;
  s.updated = Date.now();
  await chrome.storage.local.set({ sites });
}

async function decide(tabId, pid, decision) {
  const p = await withTab(tabId, (st) => {
    const i = st.prompts.findIndex((x) => x.pid === pid);
    if (i < 0) return null;
    const [found] = st.prompts.splice(i, 1);
    const allow = decision.startsWith('allow');
    for (const e of st.events) if (e.ruleKey === found.ruleKey) e.action = allow ? 'allowed' : 'blocked';
    showPrompts(tabId, st);
    return found;
  });
  if (!p) return;
  const allow = decision.startsWith('allow');
  if (p.kind === 'net') {
    if (allow) {
      await allowMinerHost(p.site, p.host, decision === 'allow-always' ? null : tabId);
      if (decision === 'allow-always') await saveRule(p.site, p.ruleKey, 'allow');
      chrome.tabs.reload(tabId).catch(() => {});
    } else if (decision === 'block-always') await saveRule(p.site, p.ruleKey, 'block');
    return;
  }
  if (decision === 'allow-always' || decision === 'block-always') await saveRule(p.site, p.ruleKey, allow ? 'allow' : 'block');
  if (allow && p.category === 'popups' && p.url && /^https?:/i.test(p.url)) {
    chrome.tabs.create({ url: p.url, openerTabId: tabId }).catch(() => chrome.tabs.create({ url: p.url }));
  }
  for (const frameId of p.frames) {
    chrome.tabs.sendMessage(tabId, { type: 'answer', ruleKey: p.ruleKey, decision }, { frameId }).catch(() => {});
  }
}

// ---- known miner addresses: blocked by rules/miners.json ----
async function allowMinerHost(site, host, tabId) {
  const rule = {
    priority: 10, action: { type: 'allow' },
    condition: { requestDomains: [host], initiatorDomains: [site] }
  };
  if (tabId == null) {
    const rules = await chrome.declarativeNetRequest.getDynamicRules();
    const id = rules.reduce((m, r) => Math.max(m, r.id), 0) + 1;
    await chrome.declarativeNetRequest.updateDynamicRules({ addRules: [{ id, ...rule }] });
  } else {
    const rules = await chrome.declarativeNetRequest.getSessionRules();
    const id = rules.reduce((m, r) => Math.max(m, r.id), 0) + 1;
    await chrome.declarativeNetRequest.updateSessionRules({ addRules: [{ id, ...rule, condition: { ...rule.condition, tabIds: [tabId] } }] });
  }
}
async function clearNetRules(site) {
  const dyn = await chrome.declarativeNetRequest.getDynamicRules();
  const ses = await chrome.declarativeNetRequest.getSessionRules();
  const match = (r) => !site || (r.condition.initiatorDomains || []).includes(site);
  await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: dyn.filter(match).map((r) => r.id) });
  await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: ses.filter(match).map((r) => r.id) });
}

function hostname(u) { try { return new URL(u).hostname; } catch { return ''; } }

// onRuleMatchedDebug works for extensions loaded with "Load unpacked".
if (chrome.declarativeNetRequest.onRuleMatchedDebug) {
  chrome.declarativeNetRequest.onRuleMatchedDebug.addListener(async ({ request, rule }) => {
    if (rule.rulesetId !== 'miners' || request.tabId < 0) return;
    const tabId = request.tabId;
    const host = hostname(request.url);
    let site = hostname(request.initiator || '');
    try { const tab = await chrome.tabs.get(tabId); site = hostname(tab.url) || site; } catch { /* ignore */ }
    const ruleKey = 'miner|net:' + host;
    const { sites = {} } = await chrome.storage.local.get('sites');
    const saved = ((sites[site] || {}).rules || {})[ruleKey];
    withTab(tabId, (st) => {
      if (!st.site) st.site = site;
      addEvent(st, {
        category: 'miner', ruleKey, action: 'blocked', title: 'Known crypto-miner blocked',
        detail: 'A request to ' + host + ' (' + request.type + ') was stopped. This address is on the list of known browser-mining services.',
        source: host, frame: ''
      });
      if (saved !== 'block' && !st.prompts.some((p) => p.ruleKey === ruleKey)) {
        st.prompts.push({
          pid: ++pidSeq, kind: 'net', site, host, category: 'miner', ruleKey, title: 'Known crypto-miner blocked',
          detail: 'This page tried to load ' + host + ', a known crypto-mining service. It was blocked before it could run.',
          source: host, frames: [], time: Date.now()
        });
      }
      showPrompts(tabId, st);
    });
  });
}

// ---- backstop: new tabs a page opens to another site without your click ----
// guard.js stops window.open and script link clicks inside the page. This catches the rest
// (for example pop-ups from ad frames). Links you click yourself (left, middle, Ctrl or
// right-click "open in new tab") are reported by bridge.js and are never touched.
const userLinks = new Map(); // tabId -> [{ href, time }]
const pendingTargets = new Map(); // new tabId -> { sourceTabId, time }
function hostname2(u) { try { return new URL(u).hostname; } catch { return ''; } }
function clickedByUser(sourceTabId, url) {
  const list = userLinks.get(sourceTabId) || [];
  const h = hostname2(url);
  return list.some((x) => Date.now() - x.time < 5000 &&
    (x.href === url || hostname2(x.href) === h || sgParty.party(hostname2(x.href)) === sgParty.party(h)));
}
async function checkNewTab(sourceTabId, tabId, url) {
  if (!/^https?:/i.test(url)) return;
  let site = '';
  try { site = hostname2((await chrome.tabs.get(sourceTabId)).url); } catch { return; }
  if (!site) return;
  const target = hostname2(url);
  const key = sgParty.party(target);
  if (key === sgParty.party(site)) return;
  const { settings = {}, sites = {} } = await chrome.storage.local.get(['settings', 'sites']);
  const s = sites[site] || {};
  if (settings.enabled === false || s.paused) return;
  const ruleKey = 'popups|' + key;
  const saved = (s.rules || {})[ruleKey] || (s.rules || {})['popups|*'];
  const mode = (settings.modes || {}).popups || 'ask';
  if (saved === 'allow' || (!saved && mode === 'allow')) return;
  if (clickedByUser(sourceTabId, url)) return;
  await new Promise((r) => setTimeout(r, 400)); // the click report can arrive a moment late
  if (clickedByUser(sourceTabId, url)) return;
  chrome.tabs.remove(tabId).catch(() => {});
  chrome.tabs.update(sourceTabId, { active: true }).catch(() => {});
  withTab(sourceTabId, (st) => {
    if (!st.site) st.site = site;
    addEvent(st, {
      category: 'popups', ruleKey, action: saved === 'block' || mode === 'block' ? 'blocked' : 'asking',
      title: 'Pop-up tab blocked', detail: 'A new tab to ' + target + ' was opened by the page without you clicking a link to it, and was closed.',
      source: target, frame: ''
    });
    if (saved !== 'block' && mode !== 'block' && !st.prompts.some((p) => p.ruleKey === ruleKey)) {
      st.prompts.push({
        pid: ++pidSeq, kind: 'api', site, category: 'popups', ruleKey, title: 'Pop-up tab blocked', url,
        detail: 'This page opened ' + target + ' in a new tab by itself (you did not click a link to it). The tab was closed. "Allow once" opens it again.',
        source: target, frames: [], time: Date.now()
      });
    }
    showPrompts(sourceTabId, st);
  });
}
chrome.webNavigation.onCreatedNavigationTarget.addListener(({ sourceTabId, tabId, url }) => {
  if (sourceTabId == null || sourceTabId < 0) return;
  if (/^https?:/i.test(url)) checkNewTab(sourceTabId, tabId, url);
  else pendingTargets.set(tabId, { sourceTabId, time: Date.now() }); // about:blank first, real address later
});
chrome.webNavigation.onCommitted.addListener(({ tabId, frameId, url }) => {
  const p = frameId === 0 && pendingTargets.get(tabId);
  if (!p) return;
  pendingTargets.delete(tabId);
  if (Date.now() - p.time < 15000) checkNewTab(p.sourceTabId, tabId, url);
});
chrome.tabs.onRemoved.addListener((tabId) => { userLinks.delete(tabId); pendingTargets.delete(tabId); });
