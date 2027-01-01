# Design Guide

How every page in Arrmy looks. Decided with the Admin on 31 Dec 2026 from an interview and three mockup directions; the chosen one is Cinema with rounded corners.

## Start here

- The reference is the static mockup in `mockups/refined/` (open `mockups/index.html`). When this page does not answer a question, do what the mockup does. `mockups/refined/style.css` holds every value named here.
- The pages under `src/` are still plain HTML without CSS. Restyling them changes the look, not the behaviour: keep their features, URLs, query parameters and server actions, apart from the changes listed under "Needs new data or behaviour".
- Words in capitals in [GLOSSARY.md](GLOSSARY.md) (Request, Requester, Admin, Problem, Stuck, Request Log, Media Type, Available) are domain terms. Use them exactly and never a synonym.
- Arrmy no longer follows the craftyplayz.com design guide. Only its general rules were kept (dark only, system font, British English, motion, accessibility), and they are written out below.

## Who it is for

- **Requesters:** non-technical adults who use Netflix and nothing more, on phones and laptops equally. Design at 390px first; 320px must not break; then let it grow.
- **The Admin:** on a desktop almost always. Admin-only parts are compact; Requester pages are comfortable.
- **Feeling:** art-led like Plex, Netflix and Overseerr. Never like Sonarr or Radarr: no dense toolbars, no icon clutter.
- **Name:** a plain "Arrmy" wordmark in type. No logo and no military theme.

## Principles in priority order

When two clash, the earlier one wins.

1. **The pictures carry the page.** Posters and backdrops lead; the interface stays out of the way. Depth comes from pictures, scrims and spacing, not from boxes.
2. **One job per page, one primary button per view.** Details live behind a click; empty things are hidden.
3. **A Request's status is the first thing seen.** On a Request page it sits directly under the title, above everything else.
4. **Fits every screen.** One layout from 320px to 2560px, with breakpoints only at 640px, 900px and 1700px.
5. **A Requester never sees the Admin's detail.** See "What a Requester never sees".
6. **Quick, calm motion.** Colour, opacity and transform only, under 200ms.

## Colour: dark only

One look. Colour themes and a light mode are out of scope.

| Token | Value | Use |
|---|---|---|
| `--bg` | `#0a0a0b` | Page background |
| `--raise` | `#1a1a1d` | Behind a poster while it loads; the missing-poster tile |
| `--raise-2` | `#26262a` | Secondary buttons, loading shapes |
| `--text` | `#f4f4f5` | Body text; the selected chip's background |
| `--soft` | `#c6c6cc` | Secondary text |
| `--muted` | `#a0a0a8` | Meta, times, counts. Nothing darker is ever text |
| `--line` | `#2a2a2e` | Table row lines |
| `--field-line` | `#7b7b84` | Borders of form fields |
| `--amber` | `#f5b82e` | The primary button, the current tab, progress, the focus ring |
| `--on-amber` | `#171102` | Text on amber |
| `--green` | `#86dfa9` | Available, and an app that is up |
| `--stuck` | `#cbb8ff` | Stuck, as an outlined label or note |
| `--danger` | `#ff8d85` | Failed, "Needs the Admin"; the danger button is `#a8231c` with white text |

- **Amber means act or "you are here".** The primary button, the current tab, progress and focus. Never decoration, and never for Stuck or danger.
- **No amber inside Admin areas.** The Admin area of a Request page and the whole Admin page are neutral: grey buttons and a white focus ring, so they read as a different zone.
- **Status is never colour alone.** Every status carries its word: Requested, Downloading with its percentage, Available, Stuck, Failed.
- **Text on a picture needs a scrim.** A black gradient sits between a backdrop and any text; never rely on the picture being dark.
- Text contrast is at least WCAG AA: 4.5:1 for body text, 3:1 for large text and interface parts.

## Type, spacing and corners

- **Font:** the system font stack, `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`. No web fonts and no icon fonts.
- **Requester pages:** 16px body with line-height 1.5; overviews 17px (18px on desktop); tap targets at least 44px, the primary button 54px.
- **Admin parts:** 14px with line-height 1.45; controls 44px on phones and 36px on desktop.
- **Headings:** bold (750 to 800) with tight letter-spacing. Page title up to 72px, title-page name `clamp(28px, 8.4vw, 72px)`, section headings 24px (28px on desktop).
- **Side padding (`--edge`):** 16px, then 28px from 640px, 48px from 900px, 72px from 1700px.

| Corner | Value | Used on |
|---|---|---|
| `--r` | 12px | Posters, the search field, "Needs you" panels |
| `--r-sm` | 8px | Posters in Requests rows, loading shapes, compact buttons and fields |
| 10px | | Buttons, sign-in fields, the Stuck note |
| 6px | | Status labels on posters, Admin flags |
| 22px | | Media Type chips |
| 50% | | Cast photos, tracker dots |

## The shell

- **Laptops (900px and up):** a slim top bar: the wordmark, then Search, Requests and (for the Admin only) Admin, then "Signed in as" with the username and a Sign out button.
- **Phones:** the links move to a fixed bottom tab bar, 60px tall, with a small icon and a text label each. The top keeps the wordmark, the username and Sign out.
- The current link is amber and has `aria-current="page"`. The bar has room for 5 tabs; Watchlist is the next one.
- On pages with a backdrop the top bar sits over the picture.
- Every page starts with a "Skip to content" link.

## Pages

### Search, before typing

- The search field over a full-bleed backdrop of one featured title, with its name in very large type.
- Media Type chips under the field in one row that scrolls sideways inside its own strip: All, Movies, TV today, and one chip per Media Type as later stages arrive.
- Then sideways rows with scroll-snap: "Recent Requests" as wide cards with their status, "Popular" and "Upcoming" (only titles nobody has requested), "Movies", "Movies by genre", "Studios", "TV shows" and "Shows by genre". Genres are wide picture tiles, studios wide tiles with the name in type.
- From 900px a row has no scroll bar: two arrows beside its name move it a screenful, and the one with nowhere to go is dimmed. A phone swipes and shows no arrows.

### Search results

- A poster grid: 3 across on a phone, 4 from 640px, 5 from 900px, 7 from 1700px.
- Each card shows only the title, year, Media Type and, if requested, the status as a small label in the bottom-left corner of the poster.
- No Request button on a card. Every card opens its title page, so nothing is requested by a slip of the thumb.
- Long titles wrap under the poster.
- When later Media Types arrive, every cover keeps its real shape (square for Audiobooks, Music and Podcasts) and a row's covers stand on one line at the bottom.

### Title page and Request page: one look

- A full-bleed backdrop behind the top, the poster overlapping it, the name large, then year and Media Type.
- One line of facts (rating, runtime, genres), the overview, a "Watch the trailer" link, and the cast as a sideways strip of round photos.
- **Nobody has requested it:** for TV, a season picker: tick boxes in a fieldset, Specials unticked, small "All" and "None" buttons. Then the one primary button, "Request".
- **Requested:** directly under the title, the status in large type with the percentage in amber and a 6px progress bar, then the 4-stage tracker, then "Requested by" with the name and time. The rest of the page is unchanged.
- **The tracker:** Requested, Found, Downloading, Available as four dots on one line, each with its time or percentage. Retries are folded into the stage they belong to.

### Requests

- One list, newest first. Borderless rows separated by space only.
- Each row: the poster (104px wide on a phone), the title with its year, Media Type and seasons, who requested it, when, and the status. A download shows a bar and its percentage.
- A Stuck Request shows a Requester exactly: "This Request is Stuck. Please notify the Admin." The reason is for the Admin only.
- The whole row is the link to the Request.
- Empty: "Nothing has been requested yet." with a link to Search.

### The Admin area of a Request

- The Admin first sees exactly what a Requester sees. Then one marked zone: a grey header band reading "Admin" and "Only the Admin sees this", on a black, sunken, compact area.
- Inside, in this order: Problems, Manage, the Request Log.
- **Manage:** "Search again", "Try another release", and a folded "Remove" holding the warning, a required tick box and the danger button "Remove and delete files".
- **Request Log:** a "Copy log" button, then every step as one line with its times and duration. Only the step that is running is open; a failed step is marked Failed. Releases and speed samples stay behind a click, and their tables scroll inside their own box.

### Admin

- Compact. The reference is `mockups/panels/admin-b.html`.
- **On top, four figures**, each a link to its part of the page: how many things need the Admin, apps up, the media disk as a percentage with a bar, and the Doctarr's investigations in 24 hours. Two across on a phone, four from 900px.
- **Then two columns from 900px** (the wide one on the left, 360px on the right); one column on a phone.
- **Left, first: "Needs you"** with a count. Open Problems that need the Admin and Stuck Requests together, worst first, each a rounded panel with its poster, an outlined flag ("Needs the Admin" or "Stuck"), the Doctarr's answer or the Stuck reason, and its buttons.
- **Left, below: Accounts** as a table, one row each. A row's "Manage" button and "New Requester" open their forms over the page; nothing about an account is folded away.
- **Right:** two panels. Connected apps as dots in two columns, the name as a link where the app is published and its version under it; an app that is Down comes first on a line of its own with its error. Indexers and the Wiring are folded under them; the Wiring opens by itself when a step failed. Disk space shows each disk as a bar with its sentence, and "Could go" folded under it.
- **Full width at the bottom, all folded:** Doctarr runs, resolved Problems, Settings changes and the Audit log; a table scrolls inside its own box.
- Bars in Admin areas are white, not amber.

### Dashboard

- The Admin's alone, at `/admin/dashboard`, reached from a link beside the Admin page's title. The reference is `mockups/panels/dashboard.html`.
- Compact like Admin, but it uses the whole width of the screen: on a wide monitor the cards and lists stand side by side.
- On top, four figures: active now, download speed, hours played today and the media disk.
- Left: who is watching, listening or reading now, the most popular of each kind for a chosen period, people, and when and how things were played. Right: downloads, the library, the Kindle and disk space.
- It asks the server again every 10 seconds. An app that does not answer leaves its part out and says so in one line on top.
- Never shown: IP addresses, places and email addresses.

### Account

- A Requester's page: comfortable sizes, amber focus. The reference is `mockups/panels/account-a.html`.
- The username in large type beside a round initial, with the role under it.
- One wide link to "Your year" showing hours watched, films and shows of this year; without plays it is only the link.
- Then a card each for the linked device, the Calendar and Watchlists, side by side where they fit. A card's name carries an outlined label with its state in a word: Linked, Not linked, On, Off.
- An action that takes something away (Unlink, Delete the link) is plain red text, not a button shape.

### Sign in

- A dimmed, tilted wall of posters behind a small form: the wordmark, Username, Password and one primary button, "Sign in". No navigation.

## States

- **Loading:** grey poster shapes in the final layout, so nothing jumps, plus a `role="status"` line such as "Searching for dune".
- **A missing poster:** the title on a plain `--raise` tile. Never a broken image.
- **The outcome of an action:** in place, at the button. The button says what it is doing ("Requesting..."), then becomes the status; an error is one sentence right under it. No toasts and no banners.
- **Errors:** a plain sentence saying what happened and what to do, without blame or error codes.
- **Empty:** one sentence and one link. No empty sections and no "0 results" headings.

## What a Requester never sees

Problem details, app names and errors, release names, the detail of the Request Log, the reason a Request is Stuck, accounts, the audit log, and the Admin link. Every link to another app uses its public `*.craftyplayz.com` address, never a LAN IP; an app without one gets no link.

## Layout rules

Do

- Build at 390px first and check 320, 390, 768, 1366 and 2560.
- `aspect-ratio: 2 / 3` on every poster so nothing jumps while it loads.
- `min-width: 0` on grid and flex children that hold text; long names wrap.
- Wrap only a wide block (a table, a release name) in its own sideways scroll.
- `flex-wrap: wrap` on every button row.

Don't

- Scroll the page sideways at any width. Only a chip row, a shelf or the cast strip scrolls sideways, inside itself.
- Hide anything essential behind hover.
- Make separate phone and desktop markup.

## Motion

- Only colour, opacity and transform, 150ms, never over 200ms.
- A poster dims slightly under the pointer; a caret turns when a folded part opens.
- No entrance or scroll animations, and nothing that plays on load.
- Everything is off under `prefers-reduced-motion`.

## Writing: British English, plain words

- British spelling: colour, centre, organise, favourite, grey.
- Plain words and short sentences. No hype, jokes, exclamation marks or emoji in interface text.
- Page titles and navigation links use Title Case. Everything else uses sentence case. Glossary terms keep their capital mid-sentence ("Remove and delete files", "This Request is Stuck").
- Buttons start with a verb and say what happens: "Request", "Search again", "Try another release". Never "OK" or "Submit".
- Numbers and dates: thousands commas (1,204), a space before units (9.4 GB, 18 min), dates as `31 Dec 2026, 14:02`.
- Talk to the reader as "you".

## Accessibility and keyboard

- One `<h1>` per page, headings in order. `<button>` for actions, `<a>` for navigation, never a clickable `<div>`.
- Every field sits inside its `<label>`. A poster beside its own title has `alt=""`; a poster alone has "Poster of" and the title.
- A visible 3px `:focus-visible` ring everywhere: amber on Requester pages, white inside Admin areas.
- Progress is a `<progress>` with a label. The tracker's current stage has `aria-current`.
- Folded parts are native `<details>`. `aria-current="page"` marks the current navigation link, `aria-pressed` the chosen chip.
- Tap targets are at least 44px on touch.

## Speed and safety

- Pages are complete HTML from server components; client JavaScript only improves them. Forms post to server actions and work before any script loads.
- No external fonts, scripts or images. Posters, backdrops and cast photos are fetched by Arrmy (`/api/img`) from a fixed list of art sites in `src/lib/imgrules.ts`; a picture from a site not on the list keeps its own address until the site is added.
- The first posters on screen load eagerly; the rest use `loading="lazy"`.
- API keys never reach the browser.

## Needs new data or behaviour

The mockups show these, and the site does not have them yet:

- The Popular and Upcoming shelves on Search (ROADMAP.md lists Discover under stage 8).
- A title page for a title nobody has requested, with its own URL.
- Backdrop, rating, runtime, genres, cast photos and the trailer link.
- The fixed Stuck sentence for Requesters; today every signed-in person sees the reason.
- The 4-stage tracker, mapped from the steps of the Request Log.
- The "Needs you" block, which merges today's Stuck and Problems sections.

## Room for later stages

- **More Media Types:** one more chip each in the scrolling row; covers keep their real shape in the grid.
- **Watchlist:** the next tab in the navigation.
- **Install to phone:** the bottom tab bar already pads for the phone's safe area.

## Checklist: every page, before it ships

- [ ] Looks like its page in `mockups/refined/` at 390px and 1366px
- [ ] No sideways scroll at 320, 390, 1366 or 2560
- [ ] Only the tokens and corner values on this page; amber only where it means act or "you are here"
- [ ] One primary button; no empty sections; details behind a click
- [ ] Every status has its word; text over a picture has a scrim
- [ ] The keyboard reaches everything and the focus ring is visible
- [ ] Loading, empty, error and missing-poster states all render
- [ ] A Requester sees nothing from "What a Requester never sees"
- [ ] Links to other apps use `*.craftyplayz.com`
- [ ] British spelling, glossary terms, sentence-case buttons and headings
