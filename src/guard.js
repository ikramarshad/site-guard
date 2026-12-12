// Site Guard: runs inside the page (MAIN world) at document_start, before the
// page's own scripts. It wraps risky browser APIs. Risky use is blocked first;
// the user is asked through the extension (bridge.js) and the answer is kept.
(() => {
  'use strict';
  const MARK = Symbol.for('site-guard-installed');
  if (window[MARK]) return;
  try { Object.defineProperty(window, MARK, { value: true }); } catch { return; }

  // ---- pristine references (captured before any page script runs) ----
  const W = window;
  const OrigError = Error;
  const OrigPromise = Promise;
  const OrigURL = URL;
  const OrigMap = Map, OrigSet = Set, OrigWeakMap = WeakMap, OrigWeakSet = WeakSet;
  const OrigMessageChannel = MessageChannel;
  const OrigTextDecoder = TextDecoder;
  const OrigEventTarget = EventTarget;
  const OrigEvent = Event;
  const OrigMessageEvent = MessageEvent;
  const OrigDOMException = DOMException;
  const OrigReflect = { apply: Reflect.apply, construct: Reflect.construct };
  const defineProperty = Object.defineProperty;
  const getOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;
  const postMessageWin = W.postMessage.bind(W);
  const addListener = EventTarget.prototype.addEventListener;
  const removeListener = EventTarget.prototype.removeEventListener;
  const dispatch = EventTarget.prototype.dispatchEvent;
  const querySelectorAll = Document.prototype.querySelectorAll;
  const inputValue = getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  const inputType = getOwnPropertyDescriptor(HTMLInputElement.prototype, 'type');
  const btoaOrig = W.btoa;
  const encodeURIComponentOrig = W.encodeURIComponent;
  const SELF_URL_RE = /^chrome-extension:\/\//;

  // ---- site + party helpers ----
  function topSite() {
    try { if (W.top === W && location.hostname) return location.hostname; } catch { /* cross-origin */ }
    try {
      const ao = location.ancestorOrigins;
      if (ao && ao.length) return new OrigURL(ao[ao.length - 1]).hostname;
    } catch { /* ignore */ }
    try { return W.top.location.hostname; } catch { /* ignore */ }
    return location.hostname || '';
  }
  const SITE = topSite();
  const PAGE_HOST = location.hostname || SITE;

  const TWO_PART = new OrigSet(('co.uk org.uk ac.uk gov.uk me.uk com.au net.au org.au edu.au co.nz co.in net.in org.in ' +
    'com.pk net.pk org.pk edu.pk gov.pk com.br com.cn com.tr com.sa com.eg com.mx co.za co.jp ne.jp or.jp co.kr ' +
    'com.sg com.my com.hk com.tw co.id com.ng com.ar co.ae gov.ae ac.ae github.io gitlab.io blogspot.com vercel.app ' +
    'netlify.app pages.dev herokuapp.com web.app firebaseapp.com appspot.com azurewebsites.net cloudfront.net ' +
    'workers.dev onrender.com fly.dev').split(' '));
  function regDomain(host) {
    host = String(host || '').toLowerCase().replace(/\.$/, '');
    if (!host || /^[\d.]+$/.test(host) || host.includes(':')) return host; // IPs
    const p = host.split('.');
    if (p.length <= 2) return host;
    const last2 = p.slice(-2).join('.');
    return TWO_PART.has(last2) ? p.slice(-3).join('.') : last2;
  }
  // Big sites load their own scripts from differently named servers. These count as the same owner.
  const OWNERS = {
    github: 'github.com githubassets.com githubusercontent.com',
    google: 'google.com gstatic.com googleapis.com googleusercontent.com googletagmanager.com youtube.com ytimg.com ggpht.com googlevideo.com youtube-nocookie.com gmail.com recaptcha.net',
    meta: 'facebook.com fbcdn.net facebook.net instagram.com cdninstagram.com whatsapp.com whatsapp.net messenger.com threads.net',
    x: 'twitter.com x.com twimg.com t.co',
    microsoft: 'microsoft.com live.com microsoftonline.com msauth.net msftauth.net office.com office.net bing.com outlook.com skype.com xbox.com msn.com',
    amazon: 'amazon.com media-amazon.com ssl-images-amazon.com amazon.ae amazon.sa amazon.in amazon.co.uk primevideo.com',
    linkedin: 'linkedin.com licdn.com',
    reddit: 'reddit.com redditstatic.com redditmedia.com redd.it',
    yahoo: 'yahoo.com yimg.com',
    wikimedia: 'wikipedia.org wikimedia.org wiktionary.org',
    apple: 'apple.com cdn-apple.com icloud.com',
    netflix: 'netflix.com nflxext.com nflximg.net nflxvideo.net',
    tiktok: 'tiktok.com tiktokcdn.com ttwstatic.com tiktokv.com',
    stackexchange: 'stackoverflow.com sstatic.net stackexchange.com',
    pinterest: 'pinterest.com pinimg.com',
    dropbox: 'dropbox.com dropboxstatic.com',
    paypal: 'paypal.com paypalobjects.com',
    ebay: 'ebay.com ebaystatic.com ebayimg.com',
    openai: 'openai.com chatgpt.com oaistatic.com oaiusercontent.com',
    anthropic: 'claude.ai anthropic.com',
    discord: 'discord.com discordapp.com discordapp.net discord.gg',
    spotify: 'spotify.com scdn.co spotifycdn.com',
    twitch: 'twitch.tv jtvnw.net ttvnw.net',
    adobe: 'adobe.com adobelogin.com typekit.net'
  };
  const OWNER_OF = new OrigMap();
  for (const k in OWNERS) for (const d of OWNERS[k].split(' ')) OWNER_OF.set(d, 'owner:' + k);
  function party(host) {
    const reg = regDomain(host);
    if (OWNER_OF.has(reg)) return OWNER_OF.get(reg);
    if (/^google\.(?:com?\.)?[a-z]{2,3}$/.test(reg)) return 'owner:google';
    return reg;
  }
  const PAGE_REG = party(PAGE_HOST);
  function hostOf(url) {
    try {
      const u = new OrigURL(url, location.href);
      if (u.protocol === 'blob:') return new OrigURL(u.pathname).hostname;
      return u.hostname;
    } catch { return ''; }
  }
  function isThirdPartyUrl(url) {
    const h = hostOf(url);
    if (!h) return false; // data:, about:, etc. treated as the page itself
    return party(h) !== PAGE_REG;
  }

  // Which script called us? Parsed from a stack trace.
  function callerUrl() {
    let stack = '';
    const saved = OrigError.stackTraceLimit;
    try {
      OrigError.stackTraceLimit = 40;
      stack = new OrigError().stack || '';
    } catch { /* ignore */ } finally { try { OrigError.stackTraceLimit = saved; } catch { /* ignore */ } }
    const re = /((?:https?|blob|file):\/\/[^\s)]+?)(?::\d+)?(?::\d+)?(?:\)|$)/gm;
    let m;
    while ((m = re.exec(stack))) {
      const u = m[1];
      if (!SELF_URL_RE.test(u)) return u.replace(/:\d+$/, '').replace(/:\d+$/, '');
    }
    return null; // no script URL on the stack
  }
  // A caller is "third-party" when its script file comes from another site.
  // Unknown callers (no URL on the stack) are treated as third-party on purpose.
  function thirdPartyCaller() {
    const u = callerUrl();
    if (!u) return { third: true, source: 'unknown script', url: '' };
    const h = hostOf(u);
    return { third: isThirdPartyUrl(u), source: h || u.slice(0, 60), url: u };
  }

  // ---- channel to the extension ----
  let port = null;
  const outbox = [];
  let config = null; // { enabled, paused, modes, rules }
  const pageRules = new OrigMap(); // decisions for this page load only
  const pending = new OrigMap(); // ruleKey -> { promise, resolve }
  const reported = new OrigSet();
  let nextId = 1;
  const configWaiters = [];

  function send(msg) {
    if (port) port.postMessage(msg); else outbox.push(msg);
  }
  (function connect() {
    const ch = new OrigMessageChannel();
    ch.port1.onmessage = (e) => onMessage(e.data);
    postMessageWin({ __siteGuardInit: true }, '*', [ch.port2]);
    port = ch.port1;
    while (outbox.length) port.postMessage(outbox.shift());
  })();

  function onMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'config') {
      config = msg.config;
      while (configWaiters.length) configWaiters.shift()();
    } else if (msg.type === 'answer') {
      const p = pending.get(msg.ruleKey);
      const allow = msg.decision === 'allow-once' || msg.decision === 'allow-always';
      pageRules.set(msg.ruleKey, allow ? 'allow' : 'block');
      if (p) { pending.delete(msg.ruleKey); p.resolve(allow); }
    }
  }
  function waitConfig() {
    if (config) return OrigPromise.resolve();
    return new OrigPromise((res) => {
      configWaiters.push(res);
      setTimeout(res, 1500); // never hang the page if the extension is slow
    });
  }

  const DEFAULT_MODES = {
    miner: 'ask', password: 'ask', keylog: 'ask', exfil: 'ask', 'clipboard-read': 'ask', 'clipboard-write': 'ask',
    media: 'ask', screen: 'ask', location: 'ask', notifications: 'ask', downloads: 'ask', files: 'ask', folders: 'ask', devices: 'ask',
    midi: 'ask', 'pointer-lock': 'ask', 'keyboard-lock': 'ask', nfc: 'ask', popups: 'ask', redirects: 'ask'
  };

  // Returns 'allow' | 'block' | 'ask' without prompting.
  function lookup(category, key) {
    const ruleKey = category + '|' + (key || '*');
    if (config && (!config.enabled || config.paused)) return { verdict: 'allow', ruleKey };
    const local = pageRules.get(ruleKey) || pageRules.get(category + '|*');
    if (local) return { verdict: local, ruleKey };
    const rules = (config && config.rules) || {};
    const saved = rules[ruleKey] || rules[category + '|*'];
    if (saved) return { verdict: saved, ruleKey };
    const mode = ((config && config.modes) || DEFAULT_MODES)[category] || 'ask';
    return { verdict: mode, ruleKey };
  }

  function report(category, key, info, action) {
    const ruleKey = category + '|' + (key || '*');
    const tag = ruleKey + '|' + action;
    if (reported.has(tag) && action !== 'asking') return;
    reported.add(tag);
    send({ type: 'event', event: { category, ruleKey, action, title: info.title, detail: info.detail || '', source: info.source || '', url: info.url || '', frame: location.href.slice(0, 300) } });
  }

  // Ask the user (block first). Resolves true when allowed.
  function ask(category, key, info) {
    const { verdict, ruleKey } = lookup(category, key);
    if (verdict === 'allow') return OrigPromise.resolve(true);
    if (verdict === 'block') { report(category, key, info, 'blocked'); return OrigPromise.resolve(false); }
    let p = pending.get(ruleKey);
    if (!p) {
      let resolve;
      const promise = new OrigPromise((r) => { resolve = r; });
      p = { promise, resolve };
      pending.set(ruleKey, p);
      report(category, key, info, 'asking');
      send({ type: 'ask', ask: { id: nextId++, category, ruleKey, title: info.title, detail: info.detail || '', source: info.source || '', url: info.url || '', frame: location.href.slice(0, 300) } });
    }
    return p.promise;
  }
  async function askAfterConfig(category, key, info) {
    await waitConfig();
    return ask(category, key, info);
  }
  // Synchronous checks cannot wait: they are blocked now and the user is asked
  // for next time. Returns true when the action may go ahead right now.
  function checkSync(category, key, info) {
    if (!config) { // settings not loaded yet (first milliseconds): block quietly, ask later if still needed
      waitConfig().then(() => { if (lookup(category, key).verdict === 'ask') ask(category, key, info); });
      return false;
    }
    const { verdict } = lookup(category, key);
    if (verdict === 'allow') return true;
    if (verdict === 'block') { report(category, key, info, 'blocked'); return false; }
    ask(category, key, info);
    return false;
  }

  // ---- small wrapping helpers ----
  function wrapMethod(proto, name, make) {
    if (!proto) return;
    const desc = getOwnPropertyDescriptor(proto, name);
    if (!desc || typeof desc.value !== 'function') return;
    const orig = desc.value;
    const wrapped = make(orig);
    const proxy = new Proxy(orig, { apply: (t, self, args) => wrapped.call(self, args, t) });
    defineProperty(proto, name, { ...desc, value: proxy });
  }
  function wrapCtor(holder, name, onConstruct) {
    const Orig = holder[name];
    if (typeof Orig !== 'function') return;
    const proxy = new Proxy(Orig, { construct: (t, args, nt) => onConstruct(t, args, nt) });
    const desc = getOwnPropertyDescriptor(holder, name);
    defineProperty(holder, name, { ...(desc || { configurable: true, writable: true }), value: proxy });
  }
  function denied(msg) { return new OrigDOMException(msg || 'Blocked by Site Guard', 'NotAllowedError'); }

  // ======================================================================
  // 1. Crypto-miners
  // ======================================================================
  const MINER_TEXT_RE = /coinhive|CoinHive\.Anonymous|cryptonight|cn_slow_hash|cryptoloot|CRLT\.Anonymous|coinimp|Client\.Anonymous\([^)]*throttle|webminepool|deepMiner|minero\.cc|stratum\+tcp|getHashesPerSecond|hashesPerSecond|startMining|throttleMiner|monero[-_ ]?miner|xmr[-_ ]?miner|randomx_(?:init|hash|create)/i;
  const MINER_URL_RE = /coinhive|cryptonight|cryptoloot|coinimp|webminepool|deepminer|minero|xmr|monero|webmine|(?:^|[\/._-])miner(?:[\/._-]|$)|miner\.js|mining/i;
  const STRATUM_RE = /"method"\s*:\s*"(?:login|submit|getjob)"[\s\S]{0,400}"(?:pass|agent|job_id|nonce|rigid)"|"type"\s*:\s*"(?:auth|submit)"[\s\S]{0,200}"(?:site_key|job_id|nonce)"/;
  const suspiciousBlobs = new OrigWeakSet();
  const suspiciousUrls = new OrigSet();

  function minerTextMatch(s) {
    if (typeof s !== 'string' || s.length < 12) return null;
    const m = MINER_TEXT_RE.exec(s.length > 3e6 ? s.slice(0, 3e6) : s);
    return m ? m[0] : null;
  }
  function bytesToLatin1(buf) {
    try {
      const u8 = buf instanceof ArrayBuffer ? new Uint8Array(buf)
        : ArrayBuffer.isView(buf) ? new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength) : null;
      if (!u8) return '';
      return new OrigTextDecoder('latin1').decode(u8.length > 8e6 ? u8.subarray(0, 8e6) : u8);
    } catch { return ''; }
  }

  // Blob: miners ship their worker code as a blob.
  wrapCtor(W, 'Blob', (t, args, nt) => {
    const blob = OrigReflect.construct(t, args, nt);
    try {
      const parts = args[0];
      if (parts && typeof parts[Symbol.iterator] === 'function') {
        for (const part of parts) {
          const hit = typeof part === 'string' ? minerTextMatch(part)
            : (part instanceof ArrayBuffer || ArrayBuffer.isView(part)) ? minerTextMatch(bytesToLatin1(part)) : null;
          if (hit) { suspiciousBlobs.add(blob); break; }
        }
      }
    } catch { /* ignore */ }
    return blob;
  });
  wrapMethod(URL, 'createObjectURL', (orig) => function (args, t) {
    const url = OrigReflect.apply(t, this, args);
    if (args[0] && suspiciousBlobs.has(args[0])) suspiciousUrls.add(url);
    return url;
  });

  // WebAssembly: look for miner function names inside the module.
  const WASM_MINER_RE = /cryptonight|cn_slow_hash|cn_fast_hash|hash_cn|cryptonight_hash|randomx_(?:init|hash|calculate)|xmrig|coinhive|cryptoloot|coinimp/i;
  function wasmHit(bytes) {
    const s = bytesToLatin1(bytes);
    const m = s && WASM_MINER_RE.exec(s);
    return m ? m[0] : null;
  }
  function minerInfo(what, source) {
    return {
      title: 'Crypto-miner code',
      detail: what + '. Hidden miners use your CPU to make money for someone else, which makes your computer slow and hot.',
      source
    };
  }
  if (typeof WebAssembly === 'object' && WebAssembly) {
    const WA = WebAssembly;
    const gate = async (bytes, src) => {
      const hit = wasmHit(bytes);
      if (!hit) return true;
      return askAfterConfig('miner', 'wasm:' + src, minerInfo('A WebAssembly module with mining code ("' + hit + '")', src));
    };
    for (const name of ['instantiate', 'compile']) {
      wrapMethod(WA, name, () => async function (args, t) {
        const first = args[0];
        if (first instanceof ArrayBuffer || ArrayBuffer.isView(first)) {
          const c = thirdPartyCaller();
          if (!(await gate(first, c.source))) throw new WA.CompileError('Blocked by Site Guard (crypto-miner)');
        }
        return OrigReflect.apply(t, WA, args);
      });
    }
    for (const name of ['instantiateStreaming', 'compileStreaming']) {
      wrapMethod(WA, name, () => async function (args, t) {
        const c = thirdPartyCaller();
        try {
          const resp = await args[0];
          if (resp && typeof resp.clone === 'function') {
            const buf = await resp.clone().arrayBuffer();
            const src = hostOf(resp.url) || c.source;
            if (!(await gate(buf, src))) throw new WA.CompileError('Blocked by Site Guard (crypto-miner)');
            args = [resp, ...Array.prototype.slice.call(args, 1)];
          }
        } catch (e) { if (e instanceof WA.CompileError) throw e; }
        return OrigReflect.apply(t, WA, args);
      });
    }
    wrapCtor(WA, 'Module', (t, args, nt) => {
      const hit = (args[0] instanceof ArrayBuffer || ArrayBuffer.isView(args[0])) && wasmHit(args[0]);
      if (hit) {
        const c = thirdPartyCaller();
        if (!checkSync('miner', 'wasm:' + c.source, minerInfo('A WebAssembly module with mining code ("' + hit + '")', c.source))) {
          throw new WA.CompileError('Blocked by Site Guard (crypto-miner)');
        }
      }
      return OrigReflect.construct(t, args, nt);
    });
  }

  // Workers: miners start one worker per CPU core.
  let workerCount = 0;
  const cores = (navigator.hardwareConcurrency | 0) || 4;
  const WORKER_LIMIT = Math.max(4, Math.ceil(cores / 2));
  function deferredWorker(Real, args, nt, decision) {
    const fake = new OrigEventTarget();
    Object.setPrototypeOf(fake, nt.prototype);
    const queue = [];
    const handlers = {};
    let real = null, dead = false;
    defineProperty(fake, 'postMessage', { value(...a) { if (dead) return; if (real) real.postMessage(...a); else queue.push(a); } });
    defineProperty(fake, 'terminate', { value() { dead = true; if (real) real.terminate(); } });
    for (const type of ['message', 'error', 'messageerror']) {
      defineProperty(fake, 'on' + type, {
        get: () => handlers[type] || null,
        set: (fn) => {
          if (handlers[type]) removeListener.call(fake, type, handlers[type]);
          handlers[type] = typeof fn === 'function' ? fn : null;
          if (handlers[type]) addListener.call(fake, type, handlers[type]);
        }
      });
    }
    decision.then((ok) => {
      if (dead) return;
      if (!ok) { dispatch.call(fake, new OrigEvent('error')); return; }
      real = OrigReflect.construct(Real, args, nt);
      for (const type of ['message', 'messageerror']) {
        addListener.call(real, type, (e) => dispatch.call(fake, new OrigMessageEvent(type, { data: e.data, ports: e.ports })));
      }
      addListener.call(real, 'error', (e) => { const ev = new OrigEvent('error', { cancelable: true }); dispatch.call(fake, ev); if (ev.defaultPrevented) e.preventDefault(); });
      while (queue.length) real.postMessage(...queue.shift());
    });
    return fake;
  }
  for (const name of ['Worker', 'SharedWorker']) {
    wrapCtor(W, name, (t, args, nt) => {
      workerCount++;
      const url = String(args[0] && args[0].href ? args[0].href : args[0]);
      const c = thirdPartyCaller();
      let reason = null, key = null;
      if (suspiciousUrls.has(url)) { reason = 'A background worker built from mining code'; key = 'worker:' + c.source; }
      else if (MINER_URL_RE.test(url.split('?')[0])) { reason = 'A background worker loaded from a miner-like address (' + url.slice(0, 80) + ')'; key = 'worker:' + (hostOf(url) || c.source); }
      else if (workerCount > WORKER_LIMIT) { reason = 'This page started ' + workerCount + ' background workers (your computer has ' + cores + ' CPU cores). Miners start one per core'; key = 'many-workers'; }
      if (!reason || name === 'SharedWorker') {
        if (reason && !checkSync('miner', key, minerInfo(reason, c.source))) throw new OrigDOMException('Blocked by Site Guard', 'SecurityError');
        return OrigReflect.construct(t, args, nt);
      }
      const { verdict } = lookup('miner', key);
      if (verdict === 'allow') return OrigReflect.construct(t, args, nt);
      return deferredWorker(t, args, nt, askAfterConfig('miner', key, minerInfo(reason, c.source)));
    });
  }

  // ======================================================================
  // 2. Password fields read by other sites' scripts
  // ======================================================================
  function isPassword(el) {
    try { return inputType.get.call(el) === 'password'; } catch { return false; }
  }
  function passwordInfo(source) {
    return {
      title: 'Script read your password field',
      detail: 'A script from another website (' + source + ') tried to read what you typed in a password box. Login forms on the site itself are not affected. It got an empty value.',
      source
    };
  }
  defineProperty(HTMLInputElement.prototype, 'value', {
    ...inputValue,
    get() {
      const v = inputValue.get.call(this);
      if (v && isPassword(this)) {
        const c = thirdPartyCaller();
        if (c.third && !checkSync('password', c.source, passwordInfo(c.source))) return '';
      }
      return v;
    }
  });
  wrapCtor(W, 'FormData', (t, args, nt) => {
    const fd = OrigReflect.construct(t, args, nt);
    try {
      const form = args[0];
      if (form instanceof HTMLFormElement) {
        const pw = [...form.elements].filter((el) => el instanceof HTMLInputElement && isPassword(el) && el.name && inputValue.get.call(el));
        if (pw.length) {
          const c = thirdPartyCaller();
          if (c.third && !checkSync('password', c.source, passwordInfo(c.source))) pw.forEach((el) => fd.set(el.name, ''));
        }
      }
    } catch { /* ignore */ }
    return fd;
  });

  // ======================================================================
  // 3. Keystroke logging by other sites' scripts
  // ======================================================================
  const KEY_TYPES = new OrigSet(['keydown', 'keyup', 'keypress', 'input', 'beforeinput', 'textInput']);
  const listenerMap = new OrigWeakMap(); // original -> Map(type|capture -> wrapped)
  function isTextField(t) {
    if (!t || t.nodeType !== 1) return false;
    if (t instanceof HTMLTextAreaElement) return true;
    if (t instanceof HTMLInputElement) return !/^(button|submit|reset|checkbox|radio|range|color|file|image|hidden)$/.test(inputType.get.call(t));
    return !!t.isContentEditable;
  }
  function keylogInfo(source) {
    return {
      title: 'Script listening to your typing',
      detail: 'A script from another website (' + source + ') wants to see the keys you type into boxes on this page. Keyloggers and some "session recording" tools do this. Your typing is hidden from it until you allow it.',
      source
    };
  }
  function guardListener(listener, source) {
    return function (e) {
      if (e && isTextField(e.target) && !checkSync('keylog', source, keylogInfo(source))) return undefined;
      return typeof listener === 'function' ? OrigReflect.apply(listener, this, arguments) : listener.handleEvent(e);
    };
  }
  function captureFlag(opts) { return !!(typeof opts === 'boolean' ? opts : opts && opts.capture); }
  wrapMethod(EventTarget.prototype, 'addEventListener', () => function (args, t) {
    const [type, listener, opts] = args;
    if (listener && KEY_TYPES.has(type) && (typeof listener === 'function' || typeof listener.handleEvent === 'function')) {
      const c = thirdPartyCaller();
      if (c.third && c.url) { // only scripts we can name; unknown callers are often the browser or the page
        let m = listenerMap.get(listener);
        if (!m) { m = new OrigMap(); listenerMap.set(listener, m); }
        const k = type + '|' + captureFlag(opts);
        let wrapped = m.get(k);
        if (!wrapped) { wrapped = guardListener(listener, c.source); m.set(k, wrapped); }
        return OrigReflect.apply(t, this, [type, wrapped, opts]);
      }
    }
    return OrigReflect.apply(t, this, args);
  });
  wrapMethod(EventTarget.prototype, 'removeEventListener', () => function (args, t) {
    const [type, listener, opts] = args;
    const m = listener && listenerMap.get(listener);
    const wrapped = m && m.get(type + '|' + captureFlag(opts));
    if (wrapped) OrigReflect.apply(t, this, [type, wrapped, opts]);
    return OrigReflect.apply(t, this, args);
  });
  // on-handlers such as document.onkeydown = fn
  const handlerOrig = new OrigWeakMap();
  for (const proto of [HTMLElement.prototype, Document.prototype, Window.prototype, W]) {
    for (const type of ['keydown', 'keyup', 'keypress', 'input', 'beforeinput']) {
      const desc = getOwnPropertyDescriptor(proto, 'on' + type);
      if (!desc || !desc.set) continue;
      defineProperty(proto, 'on' + type, {
        ...desc,
        get() { const v = desc.get.call(this); return (v && handlerOrig.get(v)) || v; },
        set(fn) {
          if (typeof fn === 'function') {
            const c = thirdPartyCaller();
            if (c.third && c.url) { const w = guardListener(fn, c.source); handlerOrig.set(w, fn); return desc.set.call(this, w); }
          }
          return desc.set.call(this, fn);
        }
      });
    }
  }

  // ======================================================================
  // 4. Passwords sent to another website
  // ======================================================================
  function currentSecrets() {
    const out = [];
    try {
      const els = querySelectorAll.call(document, 'input');
      for (const el of els) {
        const t = inputType.get.call(el);
        const ac = (el.getAttribute('autocomplete') || '').toLowerCase();
        if (t === 'password' || /cc-number|cc-csc|one-time-code/.test(ac)) {
          const v = inputValue.get.call(el);
          if (v && v.length >= 4) out.push(v);
        }
      }
    } catch { /* ignore */ }
    return out;
  }
  function variants(v) {
    const out = [v, encodeURIComponentOrig(v)];
    try { out.push(btoaOrig(v)); } catch { /* non-latin1 */ }
    return out;
  }
  function bodyText(body) {
    if (body == null) return '';
    if (typeof body === 'string') return body;
    try {
      if (body instanceof URLSearchParams) return body.toString();
      if (body instanceof FormData) { let s = ''; for (const [k, v] of body) s += k + '=' + (typeof v === 'string' ? v : '') + '&'; return s; }
      if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) return bytesToLatin1(body);
    } catch { /* ignore */ }
    return '';
  }
  // Returns the receiving host when a secret leaves to another site, else null.
  function leakTo(url, text) {
    if (!isThirdPartyUrl(url)) return null;
    const secrets = currentSecrets();
    if (!secrets.length) return null;
    let hay = String(url) + ' ' + (text || '');
    try { hay += ' ' + decodeURIComponent(String(url)); } catch { /* ignore */ }
    for (const s of secrets) for (const v of variants(s)) if (v && hay.includes(v)) return hostOf(url) || 'another site';
    return null;
  }
  function exfilInfo(dest, how) {
    return {
      title: 'Password sent to another website',
      detail: 'The page tried to send what you typed in a password or card box to ' + dest + ' (' + how + '). This is how credential stealers work. It is held until you decide.',
      source: dest
    };
  }

  wrapMethod(W, 'fetch', () => async function (args, t) {
    try {
      const input = args[0], init = args[1] || {};
      const url = input instanceof Request ? input.url : String(input && input.href ? input.href : input);
      let text = bodyText(init.body);
      if (!text && input instanceof Request && input.method !== 'GET' && input.method !== 'HEAD') {
        try { text = await input.clone().text(); } catch { /* ignore */ }
      }
      if (!text && init.body instanceof Blob) { try { text = await init.body.text(); } catch { /* ignore */ } }
      const dest = leakTo(url, text);
      if (dest && !(await askAfterConfig('exfil', dest, exfilInfo(dest, 'fetch')))) throw new TypeError('Failed to fetch (blocked by Site Guard)');
    } catch (e) { if (e instanceof TypeError && /Site Guard/.test(e.message)) throw e; }
    return OrigReflect.apply(t, this, args);
  });

  const xhrUrl = new OrigWeakMap();
  wrapMethod(XMLHttpRequest.prototype, 'open', () => function (args, t) {
    xhrUrl.set(this, { url: String(args[1]), async: args.length < 3 || args[2] !== false });
    return OrigReflect.apply(t, this, args);
  });
  wrapMethod(XMLHttpRequest.prototype, 'send', () => function (args, t) {
    const info = xhrUrl.get(this);
    const dest = info && leakTo(info.url, bodyText(args[0]));
    if (!dest) return OrigReflect.apply(t, this, args);
    if (!info.async) {
      if (!checkSync('exfil', dest, exfilInfo(dest, 'XMLHttpRequest'))) throw new OrigDOMException('Blocked by Site Guard', 'NetworkError');
      return OrigReflect.apply(t, this, args);
    }
    askAfterConfig('exfil', dest, exfilInfo(dest, 'XMLHttpRequest')).then((ok) => {
      if (ok) OrigReflect.apply(t, this, args); else this.abort();
    });
    return undefined;
  });

  if (navigator.sendBeacon) {
    wrapMethod(Navigator.prototype, 'sendBeacon', () => function (args, t) {
      const dest = leakTo(String(args[0]), bodyText(args[1]));
      if (dest && !checkSync('exfil', dest, exfilInfo(dest, 'beacon'))) return false;
      return OrigReflect.apply(t, this, args);
    });
  }

  const imgSrc = getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  defineProperty(HTMLImageElement.prototype, 'src', {
    ...imgSrc,
    set(v) {
      const dest = leakTo(String(v), '');
      if (dest && !checkSync('exfil', dest, exfilInfo(dest, 'hidden image request'))) return;
      return imgSrc.set.call(this, v);
    }
  });

  // WebSocket: password leaks and mining-pool messages.
  const wsState = new OrigWeakMap();
  wrapMethod(WebSocket.prototype, 'send', () => function (args, t) {
    let st = wsState.get(this);
    if (st && st.held) { st.queue.push(args); return undefined; }
    const text = typeof args[0] === 'string' ? args[0] : bodyText(args[0]);
    let cat = null, key = null, info = null;
    if (STRATUM_RE.test(text) || minerTextMatch(text)) {
      const h = hostOf(this.url) || 'unknown';
      cat = 'miner'; key = 'pool:' + h;
      info = minerInfo('The page is talking to a mining pool (' + h + ')', h);
    } else {
      const dest = leakTo(this.url, text);
      if (dest) { cat = 'exfil'; key = dest; info = exfilInfo(dest, 'WebSocket'); }
    }
    if (!cat) return OrigReflect.apply(t, this, args);
    const { verdict } = lookup(cat, key);
    if (verdict === 'allow') return OrigReflect.apply(t, this, args);
    st = { held: true, queue: [args] };
    wsState.set(this, st);
    askAfterConfig(cat, key, info).then((ok) => {
      if (!ok) { st.queue.length = 0; try { this.close(); } catch { /* ignore */ } return; }
      st.held = false;
      while (st.queue.length) OrigReflect.apply(t, this, st.queue.shift());
    });
    return undefined;
  });

  // Login forms that post to another site.
  const formSubmit = HTMLFormElement.prototype.submit;
  const releasedForms = new OrigWeakSet();
  function formLeak(form, submitter) {
    try {
      const action = (submitter && submitter.hasAttribute && submitter.hasAttribute('formaction') && submitter.formAction) || form.action || location.href;
      if (!isThirdPartyUrl(action)) return null;
      const hasPw = [...form.elements].some((el) => el instanceof HTMLInputElement && isPassword(el) && inputValue.get.call(el));
      return hasPw ? (hostOf(action) || 'another site') : null;
    } catch { return null; }
  }
  addListener.call(W, 'submit', (e) => {
    const form = e.target;
    if (!(form instanceof HTMLFormElement) || releasedForms.has(form)) return;
    const dest = formLeak(form, e.submitter);
    if (!dest) return;
    if (lookup('exfil', dest).verdict === 'allow') return;
    e.preventDefault();
    askAfterConfig('exfil', dest, exfilInfo(dest, 'login form')).then((ok) => {
      if (ok) { releasedForms.add(form); formSubmit.call(form); }
    });
  }, true);
  wrapMethod(HTMLFormElement.prototype, 'submit', () => function (args, t) {
    const dest = !releasedForms.has(this) && formLeak(this, null);
    if (!dest || lookup('exfil', dest).verdict === 'allow') return OrigReflect.apply(t, this, args);
    askAfterConfig('exfil', dest, exfilInfo(dest, 'form.submit()')).then((ok) => {
      if (ok) { releasedForms.add(this); OrigReflect.apply(t, this, args); }
    });
    return undefined;
  });

  // ======================================================================
  // 5. Sensitive browser features
  // ======================================================================
  function gateAsync(proto, name, category, infoFn) {
    wrapMethod(proto, name, () => async function (args, t) {
      const c = thirdPartyCaller();
      const info = infoFn(args, c);
      if (!(await askAfterConfig(category, info.key || '*', info))) throw denied();
      return OrigReflect.apply(t, this, args);
    });
  }
  const who = (c) => (c.third ? ' (asked by a script from ' + c.source + ')' : '');

  if (W.Clipboard) {
    for (const n of ['readText', 'read']) {
      gateAsync(Clipboard.prototype, n, 'clipboard-read', (a, c) => ({
        title: 'Read your clipboard', source: c.source,
        detail: 'The page wants to read what you last copied' + who(c) + '. Copied passwords or wallet addresses could be taken.'
      }));
    }
    for (const n of ['writeText', 'write']) {
      gateAsync(Clipboard.prototype, n, 'clipboard-write', (a, c) => ({
        title: 'Change your clipboard', source: c.source,
        detail: 'The page wants to replace what you copied' + who(c) +
          (n === 'writeText' && typeof a[0] === 'string' ? ': "' + a[0].slice(0, 80) + (a[0].length > 80 ? '…' : '') + '"' : '') +
          '. Scams use this to swap crypto wallet addresses.'
      }));
    }
  }
  if (W.MediaDevices) {
    gateAsync(MediaDevices.prototype, 'getUserMedia', 'media', (a, c) => {
      const k = a[0] || {};
      const what = k.video && k.audio ? 'camera and microphone' : k.video ? 'camera' : 'microphone';
      return { title: 'Use your ' + what, source: c.source, detail: 'The page wants to turn on your ' + what + who(c) + '. Chrome will also ask after you allow it here.' };
    });
    gateAsync(MediaDevices.prototype, 'getDisplayMedia', 'screen', (a, c) => ({
      title: 'Record your screen', source: c.source, detail: 'The page wants to capture your screen or a window' + who(c) + '.'
    }));
  }
  if (W.Geolocation) {
    const realIds = new OrigMap();
    let fakeId = 1e6;
    const locInfo = (c) => ({ title: 'See your location', source: c.source, detail: 'The page wants your physical location' + who(c) + '.' });
    const locDenied = { code: 1, message: 'Blocked by Site Guard', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 };
    wrapMethod(Geolocation.prototype, 'getCurrentPosition', () => function (args, t) {
      askAfterConfig('location', '*', locInfo(thirdPartyCaller())).then((ok) => {
        if (ok) OrigReflect.apply(t, this, args); else if (typeof args[1] === 'function') args[1](locDenied);
      });
    });
    wrapMethod(Geolocation.prototype, 'watchPosition', () => function (args, t) {
      const id = fakeId++;
      askAfterConfig('location', '*', locInfo(thirdPartyCaller())).then((ok) => {
        if (!realIds.has(id)) return; // cleared meanwhile
        if (ok) realIds.set(id, OrigReflect.apply(t, this, args)); else if (typeof args[1] === 'function') args[1](locDenied);
      });
      realIds.set(id, null);
      return id;
    });
    wrapMethod(Geolocation.prototype, 'clearWatch', () => function (args, t) {
      if (realIds.has(args[0])) { const r = realIds.get(args[0]); realIds.delete(args[0]); if (r != null) OrigReflect.apply(t, this, [r]); return; }
      return OrigReflect.apply(t, this, args);
    });
  }
  if (W.Notification && Notification.requestPermission) {
    wrapMethod(Notification, 'requestPermission', () => function (args, t) {
      const cb = typeof args[0] === 'function' ? args[0] : null;
      const c = thirdPartyCaller();
      const p = askAfterConfig('notifications', '*', {
        title: 'Show notifications', source: c.source,
        detail: 'The page wants to send you pop-up notifications' + who(c) + '. Scam sites use them to push fake virus alerts.'
      }).then((ok) => (ok ? OrigReflect.apply(t, Notification, []) : 'denied'));
      if (cb) p.then(cb);
      return p;
    });
  }
  if (W.PushManager) {
    gateAsync(PushManager.prototype, 'subscribe', 'notifications', (a, c) => ({
      title: 'Show notifications', source: c.source, detail: 'The page wants to subscribe you to push notifications' + who(c) + '.'
    }));
  }
  for (const n of ['showOpenFilePicker', 'showSaveFilePicker', 'showDirectoryPicker']) {
    if (typeof W[n] === 'function') {
      gateAsync(W, n, n === 'showDirectoryPicker' ? 'folders' : 'files', (a, c) => ({
        title: n === 'showDirectoryPicker' ? 'Open a whole folder on your computer' : n === 'showSaveFilePicker' ? 'Save a file on your computer' : 'Open files on your computer',
        source: c.source,
        detail: n === 'showDirectoryPicker'
          ? 'The page wants access to a whole folder on your computer' + who(c) + '. If you allow it, it can read (and may ask to change) every file inside the folder you pick.'
          : 'The page wants to read or write files on your computer through Chrome\'s file picker' + who(c) + '. You will still pick the file yourself.'
      }));
    }
  }
  for (const [ctor, method, label] of [['USB', 'requestDevice', 'USB device'], ['HID', 'requestDevice', 'keyboard/HID device'],
    ['Serial', 'requestPort', 'serial port'], ['Bluetooth', 'requestDevice', 'Bluetooth device']]) {
    if (W[ctor] && W[ctor].prototype) {
      gateAsync(W[ctor].prototype, method, 'devices', (a, c) => ({
        title: 'Connect to a ' + label, source: c.source, detail: 'The page wants to talk to a ' + label + ' plugged into your computer' + who(c) + '.'
      }));
    }
  }

  // MIDI instruments (sysex can reprogram the device), pointer lock, keyboard lock, NFC.
  if (typeof Navigator.prototype.requestMIDIAccess === 'function') {
    gateAsync(Navigator.prototype, 'requestMIDIAccess', 'midi', (a, c) => ({
      title: 'Control your MIDI devices', source: c.source,
      detail: 'The page wants to use MIDI instruments or controllers plugged into your computer' + who(c) +
        (a[0] && a[0].sysex ? ', with full (sysex) access that can reprogram them' : '') + '.'
    }));
  }
  if (typeof Element.prototype.requestPointerLock === 'function') {
    gateAsync(Element.prototype, 'requestPointerLock', 'pointer-lock', (a, c) => ({
      title: 'Lock and hide your mouse pointer', source: c.source,
      detail: 'The page wants to hide your mouse pointer and keep it inside the page' + who(c) + '. Games use this; scam pages use it so you cannot click away. Press Esc to get the pointer back.'
    }));
  }
  if (W.Keyboard && typeof Keyboard.prototype.lock === 'function') {
    gateAsync(Keyboard.prototype, 'lock', 'keyboard-lock', (a, c) => ({
      title: 'Capture system keys', source: c.source,
      detail: 'The page wants to catch keys like Esc, Alt+Tab and the Windows key while in full screen' + who(c) + '. Scam pages use this to make it hard to leave. Hold Esc to get out.'
    }));
  }
  if (W.NDEFReader) {
    for (const [m, what] of [['scan', 'read NFC tags and cards'], ['write', 'write to NFC tags'], ['makeReadOnly', 'lock NFC tags permanently']]) {
      if (typeof NDEFReader.prototype[m] === 'function') {
        gateAsync(NDEFReader.prototype, m, 'nfc', (a, c) => ({
          title: 'Use NFC', source: c.source, detail: 'The page wants to ' + what + ' held near your device' + who(c) + '.'
        }));
      }
    }
  }

  // ======================================================================
  // 6. Pop-up tabs and windows, and redirects to another website
  // ======================================================================
  const gestureActive = () => !!(navigator.userActivation && navigator.userActivation.isActive);
  function absUrl(u) { try { return new OrigURL(String(u), location.href).href; } catch { return ''; } }
  function popupInfo(url, how, c) {
    const h = hostOf(url) || 'a new page';
    return {
      title: 'Pop-up tab blocked', url, source: h,
      detail: 'The page tried to open ' + h + ' in a new tab or window (' + how + ')' + who(c) +
        '. Pop-up ads and scam pages do this when you click anywhere on them. "Allow once" opens it now.'
    };
  }
  // Same site: allowed when you just clicked something. Another site: always asked.
  function popupNeedsAsk(url) {
    if (!url || /^(about|javascript):/i.test(url)) return !gestureActive();
    if (!/^(https?|blob|data):/i.test(url)) return false;
    return isThirdPartyUrl(url) || !gestureActive();
  }
  function popupKey(url) { const h = hostOf(url); return h ? party(h) : 'blank'; }
  wrapMethod(W, 'open', () => function (args, t) {
    const url = absUrl(args[0] == null || args[0] === '' ? 'about:blank' : args[0]);
    if (!popupNeedsAsk(url)) return OrigReflect.apply(t, this, args);
    const c = thirdPartyCaller();
    if (checkSync('popups', popupKey(url), popupInfo(url, 'window.open', c))) return OrigReflect.apply(t, this, args);
    return null;
  });
  const anchorTarget = getOwnPropertyDescriptor(HTMLAnchorElement.prototype, 'target');
  function scriptPopupLink(a) {
    if (!(a instanceof HTMLAnchorElement)) return null;
    const tg = (anchorTarget.get.call(a) || '').toLowerCase();
    if (!tg || tg === '_self' || tg === '_parent' || tg === '_top') return null;
    const href = anchorHref.get.call(a) || '';
    if (!/^https?:/i.test(href) || a.hasAttribute('download')) return null;
    return popupNeedsAsk(href) ? href : null;
  }

  // Redirects: the top page moving you to another website by itself (no click from you).
  if (W.top === W && W.navigation && typeof W.navigation.addEventListener === 'function') {
    const released = new OrigSet();
    addListener.call(W.navigation, 'navigate', (e) => {
      try {
        if (!e.cancelable || e.userInitiated || e.hashChange || e.downloadRequest != null) return;
        if (e.navigationType === 'traverse' || e.navigationType === 'reload') return;
        const dest = e.destination && e.destination.url;
        if (!dest || !/^https?:/i.test(dest)) return;
        if (released.has(dest)) { released.delete(dest); return; }
        if (!isThirdPartyUrl(dest) || gestureActive()) return;
        const h = hostOf(dest);
        const key = party(h);
        const info = {
          title: 'Redirect to another website blocked', url: dest, source: h,
          detail: 'This page tried to send you to ' + h + ' by itself, without you clicking a link. Fake prize pages and scam ads do this. "Allow once" goes there now.'
        };
        if (config && lookup('redirects', key).verdict === 'allow') return;
        e.preventDefault();
        askAfterConfig('redirects', key, info).then((ok) => {
          if (ok) { released.add(dest); location.assign(dest); }
        });
      } catch { /* never break navigation on our own error */ }
    });
  }

  // Downloads started by a script without a click from you.
  const anchorHref = getOwnPropertyDescriptor(HTMLAnchorElement.prototype, 'href');
  function scriptDownload(a) {
    if (!(a instanceof HTMLAnchorElement)) return null;
    const href = anchorHref.get.call(a) || '';
    if (!a.hasAttribute('download') && !/^(blob|data):/i.test(href)) return null;
    if (navigator.userActivation && navigator.userActivation.isActive) return null; // you just clicked something
    return a.getAttribute('download') || href.slice(0, 60);
  }
  function dlInfo(name, c) {
    return { title: 'Download a file by itself', source: c.source, detail: 'The page tried to save a file ("' + name + '") to your computer without you clicking anything' + who(c) + '.' };
  }
  wrapMethod(HTMLElement.prototype, 'click', () => function (args, t) {
    const pop = scriptPopupLink(this);
    if (pop && !checkSync('popups', popupKey(pop), popupInfo(pop, 'a script clicked a hidden link', thirdPartyCaller()))) return undefined;
    const name = this instanceof HTMLAnchorElement && scriptDownload(this);
    if (!name) return OrigReflect.apply(t, this, args);
    askAfterConfig('downloads', '*', dlInfo(name, thirdPartyCaller())).then((ok) => { if (ok) OrigReflect.apply(t, this, args); });
    return undefined;
  });
  wrapMethod(EventTarget.prototype, 'dispatchEvent', () => function (args, t) {
    const ev = args[0];
    if (ev && ev.type === 'click' && this instanceof HTMLAnchorElement) {
      const pop = scriptPopupLink(this);
      if (pop && !checkSync('popups', popupKey(pop), popupInfo(pop, 'a script clicked a hidden link', thirdPartyCaller()))) return false;
      const name = scriptDownload(this);
      if (name) {
        askAfterConfig('downloads', '*', dlInfo(name, thirdPartyCaller())).then((ok) => {
          if (ok) OrigReflect.apply(HTMLAnchorElement.prototype.click, this, []);
        });
        return false;
      }
    }
    return OrigReflect.apply(t, this, args);
  });
})();
