# Shared calendars

A venue that is a group at a group host publishes calendars, and other accounts, people or groups,
submit their own events to them. The venue's staff answer each submission, and an accepted one is
listed. Neither side joins the other: a promoter never becomes a member of the venue's group, and
the venue's roster never reaches the promoter's apps. What links them is two public records, the
submitter's `submission` in its own repo and the venue's `listing` in the group's.
`packages/calendars/README.md` describes the model and every rule; this page is about how the web
app runs it.

The lexicons (`community.lexicon.calendar.*` beside the published event lexicon) are unpublished
drafts. Nothing may be written under these names outside a local sandbox, so shared calendars are
off unless a deployment turns them on, and the only place that does is the Terrarium sandbox.

## How it works

- **The switch.** `CALENDARS=true`, and only where groups are on (`calendarsEnabled` in
  `src/lib/calendars/server/enabled.ts`). Off, their addresses match no route
  (`src/lib/calendars/reroute.ts`), no submission is indexed, no permission is declared to a PDS or
  a group host, and their database is never opened. `src/lib/calendars/off.test.ts` checks each.
- **Two kinds of write.** A submitter writes for itself: a person through their own sign-in, which
  asks for `repo:community.lexicon.calendar.submission` at their first submission and never at
  sign-in, and a group through a member's own link to post as it, which asks for making and
  deleting submissions beside posting while calendars are on (`GROUP_SUBMIT_SCOPE`). The host gives
  that only where the member's roles allow it; a link without it still posts. Everything written
  as the venue goes through `act` (`src/lib/calendars/server/act.ts`), which reads the venue as it
  is, asks the package's rule for the person asking, and writes only when the rule allows it.
- **The shared session.** `act` writes as the venue through one OAuth session on the group
  account, approved once by an administrator at the group host's console ("Approve at the group
  host" on the venue's page). It is not one of the per-person group links: a link is kept under
  the person who approved it and restored only for them, and this session acts for every member
  the rules allow. So it is an OAuth client of its own
  (`src/lib/calendars/server/shared-session.ts`), with its own client metadata and callback under
  `/oauth/calendars/`, sharing the sign-in library's key and network, its sign-in state kept in
  `OAUTH_STATES` under keys of its own.
  - It asks for the venue's records (calendars, slots, listings, standing, access), reading the
    group's meta and members spaces, managing members (for invite links), and writing declines and
    notes into other accounts' calendar inboxes. The host narrows that to what the approver's roles
    allow; the host's own `admin` role allows all of it.
  - Only the person who started an approval finishes it, and only when the host's token response
    names them as the approving `member`. The granted scope must write every venue collection, and
    the package's `decideAuthoriseApp` must allow the approver, judged on the group read through the
    new session. When the group has no group-wide `access` record yet, the rule's starting record
    is written first, through that session.
  - Approving again replaces it and revokes the one it replaced at the host. "Stop atmo running
    these calendars" revokes it and forgets it. A refresh runs under a lease in the calendars
    database, so one isolate refreshes at a time. The row lapses 90 days after its last store.
- **What atmo holds.** In `CALENDARS_DB`, a database of its own, because `DB` is a projection that
  can be rebuilt and none of this can: the shared sessions (tokens and DPoP keys), declines and
  staff's notes beside them where no inbox takes them, submitters' notes to staff, which accounts
  have a calendar inbox atmo made, block lists, invites (a hash of each code, never the code) and
  the locks that serialise writes to a calendar or an invite. `apps/web/migrations/calendars`
  creates its tables, and a unit test keeps the migration the same as `CALENDAR_SCHEMA` in
  `src/lib/calendars/server/schema.ts`. As with `INVITES_DB`, the deployed Worker never creates or
  alters them; under `pnpm dev` and in the sandbox they are made in the local database on first use,
  and `pnpm --filter web calendars:migrate-local` applies the migration for `wrangler dev`.
  The binding has no `database_id`, since the database doesn't exist: `wrangler deploy` makes one
  under its name (`atmo-events-calendars`) the first time, unless an id is put in first.
- **Inboxes.** A person's own calendar inbox (a space they own, which anyone may write in and only
  they read) is made through their own sign-in at their first submission, when their server grants
  it. A venue's decline, and staff's note beside it, goes there as the venue when the shared
  session may write into others' inboxes; otherwise atmo holds it. No group's inbox is read yet
  (`groupInbox` in `src/lib/calendars/server/live.ts` answers none), so a submitter's note to a
  venue, and a decline to a group that submits, are held by atmo. Pages say which.
- **What is indexed.** Submissions only (`records_calendarSubmission`), since they live in every
  submitter's own repo, while calendars are on, and never in the configuration lexicons are
  generated from. A venue's own records are read from the group's repo at its host, where the one
  app writing them reads them back at once.
- **Pages.** `/calendars/{group}` (a venue: its calendars, its people and roles, who can do what,
  invite links, the approval), `/calendars/{group}/{calendar}` (the public calendar),
  `/calendars/{group}/{calendar}/manage` (staff: slots, waiting submissions, listings, standing and
  blocks), `/calendars/submit`, `/calendars/mine` (a submitter's own events, or a group's they post
  as) and `/calendars/invite/{code}`. A group's page links to its calendars while they are on.

## Running the demo and the tests

Both need a group host in the sandbox, as `apps/web/e2e/terrarium/README.md` says:
`ATMO_GROUP_CONSOLE`, and `ATMO_GROUP_HOST_WORKER` (Cumulus) or `ATMO_GROUP_HOST_COMMAND` (Bluesky's
reference host), or both.

```sh
pnpm --filter web demo:calendars
pnpm --filter web test:terrarium
```

The demo starts a sandbox of its own, on ports 200 above the tests', and plays the story in three
windows of Playwright's Chromium side by side: the venue's owner, a promoter who is never a member,
and a newcomer who joins the venue's people by an invite link. The owner approves atmo at the
group host, makes a calendar with four open nights and says what staff may do; the promoter asks
for a night with a new event and a note, and the owner accepts it; she asks for another, which is
accepted and then taken off the calendar; and a fourth window, signed in as nobody, shows the
public calendar. Then it closes the windows and stops everything it started. `--pace <seconds>`
sets how long each step's narration stays first, and `--linger <seconds>` how long the windows
stay open at the end. It needs Playwright's Chromium (`pnpm --filter web exec playwright install
chromium`); it never opens an installed browser.

## What the sandbox tests prove

`apps/web/e2e/terrarium/calendars.terrarium.ts`, at each group host the sandbox has, with people on
Cirrus and on the reference PDS. Each write is checked where it lands: the group's repo at its
host, the person's repo at their PDS, the stored session and what atmo holds in its database.

- An administrator approves the shared session at the host's console; atmo keeps it as approved by
  the member the host names, writes the starting `access` record through it, and then writes
  calendars, slots, access and listings as the group.
- A newcomer joins the venue's people by an invite link, through the host's own join flow: the host
  counts them a member and their own repo holds their side of it.
- A promoter who is no member submits her own event with a note; staff accept it and it is listed,
  with the time it confirmed and the version approved, and she never becomes a member. The note is
  held by atmo.
- Staff decline a band's request: the band and staff see it declined, anyone else sees the request
  unanswered, and it can't be answered again. Only the band can withdraw it. The decline is in the
  band's own inbox, written as the venue, and not in atmo's database.
- A series of three is answered in order: two listed, one declined.
- A promoter and a member who runs no calendar can't change slots or who can do what; bar staff
  make no invite links and staff only ones for roles they may give; staff can't give themselves
  more; a band can't take a promoter's event off the calendar. Each is refused by the page and by
  the server, and nothing changes at the host.
- Two of staff accepting two requests for one slot at once list exactly one.
- A calendar open to accounts with standing refuses a stranger until staff give her standing; a
  blocked band is told exactly what the stranger was told, on every calendar of the venue.
- A calendar that holds one event at a time refuses an overlapping event, and one that takes no
  submissions refuses an account with standing on every calendar, writing nothing.
- A listed event moved to another night is hidden while the move waits, keeps its old night held,
  and is moved, with one listing throughout, once staff accept.
- A promoter that is a group submits its event as the group through its booker's own link, and it
  is listed; a member whose role posts but doesn't submit is told why, and nothing is written.
  Neither group counts anyone from the other.
- Approving again replaces the shared session, and the host refuses the first one's access token
  afterwards, while atmo goes on writing through the second.

## Not done, or not proven

- **Inboxes are atmo's in part.** No group's calendar inbox is read, so notes to a venue and
  declines to a group are always held by atmo. Both group hosts in the sandbox (Cumulus, and
  Bluesky's reference host 0.14) grant an administrator's approval the writes into others'
  calendar inboxes, so in the tests a decline to a person always goes to their own inbox, and the
  path where atmo holds a person's decline is covered by unit tests only.
- **No backfill of submissions.** Submissions are indexed from Jetstream while calendars are on;
  nothing fetches older ones.
- **The lexicons are unpublished drafts,** published in the sandbox only.
- **A refresh of the shared session** is not reached by any test: none waits for an access token
  to expire. Nor is "Stop atmo running these calendars".
- **With calendars on, the sandbox runs the other tests too,** so groups, private events and the
  rest are proven there with calendars on; calendars off is proven by unit tests.
- **A group that can't submit is still offered.** A calendar's page offers someone submitting as a
  group they post as whenever the rule admits the group, before knowing whether that link may
  submit; the submit page then says it can't.
- **The calendars database has no `database_id`** (see above).

## Open questions

Decisions this branch made one way so there was something to run, each of which is yours.

- **A session that belongs to no person.** [OAuth sessions](oauth-sessions.md) says there is no
  second OAuth client; this adds one. A group link is kept under the member who approved it and
  restored only for them, and the venue's writes have to be made for members who approved nothing,
  after the app's own check of the venue's `access` records. Two other shapes:
  - `@svelte-atproto/oauth` keeps a group session owned by the app, restored like
    `restoreSession(did)` after the caller has decided it may. The client, its metadata and its
    callback under `/oauth/calendars/` would go.
  - No shared session: each member writes through their own link, and the host's roles decide. The
    host's roles would then have to say who may do what on which calendar, which today only the
    venue's own `access` records say.
- **Tokens beside other state.** `CALENDARS_DB` holds the shared sessions' refresh tokens and DPoP
  keys in the same database as declines, notes, invites and locks, so everything
  [OAuth sessions](oauth-sessions.md) warns of for `OAUTH_DB` (no restore, no export, no select of
  the session column) holds for all of it. The sessions could have a database of their own, or go
  into `OAUTH_DB` with the first shape above.
- **A binding with no `database_id`.** As it is, the first `wrangler deploy` of this would make an
  empty `atmo-events-calendars` in your account, by wrangler's automatic provisioning. That is read
  from wrangler's source, not tried. The other way is `SPACES_DB`'s, an entry left commented out
  until the database exists; the sandbox and `calendars:migrate-local` then need the binding from
  somewhere else, and nothing gives a dev server one today.
- **Two things called a calendar.** A group already has its calendar, the members-only events
  (`src/lib/groups/calendar.ts`), and these are "shared calendars", at `/calendars/...` and linked
  from the group's page as "Calendars". They may want another word, and their pages may belong
  under `/groups/{group}/` instead.
- **Where the lexicons would live.** The drafts are named `community.lexicon.calendar.*`, beside
  the event lexicon, a namespace that is Lexicon Community's to publish in. Publishing them means
  proposing them there, or renaming them.
- **What atmo holds for the two sides.** A decline to a person goes into that person's own inbox:
  both group hosts let the venue write there, and the reference PDS, where the tests' band is,
  takes it. A note to a venue, and a decline to a group that submits, are held by atmo, since no
  group keeps an inbox yet. Is an app's table acceptable for those in a first version, or should
  they wait for a group's inbox?
- **No backfill.** Submissions made while calendars were off, or before a database was replaced,
  are never fetched.
- **`CRON_DRAIN_MS`** is a commit of its own and has nothing to do with calendars: it only makes
  the sandbox's cron runs shorter. Dropped, each run reads Jetstream for 20 seconds, as before.
- **A second end-to-end suite.** The Terrarium suite sits beside snowglobe's, with three
  development dependencies (`@saeris/terrarium`, `@atproto/pds`, `msw`) and `better-sqlite3`
  allowed to build. Its group and calendar tests need group hosts built on the machine, so CI can
  run only its other tests as it is. And it runs everything with calendars on; a second run with
  them off would prove the other half in the sandbox too.
