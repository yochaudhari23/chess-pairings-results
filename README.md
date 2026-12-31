# Hall of Heroes (Chess Pairings & Results)

Mobile-first viewer for [Chess-Results](https://chess-results.com) board pairings. Pick a tournament, switch rounds, see who plays whom and the recorded result. Shareable URLs:

```
https://<github-user>.github.io/<repo>/?tournament=tnr1550738&round=1
```

Pages: **Pairings** (board, White, result), **Details** (the organiser's announcement, tournament information, links and uploaded download files, from the source's `art=4&turdet=YES` page; only http(s) links are shown, and they open in a new tab, so nothing is downloaded by this site) and **Ranking** (the source's "Rank after Round N" list for the selected round). A tournament selector lists the sibling tournaments of the same event (Chess-Results' "Tournament selection" row). The player filter is kept when you change round, page or tournament until you clear it, and is stored in the link as `&q=` (`&view=ranking` selects the ranking page). Player names link to a **player profile** (`&player=<starting number>`), laid out like the career page (profile card with stat tiles, results by round, win percentage by opponent rating, tournament list, links to the career and compare screens). The profile shows the player's Chess-Results "Player info" details (title, rating, performance, points, rank, federation, FIDE ID…), their round-by-round results in this tournament (colour, opponent, opponent points, result as reported), and **other tournaments** the player appears in on Chess-Results (newest first, with end date, final rank and rounds; each links to their profile in that tournament), plus their FIDE profile (only when they have a FIDE ID) and Chess-Results' player search page. Titles and ratings appear next to names in pairings and ranking when the source has them (Chess-Results' 0 means unrated, so it is not shown). No logins, ratings dashboards or game analysis.

How "other tournaments" works: the player page has no such list, so the Worker submits Chess-Results' player-database search form (`SpielerSuche.aspx`: one GET for the form state, one POST). The search terms come from the player page, never from the browser:

- **FIDE ID** when the player has one. Exact, and finds entries under every spelling of the name.
- Otherwise the **exact recorded name** (last name before the comma, first name after it) and federation, and only exact name matches are kept. The source matches surname prefixes, so this filter matters. The list is labelled as name-matched: it can include a namesake and misses other spellings.

Results are capped at 500 rows (flagged when reached) and cached for an hour per search, so opening the same player from several tournaments costs one search. Chess-Results shortens tournament names in this list, and they are shown as reported.

**Head-to-head** (`&compare=<White's number>-<Black's number>`): every pairing whose two sides are players (not byes) has a Compare button. The comparison page shows, side by side:

- Title, rating, performance rating, federation, points and rank in this tournament, as the source lists them.
- Wins, draws and losses in this tournament, with forfeits counted apart from games played. Byes and unplayed rounds are listed separately.
- The rating difference and the expected score from the Elo formula (only when both players are rated).
- Every game between the two in this tournament, then games in **other tournaments** they both played.

The page finds earlier games without any new Worker endpoint. It loads both players' tournament lists (as above) and keeps the tournaments that appear in both. It then reads player A's page in each shared tournament, newest first, 10 at a time with at most 3 requests in parallel ("Check 10 more" continues). A game counts when the opponent's starting number there equals B's. Older tournaments that don't link opponents still list that number in their `SNo` column. The head-to-head score counts completed games only; forfeits and unplayed games are listed but not scored. When either player has no FIDE ID, the page says the matching is by exact name.

**Find a player, career and compare** (person-and-magnifier icon in the header, or "Search players in all tournaments" on a tournament's Players tab, which carries over the name typed in the filter): search Chess-Results' player database by name (`Surname, First` or `First Surname`) or FIDE ID, optionally limited to a federation (default India). Results are grouped per person (by FIDE ID, else by name and federation) with their number of events and latest tournament; pick two to compare.
- **Career** (`?career=fide:<id>` or `?career=name:<Name>@<FED>`): latest rating, events, events won, best and average finish, games and win percentage (draws count half; "Games won" counts wins only), a round-by-round results heatmap of the 8 newest tournaments, finishing positions, win percentage per month and by opponent rating, and the full tournament list.
- **Compare** (`?vs=<key>&vs=<key>`): career head-to-head with every game between them, side-by-side stat bars, win percentage per month and by time control, and the tournaments both played.
Round results come from each player's page in each tournament (at most 3 requests at a time). Finished tournaments need the "Show tournament details" press described below; the screens list the hidden ones and offer the same button, and nothing is pressed until you do.

**This is me:** the "This is me" button on a career or tournament player page saves that player as you in this browser (`localStorage`, nothing is sent anywhere). Then a "Me" chip in a tournament's player filter shows only your games or row, your name carries a "You" tag, the header gets a "Your career" button, and other players' pages offer "Compare with me" (also in Find a player). Press the button again to forget it.

**Terms of use:** Chess-Results' terms (Impressum §3) do not allow copying tournament data and publishing it on other sites without the owner's consent. The operator of this deployment has confirmed they have that consent. Anyone else deploying this project needs their own.

Note: Chess-Results' full crosstable (`art=4`) ignores the round parameter and always shows the latest state, so per-round rankings use `art=1&rd=N` instead; use "Open on Chess-Results" for the original page.

## How it works

Chess-Results sends **no CORS headers** (verified with `curl -H Origin:` and a real browser `fetch` from another origin: blocked), so a static page cannot read it directly. Architecture:

- `index.html`, `src/` – static Vite frontend, hosted on GitHub Pages.
- **Find a tournament**: one box takes a name, a Chess-Results link or a tnr ID; filter chips set the tournament-end date range (default: 15 days before to 15 days after today), country (default India), state (default Maharashtra) and location. Nearby tournaments are listed as soon as the finder opens. The Worker route `GET /api/tournament-search?name&location&from&to&country&state` validates every value (`shared/search.js`) and posts them to the fixed `TurnierSuche.aspx` form; it never takes a URL. The source has no state filter, so the state is matched against each row's State column after the search; results capped by the source (500/1000 rows) are flagged as possibly incomplete, and a capped state search is split into two date halves. Choosing a result loads that tournament by ID.
- `worker/index.js` – Cloudflare Worker `GET /api/pairings|ranking|details?tournament=tnr…&round=N` (details ignores the round), `GET /api/player?tournament=tnr…&player=N` `GET /api/player-tournaments?tournament=tnr…&player=N`, `GET /api/player-search?q=<name or FIDE ID>&fed=<3 letters>` and `GET /api/player-career?key=fide:<id>|name:<Name>@<FED>` (inputs validated by `shared/players.js`; searches cached for an hour). Accepts **only** a validated ID and round, builds the upstream URL itself (`https://s2.chess-results.com/<id>.aspx?lan=1&art=2&rd=<n>&SNode=S0`), never accepts URLs, has an 8 s timeout, a 2 MB response cap, a 60 s bounded in-memory cache (200 entries; deterministic errors 30 s; upstream failures never cached), exact-origin CORS allow-list, and reports blocks/rate limits as errors instead of working around them. `robots.txt` on the source allows general crawling.
- `shared/` – ID validation, source URL construction and the HTML parser (pure, no UI/network), used by the Worker, the frontend and tests.

Parser notes (observed on the live page): tournament name = first `<h2>`; rounds come from the "Board Pairings" row (`Rd.N`, total as `Rd.2/6`), only rounds listed there are offered; columns are found by header (`Bo.`, `White`, `Result`, `Black`); the source emits malformed cells (`<td & colsp …>`), so cells are split tolerantly. Results are shown exactly as reported: `+ - -` / `- - +` / `- - -` are forfeits (the last is a double forfeit), a `bye` opponent is a bye, and **pending means only** "pairing present, result cell empty". Layouts without White/Black/Result headers (e.g. team events) are reported as unsupported.

## Design

- **Hall of Heroes logo** (`public/icons/logo-light.png` and `logo-dark.png`, transparent; the dark-theme copy has the black parts in a light colour). The logo carries the name, so the header shows no title text. The knight on its own is the favicon and app icon.
- **"Tournament hall" theme** in plain CSS (`src/style.css`): grey #E2E2E2 page with white cards (light) or slate #1A1E24 page with slate cards (dark), one gold accent taken from the logo, scoreboard numerals in Barlow Condensed (self-hosted from `@fontsource/barlow-condensed`, so the CSP only adds `font-src 'self'`). On phones the pages sit in a bottom tab bar (Pairings, Standings, Players, Info; search is in the header), rounds are a row of buttons, each board is one compact row with the result per player, standings open with a podium, and the player page shows rating/points/rank tiles and a W/D/L form strip. Wide screens keep the tables. No React, Tailwind or component library.
- Visual rules from OpenAI's [UI guidelines](https://developers.openai.com/plugins/concepts/ui-guidelines) that apply to a standalone page:
  - System font stack.
  - One primary action.
  - Colour only on small badges.
  - Outlined monochrome icons.
  - No nested scrolling: cards on phones, tables on wide screens.
  - WCAG AA contrast.
  - No horizontal scroll at 320 px, even at 200% text size.
- The production build adds a Content-Security-Policy `<meta>` whose `connect-src` is only the Worker origin (`vite.config.js`).

## Local setup

```bash
npm install
npm run api:dev        # local stand-in for the Worker on :8787 (same handler code)
npm run dev            # frontend on http://localhost:5173 (uses VITE_API_BASE from .env.local)
cp .env.example .env.local   # VITE_API_BASE=http://localhost:8787
```

## Tests

```bash
npm test
```

Fixtures in `test/fixtures/` are real pages with player names (and IDs) replaced: completed games, forfeits, double forfeit, bye (round 1), pending (round 2), unpublished round, round past total, unknown tournament, rankings, player pages (titled, unrated, bye, unlinked opponents, unknown player) and player-database searches; plus inline tests for unsupported layouts and header-based column lookup. `test/compare.test.js` covers the head-to-head counting and shared-tournament matching; `test/players.test.js` covers player-search validation, grouping and career statistics.

## Deploy the Worker (Cloudflare, free plan is enough)

1. Edit `worker/wrangler.toml`: set `ALLOWED_ORIGINS` to `https://<github-user>.github.io` (exact origin, comma-separate more).
2. `cd worker && npx wrangler login && npx wrangler deploy`
3. Note the URL, e.g. `https://chess-pairings-api.<subdomain>.workers.dev`. Check: `curl "<url>/api/pairings?tournament=tnr1550738&round=1"`.

No credentials are stored in this repo; `wrangler login` keeps them locally.

## Deploy the frontend (GitHub Pages)

1. Repo → Settings → Pages → Source: **GitHub Actions**.
2. Repo → Settings → Secrets and variables → Actions → **Variables** → add `API_BASE` = the Worker URL (no trailing slash). It is public, so a variable, not a secret.
3. Push to `main` (or run the workflow). `.github/workflows/deploy.yml` runs tests, builds with `BASE_PATH=/<repo>/` and publishes.
4. Re-run the workflow after changing `API_BASE`.

## Limits

- Cache is per Worker isolate, so a result can be up to ~60 s old; "Refresh Results" re-requests within that bound.
- "Data retrieved" is when the Worker fetched the page, not when the result was officially published. The source's own "last update" text is shown separately when present.

### Finished tournaments ("Show tournament details")
Chess-Results shows tournaments that ended more than 5 days ago only after a visitor presses its "Show tournament details" button. The Worker never presses it on its own: it answers `details_hidden`, and the app shows the same button. Only after the person presses it does the app add `shown=1` for that tournament (remembered for the browser session, like the source's own session), and the Worker then submits that one button press for the page being viewed. Such pages are cached for 30 minutes, since finished results don't change.
