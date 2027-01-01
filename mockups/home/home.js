// Fills the three home mockups: the shell, then every [data-row] from the sample titles below.
const MOVIES = [['wicked-2024', 'Wicked', '2024'], ['gladiator-ii-2024', 'Gladiator II', '2024'], ['the-wild-robot-2024', 'The Wild Robot', '2024'], ['oppenheimer-2023', 'Oppenheimer', '2023'], ['interstellar-2014', 'Interstellar', '2014'], ['parasite-2019', 'Parasite', '2019'], ['spirited-away-2001', 'Spirited Away', '2001'], ['the-grand-budapest-hotel-2014', 'The Grand Budapest Hotel', '2014'], ['dune-2021', 'Dune', '2021'], ['dr-strangelove-or-how-i-learned-to-stop-worrying-and-love-the-bomb-1964', 'Dr. Strangelove', '1964']]
  .map(([img, t, y]) => ({ img, t, m: `${y}, Movie` }))
const SHOWS = [['the-last-of-us', 'The Last of Us', '2023'], ['fallout', 'Fallout', '2024'], ['only-murders-in-the-building', 'Only Murders in the Building', '2021'], ['andor', 'Andor', '2022'], ['stranger-things', 'Stranger Things', '2016'], ['ted-lasso', 'Ted Lasso', '2020'], ['dune-prophecy', 'Dune: Prophecy', '2024'], ['the-bear', 'The Bear', '2022']]
  .map(([img, t, y]) => ({ img, t, m: `${y}, TV` }))
const ROWS = {
  movies: MOVIES,
  shows: SHOWS,
  popular: MOVIES.flatMap((m, i) => [m, SHOWS[i]]).filter(Boolean),
  upcoming: [['spider-man-beyond-the-spider-verse-2027', 'Spider-Man: Beyond the Spider-Verse', 'June 2027'], ['shrek-5-2027', 'Shrek 5', 'June 2027'], ['', 'The Batman: Part II', 'October 2027'], ['frozen-iii-2027', 'Frozen III', 'November 2027'], ['avengers-secret-wars-2027', 'Avengers: Secret Wars', 'December 2027']]
    .map(([img, t, when]) => ({ img, t, m: `${when}, Movie` })),
  requests: [['dune-part-two-2024', 'Dune: Part Two', '2024, Movie', 'sam', 'downloading', 43], ['severance', 'Severance', 'TV, Seasons 1, 2', 'alex', 'available'], ['slow-horses', 'Slow Horses', 'TV, Season 1', 'sam', 'requested'], ['paddington-2-2017', 'Paddington 2', '2017, Movie', 'kim', 'available'], ['the-bear', 'The Bear', 'TV, Seasons 1, 2, 3', 'alex', 'available'], ['andor', 'Andor', 'TV, Season 2', 'kim', 'requested']]
    .map(([img, t, m, by, status, pc]) => ({ img, t, m, by, status, pc, word: status[0].toUpperCase() + status.slice(1) + (pc ? ` ${pc}%` : '') })),
  genres: [['Action', 'dune-part-two-2024-backdrop'], ['Adventure', 'dune-2021-backdrop'], ['Animation', 'the-wild-robot-2024'], ['Comedy', 'paddington-2-2017'], ['Crime', 'only-murders-in-the-building-backdrop'], ['Drama', 'oppenheimer-2023'], ['Fantasy', 'wicked-2024-backdrop'], ['Science Fiction', 'interstellar-2014'], ['Thriller', 'parasite-2019']]
    .map(([t, img]) => ({ t, img })),
  showGenres: [['Action & Adventure', 'fallout'], ['Comedy', 'ted-lasso'], ['Crime', 'slow-horses'], ['Drama', 'the-bear'], ['Mystery', 'severance-backdrop'], ['Sci-Fi & Fantasy', 'andor']].map(([t, img]) => ({ t, img })),
  studios: ['Disney', 'Pixar', 'Marvel Studios', 'Warner Bros.', 'Universal', 'Paramount', 'Sony Pictures', '20th Century Studios', 'A24', 'Studio Ghibli', 'DreamWorks', 'Lionsgate'].map((t) => ({ t })),
}
const art = (x) => (x.img ? `<img src="../img/${x.img}.jpg" alt="" loading="lazy">` : `<span class="blank" aria-hidden="true">${x.t}</span>`)
const AS = {
  card: (x) => `<li><a class="t" href="#"><span class="art">${art(x)}${x.status ? `<span class="tag ${x.status}">${x.word}</span>` : ''}</span><span class="words"><b>${x.t}</b>${x.by ? `Requested by ${x.by}` : x.m}</span></a></li>`,
  wide: (x) => `<li><a class="req" href="#">${art(x)}<span><b>${x.t}</b><small>${x.m}</small><small>Requested by ${x.by}</small><span class="is st-${x.status}">${x.word}</span>${x.pc ? `<progress value="${x.pc}" max="100" aria-label="Downloaded"></progress>` : ''}</span></a></li>`,
  mini: (x) => `<li><a href="#">${art(x)}<span><b>${x.t}</b><small>${x.m}, by ${x.by}</small><span class="is st-${x.status}">${x.word}</span></span></a></li>`,
  tile: (x) => `<li><a class="tile${x.img ? '' : ' name'}" href="#">${x.img ? art(x) : ''}<span>${x.t}</span></a></li>`,
  chip: (x) => `<a href="#">${x.t}</a>`,
  link: (x) => `<a href="#">${x.t}</a>`,
}
for (const el of document.querySelectorAll('[data-row]')) el.innerHTML = ROWS[el.dataset.row].slice(0, el.dataset.max || 99).map(AS[el.dataset.as || 'card']).join('')

const NAV = [['Search', '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>'], ['Upcoming', '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M8 3v4M16 3v4"/>'], ['Requests', '<path d="M4 6h16M4 12h16M4 18h10"/>'], ['Account', '<circle cx="12" cy="8" r="4"/><path d="M5 20c0-3.5 3-5.5 7-5.5s7 2 7 5.5"/>']]
document.body.insertAdjacentHTML('afterbegin', `<header class="top"><a class="mark" href="#">Arrmy</a><nav class="nav" aria-label="Main">${NAV.map(([name, icon], i) => `<a href="#"${i ? '' : ' aria-current="page"'}><svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>${name}</a>`).join('')}</nav><form class="me"><span><span class="long">Signed in as </span>sam</span><button type="button">Sign out</button></form></header>`)
document.body.insertAdjacentHTML('beforeend', `<p class="which">Mockup of the main page: <a href="a.html">A, Shelves</a><a href="b.html">B, Featured</a><a href="c.html">C, Side rail</a><a href="../index.html">All mockups</a></p>`)
