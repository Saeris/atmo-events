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
  sign-in, beside making their own calendar inbox and writing notes into owners' (`SUBMIT_SCOPES`
  in `src/lib/calendars/ids.ts`); and a group through a member's own link to post as it, which
  asks for making and deleting submissions beside posting while calendars are on
  (`GROUP_SUBMIT_SCOPE`). The host gives that only where the member's roles allow it; a link
  without it still posts. Everything written as the venue goes through `act`
  (`src/lib/calendars/server/act.ts`), which reads the venue as it is, asks the package's rule for
  the person asking, and writes only when the rule allows it.
- **The shared session.** `act` writes as the venue through one OAuth session on the group
  account, approved once by an administrator at the group host's console ("Approve at the group
  host" on the venue's page). It is not one of the per-person group links: a link is kept under
  the person who approved it and restored only for them, and this session acts for every member
  the rules allow. So it is an OAuth client of its own
  (`src/lib/calendars/server/shared-session.ts`), with its own client metadata and callback under
  `/oauth/calendars/`, sharing the sign-in library's key and network, its sign-in state kept in
  `OAUTH_STATES` under keys of its own.
  - It asks for the venue's records (calendars, slots, listings, standing, access), reading the
    group's meta and members spaces, managing members (for invite links), writing declines and
    notes into other accounts' calendar inboxes, and making and reading the group's own calendar
    inbox. The host narrows that to what the approver's roles allow; the host's own `admin` role
    allows all of it.
  - **The last of those is new, so an approval made before it has to be made again.** A session
    approved without it goes on running the calendars, but can't make or read the group's own
    inbox: the group's page tells its administrator so, and answers to the group stay with atmo
    until they approve again.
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
  staff's notes beside them, and submitters' notes to staff, where no inbox takes them, which
  people have a calendar inbox atmo made, block lists, invites (a hash of each code, never the
  code) and the locks that serialise writes to a calendar or an invite.
  `apps/web/migrations/calendars` creates its tables, and a unit test keeps the migration the same
  as `CALENDAR_SCHEMA` in `src/lib/calendars/server/schema.ts`. As with `INVITES_DB`, the deployed
  Worker never creates or alters them; under `pnpm dev` and in the sandbox they are made in the
  local database on first use, and `pnpm --filter web calendars:migrate-local` applies the
  migration for `wrangler dev`.
  The binding has no `database_id`, since the database doesn't exist: `wrangler deploy` makes one
  under its name (`atmo-events-calendars`) the first time, unless an id is put in first.
- **Inboxes.** A calendar inbox is an account's space of type `community.lexicon.calendar.inbox`,
  key `self`, under `com.atproto.memberspace.policy` with `publicWrite`: anyone may write in it,
  and only its owner reads it (`src/lib/calendars/server/inboxes.ts`).
  - A person's is made through their own sign-in at their first submission, when their server
    grants it. A group's is made as the group, through its shared session, when an administrator
    turns it on from the group's calendars page ("Turn on the calendar inbox", the `openInbox`
    action in `act`), and whether a group keeps one is asked of its host as the group, through the
    same session (`groupInbox` in `src/lib/calendars/server/live.ts`). A group with no shared
    session here keeps none as far as atmo can tell.
  - A venue's decline, and staff's note beside it, goes into the submitter's inbox, a person's or
    a group's, as the venue, when the shared session may write into others' inboxes. A person's
    note to a venue goes into the venue's inbox, written through their own sign-in from their own
    PDS, when that sign-in may write notes.
  - Staff read the venue's inbox as the venue, through its shared session, and only once the
    package's rules let them answer the submission (`manageListings` on its calendar), as every
    other owner-side act is decided. The host lets the group read its whole inbox, so the app's
    rule is what keeps a note from anyone else, and the space's member list is never kept in step
    with staff. Both hosts give the group that read only while the member who approved the
    session reads the space themselves, as their roles' group-wide space permissions say; the
    host's `admin` role does. A group that submits reads its own inbox the same way, for whoever
    holds a working link to post as it, as atmo shows them the answers it holds for the group.
  - What is read from an inbox counts only from the side the rules believe (`countsInInbox` in
    the package), since anyone may write there: anything else is never shown or counted.
  - Where the other side keeps no inbox, the sign-in may not write there, or the host refuses,
    atmo holds it, as before. Every page says which, never more privacy than there is.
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
host, the person's repo at their PDS, a calendar inbox read with a credential from its authority
(a group's read as the group, at its host, through the session atmo holds, never from atmo's
pages), the stored session and what atmo holds in its database.

- An administrator approves the shared session at the host's console; atmo keeps it as approved by
  the member the host names, writes the starting `access` record through it, and then writes
  calendars, slots, access and listings as the group.
- A newcomer joins the venue's people by an invite link, through the host's own join flow: the host
  counts them a member and their own repo holds their side of it.
- A promoter who is no member submits her own event with a note; staff accept it and it is listed,
  with the time it confirmed and the version approved, and she never becomes a member. The venue
  keeps no inbox yet, so the note is held by atmo.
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
- The venue's administrator turns on its calendar inbox: the host holds the group's space under
  `com.atproto.memberspace.policy`, `publicWrite` and not `publicRead`. Staff and bar staff aren't
  offered it, the server refuses them, and nothing is made until she asks.
- A promoter on Cirrus and a band on the reference PDS each send a note with a request. Each note
  is in the venue's inbox, in its author's own repo at her own PDS: the host counts her a writer
  there, the venue reads it there as the group, she reads hers back from her own PDS, and atmo
  holds neither. Staff see each, marked as not kept by atmo. The host gives no credential for the
  inbox to the other promoter, a member who runs no calendar, a stranger or anyone signed out, and
  none of their pages shows a note.
- A note a stranger writes about the band's request into the venue's inbox lands there, and staff
  are never shown it: they see the band's own note, and the request still waits.
- The promoter that is a group turns on its own inbox, through a shared session its founder
  approves. A decline a member of the venue writes there about its submission lands there and
  counts for nothing. Staff's decline and their note beside it are there, written as the venue and
  read back as the group, and not in atmo's database; its booker sees it declined, with the note,
  as nobody else's business; nobody else, not even its own member whose role reads nothing, is
  given a credential for it.
- The band's own group never turns its inbox on: its note to staff and the venue's decline are held
  by atmo, the venue writes nothing into its inbox, and the submit page, the queue, the declined
  list and the group's submissions each say atmo keeps them.
- Approving again replaces the shared session, and the host refuses the first one's access token
  afterwards, while atmo goes on writing through the second.

## Not done, or not proven

- **Inboxes are still atmo's in part.**
  - A group's note to a venue is held by atmo: a member's link to post as a group isn't asked to
    write into others' inboxes, and the reference host would give that only to a role holding
    `repo:*`.
  - A group's inbox is atmo's to make and read only through the group's own shared session, so a
    group that submits has to approve atmo as though it ran calendars before it can keep one; one
    that doesn't, or whose approval came before the inbox was asked for, keeps none here.
  - A person whose sign-in was granted before the note write was asked for goes on having their
    notes held: they are asked again only when they can't submit.
  - Anything sent before an inbox was turned on stays where it was put. Nothing turns an inbox off.
  - Both group hosts in the sandbox (Cumulus, and Bluesky's reference host 0.14) grant an
    administrator's approval the writes into others' calendar inboxes, and both PDS engines make a
    person's inbox, so the path where atmo holds a person's decline is covered by unit tests only.
- **A group's inbox read when its approver can no longer read it** is not tested. Both hosts give
  the group a credential only while the member who approved its session reads the space; once
  they don't, the read is refused, and notes in the venue's inbox are not shown, which the server
  logs but no page says, until an administrator who reads it approves again.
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
- **What atmo holds for the two sides.** Declines and notes go into the other side's inbox
  wherever it keeps one, a person's or a group's, and atmo holds the rest. Three things are still
  open:
  - Who on a submitting group's side reads its inbox. The package has no rule for it, so atmo shows
    it to whoever holds a working link to post as the group, as it always showed them the answers
    it holds for the group. Should that be only those whose link may submit?
  - A group's notes to a venue are held by atmo (see above). Should a group's link be asked for the
    write into owners' inboxes, which only an admin's role would be given at the reference host, or
    is an app's table acceptable for those?
  - A group that only submits keeps an inbox through a shared session approved on its calendars
    page, as a venue's is. Is that the place, or should making a group's inbox go through the
    member's own link instead?
- **No backfill.** Submissions made while calendars were off, or before a database was replaced,
  are never fetched.
- **`CRON_DRAIN_MS`** is a commit of its own and has nothing to do with calendars: it only makes
  the sandbox's cron runs shorter. Dropped, each run reads Jetstream for 20 seconds, as before.
- **A second end-to-end suite.** The Terrarium suite sits beside snowglobe's, with three
  development dependencies (`@saeris/terrarium`, `@atproto/pds`, `msw`) and `better-sqlite3`
  allowed to build. Its group and calendar tests need group hosts built on the machine, so CI can
  run only its other tests as it is. And it runs everything with calendars on; a second run with
  them off would prove the other half in the sandbox too.
