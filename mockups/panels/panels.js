// Mockup only: the shell, the sample data and the parts the six pages share. Nothing here ships.
const page = document.body.dataset.page, variant = document.body.dataset.variant
const ICONS = {
  Search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  Upcoming: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M8 3v4M16 3v4"/>',
  Requests: '<path d="M4 6h16M4 12h16M4 18h10"/>',
  Admin: '<path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="2.5"/><circle cx="8" cy="17" r="2.5"/>',
  Account: '<circle cx="12" cy="8" r="4"/><path d="M5 20c0-3.5 3-5.5 7-5.5s7 2 7 5.5"/>',
}
const who = page === 'admin' ? 'crafty' : 'sam'
document.body.insertAdjacentHTML('afterbegin', `<header class="top"><a class="mark" href="index.html">Arrmy</a><nav class="nav" aria-label="Main">${
  Object.keys(ICONS).filter((name) => name !== 'Admin' || page === 'admin').map((name) => `<a href="#"${name.toLowerCase() === page ? ' aria-current="page"' : ''}><svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>${name}</a>`).join('')
}</nav><div class="me"><span><span class="long">Signed in as </span>${who}</span><button>Sign out</button></div></header>`)
const links = (p, name) => `${name}: ${['a', 'b', 'c'].map((v) => `<a href="${p}-${v}.html"${p === page && v === variant ? ' aria-current="page"' : ''}>${v.toUpperCase()}</a>`).join('')}`
document.body.insertAdjacentHTML('beforeend', `<p class="which">${links('admin', 'Admin')} &nbsp; ${links('account', 'Account')} &nbsp; <a href="index.html">All six</a></p>`)

const APPS = [['Radarr', '5.14.0'], ['Sonarr', '4.0.11'], ['Lidarr', '2.8.2'], ['Prowlarr', '1.28.2'], ['qBittorrent', '5.0.3'], ['Bazarr', '1.5.1'], ['SABnzbd', '', 'Connection refused. The container is stopped.'], ['LazyLibrarian', '1.11'], ['Kavita', '0.8.4'], ['Mangarr', '0.3.1'], ['Suwayomi', '2.0'], ['Kapowarr', '1.1.1'], ['VPN (gluetun)', '3.40'], ['Plex', '1.41.3'], ['Audiobookshelf', '2.17.5']]
const PEOPLE = [
  { name: 'crafty', role: 'Admin', plays: 'Crafty', abs: 'Already existed', kavita: 'Already existed', plex: 'Server owner' },
  { name: 'sam', role: 'Requester', plays: 'Sam', abs: 'Made by Arrmy', kavita: 'Made by Arrmy', plex: 'Accepted' },
  { name: 'priya', role: 'Requester', plays: 'Nobody yet', abs: 'Made by Arrmy', kavita: 'Already existed', plex: 'Invited 28 Dec 2026' },
  { name: 'jonas', role: 'Requester', plays: 'Jonas', abs: 'Made by Arrmy', kavita: 'Made by Arrmy', plex: 'Not invited' },
]
const kv = (p) => `<dl class="kv"><dt>Plays as</dt><dd>${p.plays}</dd><dt>Audiobookshelf</dt><dd>${p.abs}</dd><dt>Kavita</dt><dd>${p.kavita}</dd><dt>Plex invite</dt><dd>${p.plex}</dd></dl>`
const acts = (p) => `<div class="acts"><button class="btn">Set the Plex name</button>${p.role === 'Admin' ? '' : '<button class="btn">Send Plex invite</button><button class="btn">Reset password</button><button class="btn danger-word">Delete</button>'}</div>`
const newRequester = `<details class="form-fold"><summary class="btn">New Requester</summary><form class="new"><label>Username<input autocomplete="off"></label><label>Password<input type="password" autocomplete="new-password"></label><label>Email for Plex (optional)<input type="email" autocomplete="off"></label><button class="btn" type="button">Create account</button></form></details>`

const PARTS = {
  cases: `
<article class="case"><img src="../img/dune-part-two-2024.jpg" alt=""><div><p class="meta"><span class="flag problem">Needs the Admin</span>Problem 41, reported by sam 2 hours ago</p><h3><a href="#">Dune: Part Two (2024)</a></h3><blockquote><b>"No sound in the second half."</b> The Doctarr found that the audio track ends at 1:21:07. Two other releases are available.</blockquote></div><div class="wide"><div class="acts"><button class="btn">Try another release</button><button class="btn">Mark as resolved</button></div></div></article>
<article class="case"><img src="../img/fallout.jpg" alt=""><div><p class="meta"><span class="flag stuck">Stuck</span>Request by priya, 3 days ago</p><h3><a href="#">Fallout (2024), season 2</a></h3><p>No release was found after 6 searches.</p></div><div class="wide"><div class="acts"><button class="btn">Search again</button><button class="btn">Try another release</button></div></div></article>`,
  apps: `<ul class="apps">${APPS.map(([name, version, error]) => `<li${error ? ' class="down"' : ''}><a href="#">${name}</a><span class="v">${version}</span><span>${error ? 'Down' : 'Up'}</span>${error ? `<span class="why">${error}</span>` : ''}</li>`).join('')}</ul>`,
  dots: `<ul class="dots">${[...APPS].sort((a, b) => !!b[2] - !!a[2]).map(([name, , error]) => error ? `<li class="down"><a href="#">${name}</a> Down<span>${error}</span></li>` : `<li><a href="#">${name}</a></li>`).join('')}</ul>`,
  disks: `
<div class="disk"><p><b>Media disk</b><span>5.2 TB of 8 TB</span></p><progress max="8" value="5.2" aria-label="Media disk used"></progress><small>Full in about 7 months at this rate.</small></div>
<div class="disk"><p><b>Downloads disk</b><span>310 GB of 1 TB</span></p><progress max="1000" value="310" aria-label="Downloads disk used"></progress><small>Steady for the last 30 days.</small></div>`,
  couldGo: `<details><summary>12 titles not played for 6 months, using 214 GB</summary><ul class="lines"><li><b><a href="#">Gladiator II (2024)</a></b> 18.2 GB, last played 14 Apr 2026</li><li><b><a href="#">Dune (1984)</a></b> 9.4 GB, never played</li><li><b><a href="#">Andor</a></b> 61 GB, last played 2 Mar 2026</li></ul></details>`,
  indexers: `<table><thead><tr><th scope="col">Indexer</th><th scope="col">Grabbed</th><th scope="col">Finished</th></tr></thead><tbody><tr><td>1337x</td><td>212</td><td>198</td></tr><tr><td>TorrentGalaxy</td><td>94</td><td>90</td></tr><tr class="bad"><td>LimeTorrents</td><td>31</td><td>9</td></tr></tbody></table>`,
  audit: `<div class="scroll" tabindex="0" role="region" aria-label="Audit log"><table><thead><tr><th scope="col">When</th><th scope="col">Who</th><th scope="col">What</th><th scope="col">Detail</th></tr></thead><tbody><tr><td>1 Jan 2027, 09:12</td><td>sam</td><td>Sign in</td><td class="wrap"></td></tr><tr><td>1 Jan 2027, 09:14</td><td>sam</td><td>Request</td><td class="wrap">Dune: Part Two (2024)</td></tr><tr><td>31 Dec 2026, 22:40</td><td>crafty</td><td>Reset password</td><td class="wrap">priya</td></tr><tr><td>31 Dec 2026, 18:03</td><td>crafty</td><td>Remove and delete files</td><td class="wrap">Jodorowsky's Dune (2013)</td></tr><tr><td>31 Dec 2026, 14:02</td><td>priya</td><td>Sign in</td><td class="wrap"></td></tr></tbody></table></div>`,
  newRequester,
  peopleRows: `<ul class="people">${PEOPLE.map((p) => `<li><details><summary class="person"><span class="avatar">${p.name[0]}</span><span><b>${p.name}</b><span class="flag">${p.role}</span><small>Plays as ${p.plays}. Plex: ${p.plex.toLowerCase()}.</small></span><span class="muted">Manage</span></summary><div class="manage">${kv(p)}${acts(p)}</div></details></li>`).join('')}</ul>`,
  peopleTable: `<div class="scroll" tabindex="0" role="region" aria-label="Accounts"><table><thead><tr><th scope="col">Account</th><th scope="col">Plays as</th><th scope="col">Audiobookshelf</th><th scope="col">Kavita</th><th scope="col">Plex invite</th><th scope="col"><span class="sr">Actions</span></th></tr></thead><tbody>${PEOPLE.map((p) => `<tr><td><b>${p.name}</b> &nbsp;<span class="flag">${p.role}</span></td><td>${p.plays}</td><td>${p.abs}</td><td>${p.kavita}</td><td>${p.plex}</td><td><button class="btn" aria-label="Manage ${p.name}">Manage</button></td></tr>`).join('')}</tbody></table></div>`,
  peopleCards: `<ul class="accounts">${PEOPLE.map((p) => `<li><div class="account-head"><span class="avatar">${p.name[0]}</span><h3>${p.name}</h3><span class="flag">${p.role}</span></div>${kv(p)}${acts(p)}</li>`).join('')}</ul>`,
}
document.querySelectorAll('[data-part]').forEach((el) => { el.innerHTML = PARTS[el.dataset.part] })

// Admin A: one section at a time, chosen by the address's #part
const tabs = [...document.querySelectorAll('[data-tab]')]
if (tabs.length) {
  const show = () => {
    const id = tabs.some((t) => t.id === location.hash.slice(1)) ? location.hash.slice(1) : tabs[0].id
    tabs.forEach((t) => { t.hidden = t.id !== id })
    document.querySelectorAll('.tabs a').forEach((a) => a.getAttribute('href') === `#${id}` ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'))
  }
  addEventListener('hashchange', show)
  show()
}
