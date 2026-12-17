# atmo in a Terrarium sandbox

[Terrarium](https://github.com/Saeris/terrarium) (`@saeris/terrarium`) is a local atproto network in one Node process: a PLC directory, real PDSes on two engines (Cirrus on `workerd`, and Bluesky's reference PDS), Jetstream, Slingshot, the image CDN and Atmosphere Groups hosts, answering at the network's own addresses. The code under test keeps its real configuration, since an interceptor hands the sandbox every request to those addresses, so nothing leaves the machine.

Here the sandbox runs inside atmo's dev server, through Terrarium's Vite plugin (`vite.terrarium.config.ts`), and atmo is inside the sandbox at `https://atmo.internal`, a confidential OAuth client whose metadata every PDS and group host fetches as on the network. atmo's network settings (`src/env.ts`) are left at the public network's addresses, which the sandbox answers. The people, group hosts and groups are in `sandbox.ts`.

## Running the tests

```bash
pnpm --filter web test:terrarium
```

The setup (`setup.ts`) starts the dev server in a fresh sandbox, kept in `apps/web/.wrangler/terrarium`, runs the tests in Chromium on the sandbox's proxy, and stops it. A dev server already in the sandbox, such as one started by hand to watch the tests, is used as it is and left running. A failing test prints what the sandbox saw go wrong while it ran.

The group tests need group hosts, which are built from source, so each machine names its own builds. Without them the group tests are skipped, and the run says why.

- `ATMO_GROUP_CONSOLE`: the reference host's console, the absolute path of its `web/build` (`bluesky-social/group-host` 0.14.0, built as Terrarium's README says). Every group host needs it.
- `ATMO_GROUP_HOST_WORKER`: [Cumulus](https://github.com/Saeris/cumulus), a group host that's a Cloudflare Worker, as the absolute path of its built bundle (`yarn build`, then `dist/index.js`).
- `ATMO_GROUP_HOST_COMMAND`: Bluesky's reference host, built with Terrarium's script, as a command in a JSON array, such as `["wsl","-d","Ubuntu","-e","/home/me/group-host/target/release/terrarium-group-host"]`.

With both hosts set, the group tests run against each. With a group host, shared calendars are on in the sandbox (`CALENDARS=true`), and their draft lexicons are published there, so the other tests run with them on too.

## Running a dev server in the sandbox

```bash
pnpm --filter web dev:terrarium
pnpm --filter web exec terrarium browser https://atmo.internal --url http://127.0.0.1:30580
```

The second line opens Chrome (or `--chrome <path>` for another Chromium) on the sandbox's proxy, in a profile of its own, where every sandbox address loads as it would on the network; the tests launch Playwright's Chromium with the same switches. The dev server prints the accounts to sign in with; each one's password is `password`. Set `TERRARIUM_UNOWNED=refuse` to keep the dev server off the real network entirely: it then says on stderr what atmo still asks of services the sandbox doesn't have.

The dev server's own address, `http://127.0.0.1:30554`, shows atmo in any browser, but signing in there doesn't work yet: Terrarium translates the redirects a dev server sends to a PDS's sign-in page, and atmo's login sends the browser there from a script instead.

## The shared calendars demo

```bash
pnpm --filter web demo:calendars
```

`scripts/calendars-demo.ts` plays the calendar tests' story (`calendars/story.ts`) in windows of Playwright's Chromium side by side, in a sandbox of its own (ports 200 above the tests', state in `apps/web/.wrangler/terrarium-demo`), at the first group host, and then stops everything it started. It needs the group hosts above, and Playwright's Chromium (`pnpm --filter web exec playwright install chromium`).

## What the suite proves

- `atmo.terrarium.ts`: a person signs in through their own PDS on Cirrus and another on the reference PDS; the first publishes an event, which lands in their repo and in atmo's index at once; an event written without atmo reaches atmo through Jetstream; and the second answers the event, which the host then sees.
- `groups.terrarium.ts`, at each group host: anyone finds the host's groups; people on both engines join an open group at once, and ask to join one whose founder approves them, then save their side of the membership; a member whose role posts events signs atmo in as the group at the host's console and posts an event as the group, which is in the group's repo with its picture; a member whose role posts nothing is told so; and the founder turns on members-only events and posts one, which a member sees and someone outside the group doesn't.
- `calendars.terrarium.ts`, at each group host: shared calendars (`docs/shared-calendars.md`) between a venue, a group, and accounts that never join it, on both PDS engines. olive approves atmo once at the host's console as The Hop Yard, and atmo then writes as the group only what the calendar rules allow each person (staff, a member with no calendar role, a stranger); a promoter submits her own event and staff list it; a promoter that is a group submits as the group through its booker's own link; calendars open to accounts with standing, or to nobody, refuse whom they should, and one that holds one event at a time refuses overlapping time; a move is asked for and accepted, a series answered in order, and a decline looks unanswered to everyone else; a newcomer joins the venue's people by an invite link through the host's own join flow; the venue, and the promoter that is a group, turn on their own calendar inboxes, made as the group at the host, where notes from people on both PDS engines and the venue's declines land, each read back as the group at its host, while a note or decline anyone else writes there counts for nothing and nobody but the group gets a credential for it; The Vines, a band's group, keeps none, and atmo holds what it is sent and every page says so; and approving again replaces atmo's session for the venue, after which the host refuses the old one's token.
- `private-events.terrarium.ts`: a host on the reference PDS makes a private event and an invite link; someone on Cirrus signs in through the link and answers, which puts them on the guest list, as the host's PDS decides; the host sees the answer; and someone without the link is kept out.

Each write is checked where it lands, in a repo or at the server that decides who may read it, not only from what a page says after a click.

## How it differs from the snowglobe suite

The snowglobe suite (`e2e/*.e2e.ts`, `pnpm test:e2e`) runs atmo against a network in Docker, with one reference PDS image, its own Jetstream, Slingshot and image CDN, and atmo as a loopback OAuth client at `http://127.0.0.1:5454` with its network settings pointed at those services. This one needs no Docker, puts two PDS implementations side by side, so every flow crosses them, and adds group hosts, which snowglobe doesn't have. It leaves atmo's settings at their defaults and has atmo sign in as the confidential client it deploys as.

The two cover different ground. Sign-up, sharing to Bluesky, starter packs, sessions kept across a restart, a refused sign-in's retry and the whole life of an invite link are proved in snowglobe's suite only; groups are proved here only.
