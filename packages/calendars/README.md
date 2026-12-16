# calendars

Shared event calendars on the AT Protocol: an account, a person or a group, owns a calendar, its **staff** run it, and other accounts **submit** their own events to it, with or without asking for one of its open slots, and manage only their own events. Two accounts cooperate and neither joins the other: a venue's group holds only its staff, a promoter's group holds only its own people, and what links them is a pair of public records, the submitter's `submission` and the owner's `listing`. This package is the data model and the access rules, with no UI, no server and no framework: lexicons, Valibot schemas generated from them, and pure functions that answer "may this account do this?" with a reason a UI can show.

The lexicons are a sandbox proposal, named as though they belonged to lexicon.community. They are unpublished drafts: nothing may be written under these names outside a local sandbox. Nothing here changes `community.lexicon.calendar.event`.

## The records

| Record                                                | Written by       | Where                            | What it is                                                                                                                                                                                                                   |
| ----------------------------------------------------- | ---------------- | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `community.lexicon.calendar.event`                    | the submitter    | its own repo, tid                | The event. Unchanged; only its author can edit it, which atproto enforces.                                                                                                                                                   |
| `community.lexicon.calendar.calendar`                 | the owner        | its repo, any key but `self`     | A calendar: name, description, `locations` in the same form an event's take, a time zone, who it takes `submissions` from (`#open`, `#standingOnly` or `#closed`, the default), and whether its time is `exclusive`.         |
| `community.lexicon.calendar.slot`                     | the owner        | its repo, tid                    | A span of time the calendar offers, `#open` or `#closed`. Whether it is taken is never stored on it.                                                                                                                         |
| `community.lexicon.calendar.standing`                 | the owner        | its repo, tid                    | The owner's word that one account may submit: to one calendar, or with none named to all of the owner's calendars. Public, and says nothing negative. Delete it to withdraw standing.                                        |
| `community.lexicon.calendar.submission`               | the submitter    | its own repo, tid                | "List my event on this calendar", optionally "in this slot", optionally marked with a `series` shared by submissions made together. No status: the submitter can't be the one to say it was accepted. Delete it to withdraw. |
| `community.lexicon.calendar.listing`                  | the owner        | its repo, tid                    | The owner's word on one event: `#listed` or `#unlisted`, naming the slot and the submission it answers, if any, the time it confirmed (`startsAt`, `endsAt`), and the `eventCid` of the version it approved.                 |
| `community.lexicon.calendar.access`                   | the owner        | its repo, `self` or a calendar's | What each of the owner's own roles may do: `self` for every calendar, a calendar's key for that one. Its capability tokens are declared here too.                                                                            |
| `community.lexicon.calendar.inbox`                    | (space type)     | under each account, key `self`   | An account's private inbox: anyone may write in it, only its account reads it in full, each writer reads back only its own records.                                                                                          |
| `community.lexicon.calendar.note`                     | either side      | the other side's inbox, tid      | A private note about a submission: the submitter's to the owner ("we'll bring our own PA"), or the owner's to the submitter.                                                                                                 |
| `community.lexicon.calendar.decline`                  | the owner        | the submitter's inbox, tid       | The owner's private word that it declined a submission.                                                                                                                                                                      |
| `community.lexicon.calendar.authManageCalendars`      | (permission set) |                                  | What an app may do as the owner to run calendars: calendars, slots, listings and standing in the public repo; declines and notes into other accounts' inboxes, reading back its own; and reading the owner's own inbox.      |
| `community.lexicon.calendar.authManageCalendarAccess` | (permission set) |                                  | Writing `access` records only, so running a calendar never carries changing who may run it.                                                                                                                                  |
| `community.lexicon.calendar.authSubmitToCalendars`    | (permission set) |                                  | What an app may do as a submitter: submissions in its own repo, notes into owners' inboxes, reading back its own, and reading its own inbox, where owners' notes and declines arrive.                                        |

A submission's event must be its submitter's own. Nobody submits an event for someone else: a booking agent writes the event themselves, in their own repo, and a promoter that is a group submits its events as the group, so the calendar never lists an event on the strength of a record its author didn't write. A submission always names a real event: the time claim and the event are made together. A listing staff make directly is the owner's own curation and needs no submission.

Staff take an event off a calendar by changing its listing to `#unlisted`, never by touching the event. An unlisted listing is kept, not deleted: taking an event off a public calendar is itself visible, and the listing is what stops its submission from being answered a second time. An event is listed at most once on a calendar: a second submission of a listed event is a request to move it, and accepting it updates that one listing.

**What's public, and what's private.** Calendars, slots, listings, standing and access records are public, in the owner's repo, and so is a submission, in its author's. `access` names the owner's roles by key and what each may do, never who holds them. Nothing negative is ever public:

- **Declines.** A declined submission gets no listing, because a public record announcing a rejection does harm, and the reference group host sets the precedent: a denied join request "looks the same as one never made". To everyone but the owner and the submitter, a declined submission looks unanswered. A decline is held in one of two places: by the owner's app, which tells nobody, or as a `decline` record the owner writes into the submitter's inbox, which tells the submitter and which the owner reads back from there. Either way the app passes the declined submissions to the rules as `CalendarState.declined` (`declinedSubmissions` turns decline records into that list, counting only those written by the calendar's owner, since anyone may write in an inbox), so a submission is never answered twice. A declined submission blocks a new one of the same event until its author deletes it, in the words a waiting one gets, since an owner holding its declines in the app tells nobody.
- **Blocks.** A block list is never a record. The owner's app holds it and passes it in as `CalendarState.blocked`. A blocked account is refused in the words an account without standing gets.
- **Notes.** `submission` has no message field. A note goes into the other side's inbox, where only that account reads it.

Why one inbox per account and not a shared space: a space's read access is all-or-nothing, so a space shared by an owner's staff and its submitters would show each submitter every other submitter's notes and declines. An inbox under each account's own authority needs no membership of anyone's group and shows each account only what was written to it.

## How it is enforced

The two sides write for themselves. A submitter's app, with `authSubmitToCalendars`, writes the submitter's events and submissions in its own repo and notes into owners' inboxes. Nothing it writes needs the owner's permission, and nothing it writes lists anything: only the owner's listing does.

On the owner's side, **one trusted application makes every write**. For a group, an admin of the group signs it in as the group, and it holds that shared group session. It reads the group's roles and the `access` records, the calendar, its listings and slots, the owner's standing records, the submissions it knows of, and its own declines and block list, applies these rules for whoever is asking, and only then writes the calendar, slot, listing, standing, access record, decline or note as the group. The group host checks none of these capabilities: they are application-level, and atproto permissions cannot tell one calendar from another. Every other app can read the public records, and every reader should derive what they mean (taken slots, views, moves) with the same functions.

So in this model **a group's roles should carry no calendar write permissions of their own**: neither owner-side permission set, and no `repo:community.lexicon.calendar.*`. A member whose role carried `authManageCalendars` could sign any client in as the group and write any listing in any calendar, and the per-calendar scoping these rules describe would be advisory.

The one exception is the role of the administrator who approves the app's shared session. The reference group host narrows a session to what the approving member's roles allow, and checks those roles again at every write, so that role has to allow writing the collections above (and `authManageMembers`, for invites) or the session writes nothing. The host's own `admin` role does, with `repo:*`, so a venue approved by its founder needs nothing more; giving those writes to any other role reopens what the paragraph above closes. A person who owns calendars signs the app in as themselves.

Neither owner-side set names `community.lexicon.calendar.collection`. Upstream uses exactly that space type for a single private event, so a calendar app claiming it would be given someone's private events. The sets cover the public repo and the inboxes only.

## Who may submit

Submitting is not a role. It is decided by the calendar and by the owner's word about the submitting account, which may be a person or a group and need not be, and normally is not, a member of the owner's group:

| `calendar.submissions` | Who may submit                                                                                                    |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `#open`                | Any account.                                                                                                      |
| `#standingOnly`        | Accounts the owner has given standing: a `standing` record naming this calendar, or naming none (every calendar). |
| `#closed`              | Nobody. The default, and what an unknown or missing value means.                                                  |

A blocked account is refused whatever the policy. A member of the owner's group gets nothing from membership: staff list their own events directly (`decideListEvent`). A submission counts as its repository's account's, so a group submits as the group, and its members get nothing from the group's standing. Whatever the policy, staff decide every submission; nothing is accepted at once. Who may give standing is whoever answers the calendar's submissions (`#manageListings` there); standing for every calendar needs `#manageListings` for every calendar, since it reaches calendars made later too.

`standing` is one record per account and scope, not a list in one record keyed like `access`: giving standing is a create and withdrawing it is a delete, two staff never overwrite each other's edits to a shared array, and an index can answer "where may this account submit?" from the firehose. Its `calendar` field plays the part `access` gives its record key: absent means every calendar, as `self` does.

## Capabilities

Capabilities are for the owner's own staff. A capability is a token declared in `community.lexicon.calendar.access`, and a grant stores its full name: `{ "role": "staff", "capabilities": ["community.lexicon.calendar.access#manageSlots"] }`. There is no grammar to parse. Each token's lexicon description is the help a roles screen shows (`allCapabilities()` reads it). So the descriptions are written for two readers at once, someone reading the lexicon and someone ticking boxes on a roles screen: each names another capability by what it does, never by its token, and says "given for every calendar" rather than naming the `self` key, which a test keeps true. A member's capabilities are the union of their roles' grants, with no deny. Unknown strings give nothing, including another lexicon's token, a bare name, or the `#submit` and `#autoAccept` tokens an earlier draft defined, so a newer app's capabilities never widen what an older one allows.

| Token             | Counts from | Allows                                                                                       |
| ----------------- | ----------- | -------------------------------------------------------------------------------------------- |
| `#administrator`  | `self` only | Everything, in every calendar, including capabilities added later.                           |
| `#createCalendar` | `self` only | Create calendars, and delete them with everything in them.                                   |
| `#editCalendar`   | either      | Change a calendar's details, its submissions policy and exclusivity among them.              |
| `#manageAccess`   | either      | Change what roles may do, for roles in their `canAssign`, giving only what they hold.        |
| `#manageSlots`    | either      | Add, change, close and remove slots.                                                         |
| `#manageListings` | either      | Accept and decline submissions, list events directly, unlist any event, give standing, note. |

The names say what a holder may do, never who they are ("venue", "host"), because the same records serve a tour, where an artist owns the calendar and venues submit. If each calendar were its own space on the group host, these six would become permissions the host enforces for any client; until then the trusted app enforces them. `PRESETS` in `src/presets.ts` has starting sets for admin and staff.

## How roles bind to capabilities

Membership and roles are the group's own Atmosphere Groups records (`org.atgrp.role`, `org.atgrp.membership`), read and passed in as a `Group`. A person who owns calendars is a `Group` with no roles and no members, and holds everything in their own calendars:

```ts
const group: Group = {
	did: venueDid,
	roles: { member: memberRoleRecord, staff: staffRoleRecord }, // org.atgrp.role, by key
	members: { [aliceDid]: ['member', 'staff'] }, // org.atgrp.membership roles, by DID
	access: { group: selfAccessRecord, calendars: { [calendarUri]: calendarAccessRecord } }
};
```

A member's capabilities in a calendar are the union of what their roles get from the `self` record and from the calendar's own record. The `access` records mirror where the spec puts grants: `self` is like the group-wide grants on `org.atgrp.role`, and a calendar's record is like that space's `org.atgrp.policy`. That is why no calendar may have the key `self`: `decideCreateCalendar` refuses it and `decideChangeAccess` refuses to write access for a calendar that has it. The group account itself may do everything; nothing in one owner's records reaches another owner's calendars.

**Who manages whom** follows the spec's `canAssign`: changing someone's roles, removing them or inviting someone needs a role carrying `include:org.atgrp.authManageMembers` (or `authManageAdmin`), and every role added or removed must be in the actor's `canAssign` union. Leave `staff` out of the Staff role's `canAssign` and staff can manage the bar staff but not each other. As on the reference group host, every membership keeps the `member` role (`decideChangeRoles` refuses a write without it), and a role that admits or removes members needs `member` in its `canAssign` too. Members are the owner's own people; an account that only submits events is never one.

## The rules

Every rule returns `{ ok: true }` or `{ ok: false, code, reason }`: `code` for code, `reason` for people.

- Effective capabilities: `capabilitiesIn`, `roleCapabilitiesIn` (what one role gives, for a roles screen), `holds`, `isAdministrator`, `allCapabilities`, `tokenOf`.
- Calendar: `decideCreateCalendar` (refuses the key `self`), `decideEditCalendar`, `decideDeleteCalendar`.
- Slots: `decideSlotChange` (create, update, delete).
- Who may submit: `decideSubmitter` (policy, standing, block list), `decideChangeStanding`.
- Submissions and listings: `decideSubmission` (when one arrives), `decideSubmitEvent` (whether an event may go to a calendar at all, for a page to offer it), `decideAcceptSubmission` (returns `updates`, the listing to rewrite, when the event is already listed), `decideAcceptSeries`, `groupSeries`, `decideDeclineSubmission`, `decideWithdrawSubmission` (the submitter only, while no listing names it), `decideListEvent`, `decideUnlist`, `mayOfferEdit` (the event's author only), `fits`, `holderOf`, `viewOf`, `isShown`, `changedSinceListed`.
- Inboxes: `declinedSubmissions`, `decideNote` (the submitter writes to the owner's inbox, staff to the submitter's, and it says whose), `countsInInbox` (whether a decline or note read from an inbox comes from the other side of the submission it names, and a decline from the owner of the calendar that submission names, so a reader ignores anything else there), `inboxReaders` (the owner's roles that answer submissions somewhere, which read its inbox).
- Members and access: `decideChangeRoles`, `decideRemoveMember`, `canManage`, `decideChangeAccess`.
- The trusted app: `decideAuthoriseApp`, who may approve its shared group session (an administrator, or in a group with no group-wide `access` record yet, someone holding a role that runs the group, for whom it returns the starting `access` record to write first).
- Invites: `decideCreateInvite`, `checkInvite`, `redemptionStep`, `decideRevokeInvite`, `membershipFor`, `isLive`, `invitesToWithdraw`, `newInviteCode`.

A submission, with or without a slot, needs: a calendar of this owner, read as the state's calendar; a submitter the calendar takes submissions from; their own event that exists and isn't cancelled; a submission not already answered (listed, unlisted, declined, or replaced by an accepted move); on an exclusive calendar, a free time; and no other submission of that event to that calendar still waiting. That last needs the submitter's own submissions, read from their repository, as `submitted`; to ask again, or for a different slot, the author withdraws the waiting one and submits anew. Only when it names a slot does it also need the slot to exist, belong to the calendar it names, be open and in the future, fit the event, and be free (or held by the event's own listing, which a move may ask for back).

The rules never fetch anything. The owner's app reads the state and passes it in as `CalendarState`: the calendar, its listings, each with its event as it is now (`null` once deleted, with its `cid` when known), its slots, the submissions to it it knows of, the owner's standing records, and its declines and block list. It must serialise writes to a calendar, so two submissions for one slot are never both checked against a state where it is free.

**What the rules enforce, and what they assume.** Whatever the caller passes, the rules hold to these:

- A listing counts only in a state of the calendar it names, and only when it is a record, with a key, written in the repository of that calendar's owner. Anything else is ignored everywhere, for holding, showing, answering and overlapping, so a record shaped like a listing in a stranger's repository, which an index of the network hands over like any other, says nothing. A listing of another calendar is judged only by a state of that calendar, whose exclusivity applies to it.
- Listings are ordered by record key, then by their whole URI, so no two tie and no answer depends on the order the caller read them in.
- Of an event's `#listed` listings on a calendar, the first in that order is the one by which it is listed: it is shown, it holds its slot and time, and accepting a move updates it. Any other is `listedTwice` and holds nothing.
- A time counts only as a Lexicon datetime, which says its offset. Anything else is no time at all, refused as a missing time is, so no server reads a time in its own zone.
- On an exclusive calendar, what is shown and what is refused weigh the same time: the time each listing takes, its event's while it is listed where it fits, and the time it confirmed while its event is out of it.

They still assume of the caller: that it read each record where it is written, so a URI says truly whose record it is, and an event's facts are its current ones; that each URI appears in a state once; that the declines and the block list are the owner's own; that it serialises writes to a calendar; and that **a state is treated as immutable once passed**. The rules derive what every question needs (the listings that count, in order, who holds each slot, each listing's view and the time each takes) once per state object, keep it exactly as long as that object lives, and answer every later question about it from there, so a calendar of thousands of listings is answered in time. A state changed after a rule has seen it would be answered as it was; to ask about another state, pass a new object, as `decideAcceptSeries` does for each acceptance.

### Time, and what is derived

Some states are derived, never stored. A submission is pending while no listing answers it and the owner hasn't declined it. A slot is taken while a `#listed` listing names it and its event still exists. **If two `#listed` listings name one slot**, which two apps writing at once could leave, the one with the lower record key holds it: listings are keyed by TIDs, so that is the one written first. `holderOf` is the one function that decides this, and every reader should use it, directly or through `viewOf`, so no two readers disagree.

**Exclusive calendars.** A calendar whose `exclusive` is true holds one event at a time, as a room does. Listing or accepting an event whose time overlaps another listed event's is refused (`timeTaken`), with or without slots, and an event that doesn't say when it starts and ends is refused (`needsTimes`). A listing takes its event's time while it is listed where it fits, and the whole time it confirmed (its slot's span, or without a slot the time it records) while its event has moved out of it, since the owner agreed to that, not to the new time. If a listed event overlaps all the same the time a listing with a lower record key takes, the one with the lower key is shown and the other is `overlapsAnother`, by the reasoning `holderOf` uses. Each listing competes with the time it takes, the same time a new event there is refused: so an event its author moved onto another's time never hides that one, and the time it was confirmed for stays its own. A calendar that is not exclusive lets events share time.

**Moves.** The submitter moves a listed event by changing the event and writing a new submission for it, naming the slot it now fits, or no slot if it has none. While that waits the listing is `moveRequested`: hidden from the public at the time nobody agreed to, still holding its old slot. Accepting it returns `updates`, and the app rewrites that listing's `slot`, `submission`, `startsAt`, `endsAt` and `eventCid` instead of writing a second listing; the submission it replaced then counts as answered. If staff decline the move, or the submitter withdraws it, the listing is `outOfSlot` until the submitter moves the event back or staff unlist it.

**The time confirmed.** A listing records the event's time when the owner lists it or accepts a move of it, as `startsAt` and `endsAt`. With a slot, the slot is what was confirmed, and the event may move within it. Without one, the recorded time is: an event its author moves outside it is `outOfTime`, hidden and still holding that time, exactly as an event moved out of its slot is `outOfSlot`, until a move is asked for and accepted (`moveRequested` meanwhile), the event is moved back, or staff unlist it. So on an exclusive calendar an event listed first can't be edited onto the time of one listed after it to hide that one. A listing that records no time, as listings written before they did, confirms none: its event shows at whatever time it has.

**Series.** The community event lexicon has no recurrence, so a run of dates is several real events, each with its own submission, marked with the same `series` TID. `groupSeries` groups them. Staff accept the ones they want with `decideAcceptSeries`, which answers them in order against a state that advances with each acceptance, so no two get one slot or overlapping time on an exclusive calendar; they decline the rest one by one.

**Which version was approved.** The owner writes the event's CID into the listing's `eventCid` when it lists the event or accepts a move. `changedSinceListed` says when the event's current CID differs. A change alone hides nothing; it tells staff that what is shown is not what they approved.

| `viewOf`            | Shown | When                                                                                        |
| ------------------- | ----- | ------------------------------------------------------------------------------------------- |
| `listed`            | yes   | Listed, and fits its slot if it has one.                                                    |
| `moveRequested`     | no    | Out of its slot or its confirmed time, and the submitter's move waits for staff. Holds it.  |
| `outOfSlot`         | no    | Out of its slot with no move waiting. Still holds the slot.                                 |
| `outOfTime`         | no    | Listed without a slot, out of the time it confirmed, with no move waiting. Still holds it.  |
| `slotHeldByAnother` | no    | Its slot is held by a listing with a lower key.                                             |
| `overlapsAnother`   | no    | On an exclusive calendar, overlaps a listed event whose listing has a lower key.            |
| `listedTwice`       | no    | Its event is listed on the calendar by another listing with a lower key. Holds nothing.     |
| `eventGone`         | no    | Its event was deleted; its slot is free.                                                    |
| `notListed`         | no    | `#unlisted`, or a status this package doesn't know, such as the `#declined` no longer used. |

## Invites

Invites are how an owner's own people join its group; nobody joins to submit. An invite is app-held state, never a record: its code is a bearer secret. It gives roles, expires within 7 days, has a use limit and an optional list of accounts it is for, and dies with its issuer's authority: if they leave or can no longer assign its roles, `checkInvite` refuses it. An invite giving a role that runs the group must name one account and work once.

Redeeming one goes through the group host's own join flow, because the reference host refuses a membership without the `member` role (`MemberRole`) and refuses to create one for an account with no waiting join request (`JoinRequestNotFound`). `redemptionStep` gives the next step from the group's join policy and where the redeemer stands; the app calls it again after each step:

| Join policy | Redeemer                      | Next step                                                                                                                  |
| ----------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `approval`  | hasn't asked                  | `requestJoin`: they call `requestJoin`, which leaves a request waiting.                                                    |
| any         | a request waits               | `admit`: the app writes their `org.atgrp.membership` as the group, with the invite's roles and `member` (`membershipFor`). |
| `open`      | hasn't asked                  | `requestJoin`: the host admits them at once with the group's default roles.                                                |
| any         | a member                      | `assignRoles`: the app updates their membership to their roles plus the invite's.                                          |
| `invite`    | hasn't asked, no inbox invite | `addressedInviteNeeded`: a link alone can't let them in; `requestJoin` would answer `JoinClosed`.                          |
| `invite`    | an inbox invite waits         | `requestJoin`: the addressed invite admits them whatever the policy, with the default roles, and `assignRoles` follows.    |

So **a link does not work under every policy**. Under `invite`, someone has to address an `org.atgrp.invite` to the person's inbox first: a member holding `invite` writes it as the group, and only if the person has an inbox. The app may do that on the strength of the link, since the link's issuer could invite, or send the person back to staff. Because redemption under `open` passes through membership, a member may redeem an invite for roles they lack; only someone who already holds every role it gives is refused. Admitting a waiting request also needs the issuer to be able to assign `member`, which the host checks of every role in a new membership. The app counts a use when it writes the membership, and the member writes their own `org.atgrp.confirmation`.

## A worked example

The Hop Yard (`did:plc:hopyard`) is a taproom run as a group whose members are its staff. The Night Shift (`did:plc:nightshift`) is a promoter, a group of its own whose members are its bookers. Neither is a member of the other, and neither ever sees the other's roster.

The Hop Yard's roles and access, in its group and its repo:

```jsonc
// org.atgrp.role/staff, in the Hop Yard's members space
{ "displayName": "Staff", "permissions": ["include:org.atgrp.authManageMembers"], "canAssign": ["member", "bar"] }
// community.lexicon.calendar.access/self
{ "grants": [{ "role": "admin", "capabilities": ["community.lexicon.calendar.access#administrator"] }] }
// community.lexicon.calendar.access/main
{ "grants": [{ "role": "staff", "capabilities": [
	"community.lexicon.calendar.access#editCalendar",
	"community.lexicon.calendar.access#manageSlots",
	"community.lexicon.calendar.access#manageListings"
] }] }
```

Its main room holds one event at a time, and takes submissions from accounts it has given standing:

```jsonc
// community.lexicon.calendar.calendar/main
{
	"name": "Live at the Hop Yard",
	"submissions": "community.lexicon.calendar.calendar#standingOnly",
	"exclusive": true,
	"timezone": "Europe/Berlin",
	"createdAt": "2026-11-01T00:00:00.000Z"
}
```

Alice, on staff, gives The Night Shift standing on every Hop Yard calendar (`decideChangeStanding` allows it only to someone who answers submissions everywhere, so the owner does it), and publishes two Friday slots:

```jsonc
// community.lexicon.calendar.standing/3m…, in the Hop Yard's repo
{ "subject": "did:plc:nightshift", "createdAt": "2026-11-15T00:00:00.000Z" }
// community.lexicon.calendar.slot/3m…
{ "calendar": "at://did:plc:hopyard/community.lexicon.calendar.calendar/main", "startsAt": "2026-12-04T18:00:00.000Z", "endsAt": "2026-12-04T23:00:00.000Z", "status": "community.lexicon.calendar.slot#open", "createdAt": "2026-11-20T00:00:00.000Z" }
```

A Night Shift booker, in the promoter's own app signed in as The Night Shift with `authSubmitToCalendars`, writes two events (19:00 to 22:00 on two Fridays) and two submissions in The Night Shift's repo, marked as one series, and a note into the Hop Yard's inbox:

```jsonc
// community.lexicon.calendar.submission/3m…, in did:plc:nightshift's repo
{ "calendar": "at://did:plc:hopyard/community.lexicon.calendar.calendar/main", "slot": "at://did:plc:hopyard/community.lexicon.calendar.slot/3m…", "event": "at://did:plc:nightshift/community.lexicon.calendar.event/3m…", "series": "3m…", "createdAt": "2026-12-01T11:00:00.000Z" }
// at:space/did:plc:hopyard/community.lexicon.calendar.inbox/self/did:plc:nightshift/community.lexicon.calendar.note/3m…
{ "submission": "at://did:plc:nightshift/community.lexicon.calendar.submission/3m…", "text": "We'll bring our own PA.", "createdAt": "2026-12-01T11:01:00.000Z" }
```

The Hop Yard's app sees each submission, reads the calendar, its slots and listings, its standing records and its own declines, and asks:

```ts
decideSubmission(group, { submission, slot, event, state, now, submitted });
// { ok: true }: The Night Shift has standing; staff decide
```

Alice accepts the first Friday and not the second, answering the series in order, and declines the second:

```ts
decideAcceptSeries(group, alice, { items: [firstFriday], state, now });
// [{ ok: true }]: write a new listing
decideDeclineSubmission(group, alice, { submission: secondFriday.submission, state });
// { ok: true }
```

The app writes the listing as the Hop Yard, and the decline into The Night Shift's inbox, where only The Night Shift reads it and the Hop Yard can read it back:

```jsonc
// community.lexicon.calendar.listing/3m…, in the Hop Yard's repo
{ "calendar": "at://did:plc:hopyard/community.lexicon.calendar.calendar/main", "event": "at://did:plc:nightshift/community.lexicon.calendar.event/3m…", "status": "community.lexicon.calendar.listing#listed", "slot": "at://did:plc:hopyard/community.lexicon.calendar.slot/3m…", "submission": "at://did:plc:nightshift/community.lexicon.calendar.submission/3m…", "eventCid": "bafyrei…", "createdAt": "2026-12-01T11:30:00.000Z" }
// at:space/did:plc:nightshift/community.lexicon.calendar.inbox/self/did:plc:hopyard/community.lexicon.calendar.decline/3m…
{ "submission": "at://did:plc:nightshift/community.lexicon.calendar.submission/3m…", "calendar": "at://did:plc:hopyard/community.lexicon.calendar.calendar/main", "createdAt": "2026-12-01T11:31:00.000Z" }
```

To everyone else the second submission looks unanswered. Another account's submission for the first Friday is now refused with `slotTaken`, and any event overlapping 19:00 to 22:00 that night with `timeTaken`, since the room is exclusive.

Later The Night Shift moves the show an hour later, still inside the slot: it stays `listed`, and `changedSinceListed` tells staff the event differs from the version they approved. Had it moved to Saturday, the listing would show as `moveRequested` once The Night Shift submitted the event again for a Saturday slot, and Alice's `decideAcceptSubmission` would answer `{ ok: true, updates: <the listing> }`.

Carol, a person, runs a Sunday market. The Hop Yard gives her standing on the main calendar alone, and her submission names only the calendar. It is checked on everything above but the slot rules, and staff accept it the same way, with a listing that has no `slot`.

## Developing

```bash
npx -y pnpm@11.2.2 --filter calendars test      # vitest
npx -y pnpm@11.2.2 --filter calendars check     # tsc
npx -y pnpm@11.2.2 --filter calendars generate  # after editing lexicons/
```

`src/lexicons/` is generated by Valicon's `fromLexicon()` and committed, so a server in any stack can use the package without a build step; a test fails if it falls behind the JSON. `lexicons/pulled/` holds the published `community.lexicon.calendar.event` and `community.lexicon.location.*` lexicons, copied unchanged from `apps/web/lexicons/pulled` because `calendar.locations` references them; they are generated alongside ours and are not this package's to edit. The permission sets are generated too, as Valicon `permissionSet()` descriptors, and the inbox as a `space()` descriptor; a test checks each says exactly what its lexicon says.

## What changed between calendars

The owner decided that an account submitting events must not have to join the calendar owner's group: every member of a group shows up in every other app the group uses, so a venue's roster would have dragged its promoters and bands along. This rework makes the two accounts cooperate without joining each other.

1. **Submitting is no longer a role.** `#submit`, `#autoAccept`, the submit levels and the host presets are gone. A calendar says who it takes submissions from (`#open`, `#standingOnly`, `#closed`), and the owner's public `standing` records say which accounts have standing. A block list is app-held input. Membership gives nothing when submitting. Accepting at once is deferred: staff decide every submission.
2. **Exclusive time.** A calendar may say its time is exclusive; overlapping listings are refused, and when two overlap all the same the lower record key is shown and the other is `overlapsAnother`.
3. **Moves.** A listed event may be submitted again to move it; it is `moveRequested` while that waits, and accepting updates the existing listing.
4. **Series.** Submissions made together share a `series`, and staff answer one in order against an advancing state.
5. **The version approved.** A listing records the event's CID, and `changedSinceListed` says when the event has changed. It records the time it confirmed too, so an event listed without a slot that its author moves is `outOfTime`, as one moved out of its slot is `outOfSlot`; before, such a listing confirmed no time, and on an exclusive calendar an event listed first could be edited onto the time of one listed after it and hide that one.
6. **Inboxes.** Notes and declines move from app-only state to typed records in each account's own inbox space; the rules still take declines as input.
7. **Permission sets.** They no longer claim `community.lexicon.calendar.collection`, which upstream now uses for a single private event, and there is a set for the submitting side.
8. **Words.** The lexicons say owner and submitter, never venue or host.

`CalendarState` now carries the calendar it describes, its slots, the submissions to it, the owner's standing records and the block list. `viewOf` and `isShown` read a listing's slot from the state instead of taking it as an argument, because judging overlaps needs every listing's slot.

## What changed after the review

[`docs/design-review.md`](docs/design-review.md) reviewed this package at `d9aff55`. Of its "Change now" recommendations:

1. **Move the NSIDs to a namespace we control: not applied.** The owner decided these lexicons keep the `community.lexicon.calendar.*` names while they exist only inside a local sandbox, so the names match the proposal they illustrate. The README now says they are unpublished drafts that must not be written outside a sandbox under these names.
2. **The request targets a calendar: applied.** `claim` became `submission`, with a required `calendar` and an optional `slot`, and `listing.claim` became `listing.submission`. A calendar with no slots can take submissions; a submission with a slot is a request for that opening, and the slot must belong to the calendar it names.
3. **Capabilities as lexicon tokens: applied.** The tokens are declared in `community.lexicon.calendar.access`, listed in `knownValues`, stored by full name with no `category:name=level` grammar. The review's "Decide `claims:forOthers` sooner" was also settled: it was dropped, and a submission's event must be the submitter's own. The submitting tokens it proposed were later removed in the rework above.
4. **Declines are not public records: applied.** `#declined` is gone from `listing`. Declines were app-held, and may now also be private records in the submitter's inbox; the rules take them as `CalendarState.declined`. `#unlisted` stays.
5. **`self` is not a calendar key: applied**, in `decideCreateCalendar` and also in `decideChangeAccess`, where a calendar keyed `self` would otherwise let someone who manages one calendar's access write the record that applies to every calendar.
6. **Invite redemption matches the reference host: applied.** `redemptionStep` encodes the steps per join policy and join state, `membershipFor` always includes `member`, and admitting checks that the issuer can assign `member`.
7. **State the enforcement model, split the permission set: applied.** See [How it is enforced](#how-it-is-enforced). `access` writes moved to `authManageCalendarAccess`.
8. **`calendar.place` becomes `locations`: applied**, with the same union as `event.locations`. The published lexicons it references are copied into `lexicons/pulled/` so its schema can be generated.
9. **Two listings naming one slot: applied.** The lower record key holds it, decided in `holderOf`, which `viewOf` and every rule use; the loser shows as `slotHeldByAnother`.

The review's open question, "Are outside hosts members of the venue's group?", is answered by the rework: they are not. Of its additive recommendations, the CID on `listing` is now in; capacity, the bridge to `availability`, following a calendar and the rest wait for a second implementer, as it advises.
