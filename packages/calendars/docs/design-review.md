# Design review: shared calendar lexicons

Reviewed 30 November 2026: `packages/calendars` at `d9aff55` (its README, six lexicons and the rules in `src/`), against the community calendar lexicons, the Scheduling proposal (`calendar.availability` and `calendar.booking`), the Atmosphere Groups spec and its reference host, and how other calendar systems model the same things.

The draft, for readers who haven't seen it: an account (usually a venue, as a group account) publishes a `calendar` and open `slot` records. Whoever runs an event keeps it as an ordinary `community.lexicon.calendar.event` in their own repo and writes a `claim` asking for a slot. The calendar's owner answers with a `listing` in its own repo. An `access` record says what each of the group's roles may do, group-wide or per calendar.

## Conclusions

1. **The core is right and should not be reopened.** Events stay with their authors, the owner's word is a separate record, nothing is added to `event` or `rsvp`, and "pending" and "taken" are derived instead of stored. That is the sidecar, two-halves shape lexicon.community's maintainers have asked for.
2. **It is not yet proposable.** Its NSIDs are under `community.lexicon.*`, which it does not own. `claim` requires a slot, which shuts out the largest group of likely adopters (calendars that take submissions and have no slots). Read beside the Scheduling proposal it looks like a rival. `access` sits in the calendar namespace with a private string grammar. Declines are public records.
3. **There are three kinds of calendar, and the draft is one of them.** Personal scheduling (cal.com, Calendly, Tandem) is served by `availability` and `booking`. Shared containers with an access list (Google, Outlook, CalDAV) are the already-merged `community.lexicon.calendar.collection` space plus a group. The draft is the third: a published calendar that lists other people's events, with or without bookable openings. It should say so and show how the three fit together.
4. **Generic record types would be a mistake; generic shapes are worth having.** Of the four suspected ideas, one deserves a home outside calendars (binding roles to an application's capabilities), one is a convention to write down and not a lexicon (request and answer), and two should stay calendar records.
5. **Take the role binding to the groups working group, as a convention with one shared definition.** Use it only for what atproto permissions cannot say. Six of the draft's nine capabilities are permissions in disguise.
6. **As drafted, every capability is advisory** unless one trusted app holding a shared group session is the only writer. That is a workable model for the demonstration, but the README has to say it.
7. **The invite flow does not match the reference group host.** The host refuses a membership without the `member` role, and refuses to create one for an account with no waiting join request.

What to change today is in [Recommendations](#5-recommendations).

## 1. Cross-examination

| Record | Adoptable by another app as it stands? | Specific to the venue case | What another app finds missing or wrong |
| --- | --- | --- | --- |
| `calendar` | Mostly. It is Luma's calendar, and what RFC 7986 added to iCalendar at calendar level (`NAME`, `DESCRIPTION`, `COLOR`, `IMAGE`). | `place`, a second location vocabulary beside `event.locations`. | For Google and CalDAV a calendar is a container with an access list. That is the `collection` space, whose title is already "Calendar"; the two need a stated relation. No image or links. |
| `slot` | By resource and community apps, yes: OpenActive publishes stored `Slot` records with `remainingUses` for bookable facilities. By personal scheduling, no. | Room for one event only; the event must fit inside. | Google and Exchange rooms publish no slots: any free time inside a policy (`BookingWindowInDays`, `MaximumDurationInMinutes`) can be booked, which is a rule, so `availability`. No capacity (cal.com seats). No recurrence. |
| `claim` | No. | `slot` is required; the claimant must have an account and must author an event. | Luma's "submit event" targets a calendar, with no slot. A cal.com guest has no account and authors nothing. iTIP has `COUNTER` for "not then, but how about". An agent's claim carries no consent from the event's author, where iCalendar has `SENT-BY`. |
| `listing` | Yes. This is the piece most apps would adopt. It is Luma's approval, and an iTIP `REPLY` from a room (`PARTSTAT=ACCEPTED` or `DECLINED`). | `#declined` as a public state. | No rule for two listings naming one slot. No record of which version of the event was approved. Every reader has to redo the fit check. |
| `access` | Not a calendar record at all; see section 4. | The capability names. | Exchange has the same three levels (`BookInPolicy` books at once, `RequestInPolicy` asks, `ResourceDelegates` decide), which supports `request` and `instant`. Google's access list also names individuals and "anyone", not only groups. |
| `authManageCalendars` | n/a | n/a | Bundles `access` writes with slot and listing writes. Names collections the `collection` space type does not declare. |

**Personal scheduling (cal.com, Calendly).** These apps would use none of the draft directly, and that is correct. Their opening is a rule (weekly hours, duration, buffer, notice, horizon), their slots are computed because the owner's busy time is private, their guest often has no account, and the owner writes the event. cal.com's "requires confirmation" is the one overlap: a request waiting on the owner.

**Shared and resource calendars (Google, Microsoft).** Sharing and delegation (`freeBusyReader`, `reader`, `writer`, `owner`; Outlook delegates; CalDAV's calendar proxies) are about who may read and write a container. On atproto that is a space's policy and a group's roles, so the draft should not grow fields for it. Room booking is the closer match and exposes the real gap: a room is booked against a rule, not against published slots.

**Published community calendars (Luma and similar).** The closest fit. Luma lets anyone submit an event to a calendar for its admins to approve, and a rejected event can be added back only by an admin, which is the draft's "a declined listing is kept" rule. What Luma has and the draft lacks: submission without a slot, and a way to follow a calendar. Luma also lists events from other sites; here the lister can author a stub event record that links out, so `listing.event` can stay an at-URI. What the draft has that Luma lacks: scoped roles, bookable openings, and events that stay with their authors.

### The collision with `availability` and `booking`

The `availability` lexicon says "slots are never stored as records"; the draft adds a record called `slot`. `booking` is the offerer's record that an opening was taken and by whom; so is `listing`. Proposed side by side as they stand, a reviewer sees two answers to one question, and neither gets in.

They are one skeleton (an opening, a request, the offerer's answer, a real event) applied to two situations:

| | Personal scheduling | Owner-curated calendar |
| --- | --- | --- |
| The opening | A rule, `availability`. Slots are computed: busy time is private and the slots are interchangeable. | An instance, `slot`. Stored: openings are few and individually described, and a request awaiting approval needs something stable to point at. |
| Who runs the event, and so holds it | The offerer | The requester |
| The request | Not a record (the guest may have no account); optionally an `rsvp` | A record in the requester's repo |
| The offerer's answer | `booking`, beside its own event | `listing`, naming the requester's event |

The rule that reconciles them is **the event lives with whoever runs it**. The recurring-events discussion already settled the other half: rules produce real records, and nothing references a virtual instance. A `slot` is a materialised opening. Say that in both descriptions, with `availability` reworded to "slots computed from this record are not stored".

Later, two optional fields join them completely: `slot.availability` (the rule a slot was made from, which gives venues recurring slots as a template that produces real records) and a request that names an `availability` record instead of a slot (which gives room booking). Neither is needed now.

On process: the Scheduling proposal is looking for a second implementer and a sponsor. Go as that second implementer, with requirements its author does not have (approval, resources, requester-owned events), not as a parallel working group.

## 2. How generic the primitives can be

The cost of a generic record type on atproto is specific. OAuth consent, firehose filtering and repo listing all work per collection. A generic `request` collection means an app permitted to write "requests" may write slot claims, join requests and anything else of that shape, and the consent screen cannot say which. Validation also degrades to `subject: uri, status: string`, at which point two implementers agree on nothing without a profile. ActivityStreams has generic `Offer`, `Accept` and `Invite`, and its implementers still interoperate only per application profile. schema.org's generic `Reservation` grew typed subclasses for the same reason. iTIP interoperates because it is typed to calendar objects.

So the place to stop: **generic shapes, specific collections**. Share object definitions and field conventions; keep one collection per meaning. A record type is as generic as its index queries are the same across implementers: "what is on this calendar next week" needs events with times, which a generic collection cannot promise.

| Idea, with "calendar" removed | Verdict | Minimal shape | Resembles | How to propose |
| --- | --- | --- | --- | --- |
| An owner offers something claimable | Does not survive. Without the time span there is only "owner, open or closed, description". | Stays `slot`: a time-bounded opening. | `availability` (as a rule); OpenActive `Slot` | Calendar-specific, with the Scheduling group. |
| One party's request and another's answer together make a fact | Survives as a convention ("request and answer"), not a lexicon. | The request sits in the requester's repo with no status. The answer sits in the owner's repo and names the request. Pending means no answer. Withdrawing is deleting. A refusal may stay private. | `org.atgrp.membership` and `confirmation`; Tangled's `pull` and `pull.status`; the two-sided role attestation agreed in the speakers thread | A short pattern note for lexicon.community, with the calendar records as the worked example. |
| A curated collection of other people's records, with the curator's status on each | Survives halfway. | `calendar` and `listing`: an item in the curator's repo naming the collection and the subject. | `app.bsky.graph.list` and `listitem` (the same shape, for accounts); threadgate's hidden replies | Keep typed. Extract a shared definition only when a second domain appears (a publication listing contributors' documents is the likely one). |
| A group binds its roles to an application's capabilities | Survives fully. | A capability grant: `{ role, capabilities[] }` | `org.atgrp.policy#grant` (identical shape); threadgate's allow rules (a capability bound to sets of accounts, per record, keyed like the record) | Generic definition, per-application record. See section 4. |

A fifth generic thing is in the draft and is not about calendars either: link invites that carry roles. That belongs to the groups working group (section 5).

## 3. Other scenarios

The draft fits wherever an owner has a time-shaped scarce thing and wants loosely trusted outsiders to fill it.

- **Conference programme and call for proposals.** The conference is a calendar, session times are slots, speakers submit talks as events, the committee lists them. Lacks: submission without a slot (to a track), assigning the slot on acceptance, a reviewer capability.
- **Community calendar with no slots.** A scene, city or interest calendar where anyone submits and curators list. Lacks: submission without a slot, a grant to non-members, following a calendar.
- **Rooms, pitches and workshop equipment.** Book any free time inside opening hours. Uses `availability`, the request and `listing`. Lacks: a request against a rule, capacity, and a listing that shows only "busy" when the event is private.
- **Station or stream schedule.** A community radio station or shared streaming channel gives airtime to show hosts. Uses all of it. Lacks: recurring slots.
- **Food trucks and pop-ups at a venue.** Vendors take dates. The truck's own schedule across every venue falls out of its own events, which shows why events stay with their authors.
- **Markets and fairs.** Pitches on a market day. Lacks: capacity above one.
- **Leagues and tournaments.** A league is its own group with its own calendar of fixtures, each also listed by the venue hosting it. Uses one event on two calendars, which already works. Lacks: letting another group's role (the league's captains) hold a capability at the venue.
- **Tours.** The artist owns the calendar and publishes open dates; venues are the requesters. Same records with the roles reversed, which is why the lexicons should say "owner" and "requester", never "venue" and "host".
- **Classes with freelance instructors.** A studio's timetable, with cover when someone drops out. Lacks: handing a slot on.
- **Sign-up sheets: open mic, volunteer shifts, lightning talks, meal trains.** The person brings only themselves. This is an `rsvp` whose subject is a slot, not a request with an event. Lacks: capacity, and an owner-side acceptance for RSVPs, which the community has not specified either.
- **A publication's contributors.** A venue's website or newsletter, run by the same group, lists documents written in contributors' own repos. No slot and no event: the curated-collection idea in another domain, with the same roles.

Where it stops: scarce things that are not time-shaped, such as garden plots or issue claiming. Those want their own typed records and the same conventions.

The four that most strengthen a proposal:

1. **The conference programme.** lexicon.community's own organisers have said a conference "is effectively a calendar" and offered AtmosphereConf 2027 as the test. It is a different kind of app from venue booking and exercises every record.
2. **The community calendar with no slots.** It proves `calendar` and `listing` stand alone, and the events it lists already render in every existing event app.
3. **Room booking on `availability`.** It turns the Scheduling proposal from a rival into a dependency.
4. **The publication's contributors.** It shows the role binding, and the group itself, reused by an app with no calendar in it, which the groups working group will want to see.

## 4. The role binding

**Should it be proposed as a general mechanism?** Yes, to the groups working group, as a convention with one shared definition. Not as a change to roles or policies, and not as a new permission type. The spec says app-level rules are "declared in the modality's own lexicon … and may use the group-defined roles". If every modality invents its own shape for that, no roles screen can show what a role does across apps, and the open forum question "should I show this button to this user?" stays unanswered. The request is small: agree the shape each modality uses.

**How it relates to what the spec has.** There are three layers and the binding is only the third.

| Layer | Says | Enforced by |
| --- | --- | --- |
| Role permissions and permission sets, group-wide or in a space's policy | What a member may make the group account do | The group host |
| `read` and `write` in a space's policy | What a member may store as themselves | The group host |
| Capability grants | What a member's own records mean to an application | Applications and readers |

Read against that table, most of the draft's capabilities are in the wrong layer. `calendar:create`, `calendar:edit`, `calendar:manageAccess`, `slots:manage` and `listings:manage` are each "may write this collection as the group", and `calendar:administrator` is all of them. If each calendar is its own space, the spec binds those to roles per calendar already, and the host enforces them: put the write permission in that space's policy grant, or publish one permission set per job ("Manage slots", "Manage listings") for a roles screen to offer. Permission sets are the spec's version of "composable permission sets that each application exposes and a group folds into its roles". Only `claims:claim` and `claims:forOthers` are true capabilities, because they concern a member's own records and no permission can express them.

The practical consequence today: the host cannot check any capability. A member whose role carries `authManageCalendars` can use any client to write any listing in any calendar. The per-calendar scoping holds only while roles carry no calendar permissions and one trusted app, holding a shared session an admin authorised, makes every write. That suits the demonstration. It also means a second calendar app can read a venue's calendar but cannot safely help run it.

**What it should look like.**

1. An application publishes its capabilities as lexicon tokens, as it already does for statuses. A token has a resolvable name and a description a roles screen can show, and needs no new lexicon type. Levels become separate tokens where one implies another; the stored form has no grammar to parse.
2. A grant is `{ role, capabilities[] }`, the shape of `org.atgrp.policy#grant`, as one shared definition.
3. Each application keeps its own record type for bindings, so consent to edit calendar bindings is not consent to edit a forum's. The record sits beside what it governs, with the same visibility: `self` for everything of that application in that repo or space, a resource's own key for one resource.
4. Evaluation is the spec's: union, no deny, no order, unknown capabilities ignored, the group account holds everything. A writer grants only what they hold, only to roles in their `canAssign`.
5. It carries only what permissions cannot say.

```jsonc
// in the application's lexicon
"submit": { "type": "token", "description": "Ask for a listing; the owner's staff decide." }
// in the group's repo or the calendar's space
{ "grants": [{ "role": "host", "capabilities": ["community.lexicon.calendar.access#submit"] }] }
```

**Comparisons, where they change the recommendation.**

- **Discord.** Its permissions are enforced by the platform, including the per-role overrides admins set on each app's commands. The equivalent here is permission sets, not capability strings. Discord's deny overrides and role order are what the spec deliberately left out; keep allow-only union and `canAssign`. Discord's `@everyone` has no counterpart, and the "open application" scenario needs one.
- **Cloud IAM.** The closest model: the service publishes permissions and ready-made bundles, and a tenant attaches bundles to principals at levels of a resource tree, allow-only. In practice almost everyone uses the bundles. Publish the presets as data, not only in `presets.ts`.
- **Cedar and attribute-based control.** Rules such as "the event fits the slot" and "the requester wrote the event" are conditions on attributes. Keep them in application code and out of the binding, so "may this role ever do this?" stays a lookup.
- **Zanzibar.** A grant is a relation tuple whose subject is a set of users. Today the only set is "holders of a role in this group". Others will be wanted: one account, anyone, holders of a role in another group (an agency, a league). Additive fields can bring them later; do not assume `role` is the only subject there will ever be.

## 5. Recommendations

### Change now

Lexicons may gain optional fields later but may not rename fields, relax `required`, or change types. These are the changes that would be migrations if left.

| # | Change | Why it cannot wait |
| --- | --- | --- |
| 1 | Move every NSID to a namespace you control until lexicon.community accepts the records. Keep the target names in the proposal text only. | NSIDs are in every record, URI, permission and consent screen. Writing unpublished schemas under `community.lexicon.*` invites a clash (a different `calendar.calendar` was floated on the forum in March) and irritates the body you are asking. Tandem and atmo.rsvp's own temporary space type set the norm. |
| 2 | Make the request target a calendar: add required `calendar`, make `slot` optional. Rename `claim` to `submission` and `listing.claim` to match. | Adding a required field or relaxing one is breaking. Without this, slotless calendars cannot use the record. The name "claim" needs a disclaimer in its own description ("a request, not a booking") and collides with other uses of the word. |
| 3 | Store capabilities as lexicon tokens declared in `knownValues`, with role-neutral names (for example `#submit`, `#autoAccept`, `#submitForOthers`, `#manageSlots`). Drop `category:name=level` from stored data; `capabilities.ts` can still present levels. | They are stored strings. Today they exist only in a prose description, in a grammar that looks like atproto permission syntax (`repo:`, `rpc:`) without being it. |
| 4 | Do not write `#declined` listings where the public can read them. Keep declines as app-held state for now and feed them to the rules as before. | A public record announcing a rejection is a harm a standards review will stop on. The reference group host sets the precedent: a denied join request "looks the same as one never made". |
| 5 | Forbid `self` as a calendar's record key, and test it. | `access/self` means "every calendar"; a venue with one calendar keyed `self` makes it ambiguous. |
| 6 | Make invite redemption match the reference host: the redeemer calls `requestJoin` first (the app then creates the membership under `approval`, or updates it under `open`), and the membership always includes `member`. Withdraw "works whatever the join policy": under `invite` it does not without an inbox invite. | The host answers `JoinRequestNotFound` and `MemberRole` to the flow as written. |
| 7 | State the enforcement model in the README: one trusted writer with a shared session, and roles that carry no calendar permissions. Split `access` writes into their own permission set. | Otherwise per-calendar scoping is claimed but not delivered. |
| 8 | Replace `calendar.place` with `locations`, the same union `event.locations` uses (an ATGeo URN fits its `#uri` member). | A rename. It keeps one location vocabulary in the namespace, and a new event can copy the value unchanged. |
| 9 | Say which listing wins when two `#listed` listings name one slot: the lower record key. | Two readers must not disagree about who holds a slot. |

Items 1 to 4 change stored data and matter most. Items 5 to 9 are small.

### Leave until there is a second implementer

Capacity on slots. The two bridge fields to `availability`, and recurring slot templates. An optional CID on `listing` recording the version approved, so apps can flag an event edited after approval. Images and links on `calendar`. Following a calendar. Counter-proposals. Grants to anyone, to one account, or to another group's role. Query methods for appviews. Extracting a shared collection definition. All are additive.

Decide `claims:forOthers` sooner. An agent can already author the event themselves and needs no special capability. Where the event is someone else's, the venue's public calendar asserts a booking its author never agreed to. Either require the author's own record or drop the capability until someone needs it. The same care applies to a listing with no request behind it: it is the owner's curation, not the author's agreement, and readers should present it that way.

### What to take where

**lexicon.community, calendar records.** Lead with what does not change: no new fields on `event` or `rsvp`, sidecars only. Propose `calendar` and `listing` first, as "published calendars". They are the smallest and most reusable part, the events they list already render in every existing event app, and they deliver the March `calendar` idea without a `participants` array or an `event.calendar` field, because the group replaces the first and the requester's sidecar replaces the second. Offer `calendar` at key `self` as the descriptor for a `collection` space, which answers the open request for basic metadata on modality spaces: in a space, events belong to a calendar by being in it; in public, by a listing. Then the request record. Bring `slot` through the Scheduling group as the materialised form of `availability`. Follow that proposal's format (need, prior art, records, absent by design, implementations, questions); it was well received. Name a second implementer before posting. OpenMeet, already adding groups to this codebase, and the AtmosphereConf 2027 site are the natural candidates.

**Groups working group, the binding.** Frame it as the answer to "should I show this button?" and as material for the best-practices document the group plans after beta. Bring the layer table from section 4, so it reads as "we used your policy grants wherever they could express the rule; here is the residue and the smallest record that holds it". Ask for the shared grant definition and the evaluation rules. Do not ask for host changes in beta week.

**Groups working group, invites.** Bring a field report, not a design. Onboarding outsiders by link took app-held state, the members-management permission set, and a two-step dance with `requestJoin`, because `org.atgrp.invite` addresses one known account and carries no roles. Propose optional `roles` on the invite, checked against the inviter's `canAssign` when written and when redeemed, and a code that `requestJoin` can redeem. Ask whether "a membership can be created only for a waiting request" is intended spec behaviour or the reference host's choice.

### Open questions

- **Are outside hosts members of the venue's group?** Every member can read the members space, so each booking agent sees the staff and every other agent, and shows up as a member in any other app the group uses. The alternative is granting capabilities to non-members, which the binding cannot yet express.
- **One space per calendar, or the public repo?** Host-enforced per-calendar permissions depend on it. It is unclear whether a `collection` space may hold collections its type does not list, and where a group-wide binding lives when the members space takes no application records.
- **Where do private notes, pending requests and declines live** until a space can show one requester only their own? The README already asks this, and app-held state is the only answer today.
- **Will group hosts ever evaluate rules that depend on the record?** If not, governance stays with one app per group and modality, and "interoperable" means readable by all and writable through one.
- **Will lexicon.community accept stored slots at all,** or ask for richer `availability` rules instead? The answer decides whether `slot` is a community record or stays an application's own.

### Sources and confidence

Read in full: the draft, the community calendar lexicons, the Atmosphere Groups spec and lexicons, the reference host's membership, spaces and join code, and the forum threads cited by topic above. Checked against current documentation: Luma's calendar submissions, Exchange's `Set-CalendarProcessing`, OpenActive's Open Booking API, atproto's permission resource types, and Tangled's pull status lexicon. From memory and not rechecked: iCalendar, iTIP and RFC 7986 property names, Google Calendar's access roles, cal.com's options, schema.org, and the Discord, Cloud IAM, Cedar and Zanzibar summaries.
