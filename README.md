# Chiikawa reader (automatic version)

A self-hosted, sign-in-only web page that checks @ngnchiikawa once a day, reads the dialogue in each new strip with Claude, and shows the English translation beside the strip's full image. Only the translated text, the panel positions and each image's address are stored; the artwork itself stays on X.

This is an unofficial fan project, not connected to Nagano or the Chiikawa rights holders. The comics belong to them: no artwork or translations are in this repo, and the reader is meant for your own use behind a sign-in. Keep yours private.

To run your own, see [Host your own](#host-your-own). You pay for your own X and Claude use; see the [cost estimate](#cost-estimate-prices-read-2026-12-13).

## Screenshots
The strips and lines in these pictures are placeholders drawn for this README, not Chiikawa comics.

**The reader:** each strip beside its translation. Pointing at a panel marks its lines.

![The reader on a desktop: a four-panel strip with one panel outlined, its English and Japanese lines beside it, and a list of dates on the left](docs/screenshots/reader.png)

**One long scroll, side by side:** a whole month or year, with a timeline of days. Shown in the dark theme.

![The side-by-side view in the dark theme: one strip filling the height of the screen, its translation next to it, and the next strip beginning at the right](docs/screenshots/side-by-side.png)

**On a phone:** the reader, and side by side with its text in a drawer.

<p>
  <img src="docs/screenshots/phone-reader.png" width="300" alt="The reader on a phone: a strip with its translation below">
  <img src="docs/screenshots/phone-side-by-side.png" width="300" alt="Side by side on a phone: one strip above a drawer holding its translation">
</p>

## How it works
1. A Vercel Schedule calls `/api/collect` once a day (15:00 UTC; change it in `vercel.json`).
2. The job asks the X API for posts newer than the last one it saw (`since_id`), skipping replies and reposts.
3. For each post with pictures, the server loads them into memory and looks for the panels from the black borders in the art. It numbers them in reading order, right to left. If a border is doubtful, Claude settles it from a close-up.
4. Claude (claude-opus-5-5, low effort) gets the pictures with the numbered outlines drawn on, and returns each line in Japanese and English, with hiragana readings for the kanji and the panel it belongs to. It also checks the outlines. If they don't match the art, the strip is saved without them. If no outlines could be made, Claude reads the original pictures from X instead. See [Panel boxes](#panel-boxes).
5. The text, the panel positions and each picture's address on X go into one private Vercel Blob file (`chiikawa/state.json`). The pictures themselves are never saved.
6. The same run tidies older strips: it fills in image addresses for strips saved before images were kept (one Post read each, once), and adds hiragana readings to lines that lack them (up to 10 strips a run, text only).

## The reader page
- **Strips:** each strip's image at full height, loaded straight from X's image server (`pbs.twimg.com`, large size), with the translation beside it. Pointing at a panel outlines it and marks its lines, and tapping it brings them into view; pointing at a line outlines its panel, tapping a "Panel 3" heading shows it on the art, and the panel being read aloud is outlined. Where a strip's panels aren't known, the image opens the post's photo viewer on X instead. A post X no longer returns falls back to X's own embed.
- **Readings:** a toggle shows hiragana over the kanji in the Japanese lines (remembered in the browser).
- **Theme:** an icon button opens a menu for light, dark or the system setting (remembered in the browser).
- **Year tabs:** the page shows one year at a time (newest by default, `/?year=2025` for another). Tabs sit above the strips; Browse by date has a year dropdown that changes the page only once you pick a year.
- **Search:** filters the saved translations for the year on screen.
- **Browse by date:** a sidebar on desktop and a drawer on phones lists the chosen year's strips by month and day. A badge on the Dates button shows a Fetch a month that's running or finished.
- **Back to top:** a floating button.
- **One long scroll** (`/scroll?year=2026&month=11`, or `?year=2026` for the whole year): every saved strip from that month or year, oldest first, art end to end with the translation beside it. A timeline of days shows where you are and jumps to any day. Switch between Top to bottom and Side by side (remembered in the browser); arrow keys step through strips side by side. On phones, side by side shows one strip a screen with its text in a drawer at the bottom (drag or tap its bar); the button at the bar's left brings back the dates, layout tabs and month pickers. Links: "Read as one scroll" beside each month heading and above the strips.
- **Correct this strip:** edit the speaker, English, Japanese and note of any strip. Changed Japanese lines get fresh hiragana readings.
- **Fetch a month** (in the sidebar): pick a year (2020 onward) and a month, then it adds that month's strips one at a time, with a progress bar, a Stop button and a summary of what was added and what failed (failed strips can be retried). See below for how months are read.

## Fetching past months
- Months are read with X's full-archive search (`from:ngnchiikawa has:images -is:retweet`), which reaches back to the account's first post. The user timeline only reaches about 3,200 posts back (late June 2026 at the time of writing), so it's used only if X refuses search.
- A month read in full with search after it ended, with nothing left to retry, is remembered as finished. Fetching it again doesn't read X unless you choose "Check X again".
- A fetch that stops partway (Stop, a closed tab, a network error) picks up where it left off without reading X again.
- Fetch a month in the reader translates with Opus. The year script below translates with Sonnet. Both use the same saved job, so a month started in one and finished in the other uses each model for the strips it translated.

## Fetching a whole year (script)
`scripts/fetch-year.mjs` fetches and translates every strip from any one year (this year if you don't name one) through the live reader,
month by month. It isn't part of the reader's page. It needs Node 18 or later, your reader's
address, and the project's CRON_SECRET (the same secret Vercel uses for the daily schedule). Set the
address once in the terminal; the panel script below uses it too:

```
export READER_URL=https://your-reader.vercel.app
```

Then:

```
CRON_SECRET=your-secret node scripts/fetch-year.mjs --check   # show what's saved; spends nothing
CRON_SECRET=your-secret node scripts/fetch-year.mjs           # this year; asks before fetching
CRON_SECRET=your-secret node scripts/fetch-year.mjs 2025      # any year (--year 2025 works too)
CRON_SECRET=your-secret node scripts/fetch-year.mjs --yes     # skip the question
```

It first lists each month's saved strips and
skips months already finished, then fetches the rest one strip at a time, tries failed strips once
more, and prints what was added and what failed. Strips it fetches are translated with Claude Sonnet
(claude-sonnet-5-5); if Sonnet declines a strip it retries on claude-sonnet-5, never on Opus.
Ctrl+C is safe: each strip is saved as soon as it's translated, and running it again carries on.
The script calls `/api/backfill`, which only answers requests that carry CRON_SECRET.

## Panel boxes
A strip can be saved with a box for each panel: where it sits on the art, so the reader can link a
panel on the picture to its lines. The server finds the panels from the black borders in the art,
numbers them in reading order (tiers top to bottom, columns right to left, each column top to
bottom), has Claude say from close-ups whether any doubtful border is real, and gives it a copy of the art with the numbered outlines drawn on it. Claude says which
panel each line is in and checks the outlines. If it says they don't match the art, or the doubtful
borders can't be settled, the strip is saved without boxes. New strips get this as they're translated.

Strips saved before that have none yet. `scripts/locate-panels.mjs` outlines a sample of them, newest
first, through the live reader (one or two Claude Sonnet requests per strip, saved as soon as it's done), so
the boxes can be checked before doing the rest. It moves the saved lines into the panels found in the
art; their wording doesn't change.

```
CRON_SECRET=your-secret node scripts/locate-panels.mjs --check      # how many strips have boxes; spends nothing
CRON_SECRET=your-secret node scripts/locate-panels.mjs              # outline the 10 newest strips without boxes
CRON_SECRET=your-secret node scripts/locate-panels.mjs --sample 5   # a different sample size
CRON_SECRET=your-secret node scripts/locate-panels.mjs --spread 20  # strips without boxes, spaced evenly from newest to oldest
CRON_SECRET=your-secret node scripts/locate-panels.mjs --redo       # the 10 newest strips again, boxes or not
CRON_SECRET=your-secret node scripts/locate-panels.mjs --all        # every strip without boxes; stop any time and run again to carry on
CRON_SECRET=your-secret node scripts/locate-panels.mjs --post 123,456  # just these posts, boxes or not
CRON_SECRET=your-secret node scripts/locate-panels.mjs --post ids.txt  # the same, from a file of post ids
CRON_SECRET=your-secret node scripts/locate-panels.mjs --turned-down     # every strip turned down before
CRON_SECRET=your-secret node scripts/locate-panels.mjs --turned-down 20 --trial  # 20 of them, saving nothing
CRON_SECRET=your-secret node scripts/locate-panels.mjs --retry      # only the strips that failed last run
```

Each strip outlined is written to `panel-debug/` (not in git): the boxes found, the panel each line
was put in, and why they weren't kept. The script calls `/api/panels`, which only answers requests
that carry CRON_SECRET. Add `?panels=show` to the reader or the scroll page to see the saved boxes
drawn on the art, numbered.

## Models
| Where | Model | Fallback if a request is declined |
|---|---|---|
| Daily run (`/api/collect`) | claude-opus-5-5, low effort | `fallbacks: "default"` |
| Fetch a month in the reader | claude-opus-5-5, low effort | `fallbacks: "default"` |
| Year script (`/api/backfill`) | claude-sonnet-5-5, low effort | claude-sonnet-5 only |
| Hiragana readings for saved lines | claude-opus-5-5, low effort | `fallbacks: "default"` |

## Cost estimate (prices read 2026-12-13)
| Piece | Rate | Notes |
|---|---|---|
| X API, reading posts | $0.005 USD per post read | Daily run at about 2 strips a day: about $0.30 a month. A past month costs one read per post X returns for it. |
| X API, one-time user id lookup | $0.010 USD | Once |
| Claude Opus 5.5 | $4 / $20 per million tokens in / out | Roughly 2 to 3 cents a strip (estimate); about $1.50 a month for the daily run |
| Claude Sonnet 5.5 (year script) | $2 / $10 per million tokens in / out | About half the Opus rate per strip |
| Vercel + private Blob | Free tier | $0 if within free limits |

The posting rate is a guess; the X bill scales with however many posts the account makes.
X bills by credits bought up front; requests fail when credits run out.

### Cheaper X option: bookmarks (not built)
Reading your own bookmarks counts as an "Owned Read" at $0.001 per post, if the developer app is on your own X account. The catch: you bookmark each strip yourself, and it needs a user sign-in token (OAuth 2.0 with PKCE, scopes `bookmark.read`, `tweet.read`, `users.read`) instead of a simple app token.

## Host your own
You need accounts with Vercel, X (developer) and Anthropic, plus Google or GitHub for sign-in.

1. **Copy the repo.** Fork or clone it to your own GitHub account, and import it as a new project in Vercel. The first deploy builds, but the reader won't work until the steps below are done.
2. **Storage.** In the Vercel project, create a **private** Blob store and connect it. That sets `BLOB_READ_WRITE_TOKEN` for you.
3. **X.** Create an app in X's developer console, add credits, and copy its Bearer token to `X_BEARER_TOKEN`. `X_USER_ID` is optional: if it's empty, the first run looks up @ngnchiikawa once ($0.01) and remembers it.
4. **Claude.** In the Claude Console (separate from claude.ai), add credits and create an API key: `ANTHROPIC_API_KEY`.
5. **Secrets.** Make two different random strings with `openssl rand -base64 32`, one for `CRON_SECRET` and one for `AUTH_SECRET`. Keep a copy of `CRON_SECRET` in a password manager: the scripts need it. Never commit either one.
6. **Sign-in.** Create an OAuth app with Google, GitHub or both, using your own address in the callback URL:
   - Google: `https://your-reader.vercel.app/api/auth/callback/google` → `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`
   - GitHub: `https://your-reader.vercel.app/api/auth/callback/github` → `AUTH_GITHUB_ID`, `AUTH_GITHUB_SECRET`
7. **Who gets in.** List your Google email in `ALLOWED_EMAILS` or your GitHub username in `ALLOWED_GITHUB_USERS` (commas between several). With a list empty, nobody can sign in that way.
8. **Time zone (optional).** `NEXT_PUBLIC_TIME_ZONE`, such as `America/New_York`, sets which day and month a strip falls in. It defaults to Japan's. Choose it before fetching past months.
9. **Redeploy** so the variables take effect, then sign in. To fetch the newest strips right away, open the project's Schedules page in Vercel and use Run Schedule on the daily job. Use Fetch a month in the reader for older ones.

Every variable is listed in `.env.example`. Set them in the Vercel project's settings. To run it on your own computer, copy that file to `.env.local` (git ignores it), fill it in, and use `npm install` and `npm run dev`; add `http://localhost:3000/api/auth/callback/google` or `/github` to your OAuth app. A local copy using the same Blob token changes the same saved strips as your live site.

## Files
- `lib/x.ts`: reads new posts, searches a month with full-archive search (timeline as fallback), and looks up picture URLs.
- `lib/translate.ts`: asks Claude for the lines and readings as JSON; the model is Opus unless the caller asks for Sonnet.
- `lib/store.ts`: the saved state in the private Blob file, including the current month job and finished months.
- `lib/timezone.ts`: the time zone used for days and months.
- `lib/backfill.ts`: fetching one month, a strip at a time, and the year status for the script.
- `app/api/collect/route.ts`: the daily job.
- `app/api/backfill/route.ts`: the steps the year script calls, behind CRON_SECRET.
- `lib/panels.ts`: panel boxes: reading order, the numbered copies for Claude, and outlining strips already saved.
- `lib/detect.ts`: finds the panels in the art from their black borders.
- `lib/borders.ts`: has Claude settle the borders `detect.ts` is not sure of, from close-ups.
- `app/api/panels/route.ts`: the steps the panel script calls, behind CRON_SECRET.
- `app/page.tsx`: the reader page.
- `app/links.tsx`: ties the panels on the art to their lines, on both pages.
- `app/controls.tsx`: browser pieces: theme menu, readings toggle, search, X embed fallback, date drawer and back to top.
- `app/fetcher.tsx`: the Fetch a month panel (progress, stop, results, retry).
- `app/actions.ts`: the Fetch a month steps and the Correct this strip form.
- `auth.ts`, `middleware.ts`, `app/signin/`: Google and GitHub sign-in (Auth.js) and the redirect for anyone not signed in.
- `scripts/fetch-year.mjs`: the year script.
- `scripts/locate-panels.mjs`: the panel box script (a sample for now).
- `scripts/lookup-user.mjs`: prints the account's numeric id (one $0.01 read).

## License
The code is under the [MIT license](LICENSE). That covers only the code: the Chiikawa comics, characters and name belong to their owners.
