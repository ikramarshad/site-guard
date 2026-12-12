// Site ownership helpers shared with the background (same rules as guard.js).
'use strict';
const sgParty = (() => {
  const TWO_PART = new Set(('co.uk org.uk ac.uk gov.uk me.uk com.au net.au org.au edu.au co.nz co.in net.in org.in ' +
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
  const OWNER_OF = new Map();
  for (const k in OWNERS) for (const d of OWNERS[k].split(' ')) OWNER_OF.set(d, 'owner:' + k);
  function party(host) {
    const reg = regDomain(host);
    if (OWNER_OF.has(reg)) return OWNER_OF.get(reg);
    if (/^google\.(?:com?\.)?[a-z]{2,3}$/.test(reg)) return 'owner:google';
    return reg;
  }
  return { regDomain, party };
})();
