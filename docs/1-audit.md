# 1. Project audit and engine decision

## What existed

Nothing. The project folder was empty: no code, engine, art, sound, design document or team. This is a build from scratch, so
the first question was what can honestly be built and tested here.

## Constraints that decided the engine

| Constraint | Effect |
|---|---|
| Linux container, 4 cores at 2.1 GHz, 15 GB of memory | Enough for code, a simulation and a light baker |
| No graphics card, no screen, no sound device | Drawing runs in software. Real frame rates and the feel of the sound cannot be judged here |
| No Unreal, Unity or Godot installed; the Godot download was refused by the network policy | A native engine could not be installed, let alone tested |
| No artists, sound designers or voice actors | Every model, texture and sound has to be made by code |
| One milestone, then a decision | The result must be playable at once by people who install nothing |

## Options

| Option | For | Against | Verdict |
|---|---|---|---|
| Unreal Engine 5 | Best graphics, mature tools, proven for shooters | Cannot be installed or tested here. Any project handed over would be unverified code | Later, if players come back |
| Unity 6 | Mature, large asset store | Same problem | Later, as an alternative |
| Godot 4 | Free, light | Same problem; the download was refused | No |
| **TypeScript, WebGL 2 (three.js) and a Node.js server** | Builds and runs here from end to end. One simulation shared by server, client and bots. Plays from a link, on weak machines | Below a native engine in graphics and input latency. No strong anti-cheat in a browser | **Chosen** |

The choice is not a claim that a browser competes with Valorant or Counter-Strike on fidelity. It does not. It is the only
option where every feature in this repository could be run, attacked and measured before you got it, and it is the cheapest way
to find out whether strangers want a second match.

**What survives a move to Unreal later:** the rules, weapon data, recoil patterns, economy, map layout, bot behavior, network
design and every tuning number. **What does not:** the renderer, the interface and the build tools.

## Verdict on the brief

The brief describes the output of a studio of hundreds of people over several years: native-engine graphics, seven or more
weapon classes, a cast of agents, four modes, ranked play, voice chat, accounts, progression, anti-cheat and global servers.
Its own section 3 contains the right answer: build one vertical slice first and expand only when the foundation is stable. That
is what this milestone is.

**In the milestone:** one complete map, one main mode (Ignition, the bomb mode), team deathmatch, a practice range, private
matches, eight weapons, three agents, bots with four difficulty levels, a dedicated server with prediction, lag compensation and
reconnecting, menus, settings, HUD, local progression, four graphics presets.

**Deliberately left out:** ranked and skill-based matchmaking, accounts, voice chat, a store, more maps, controller and touch
support, consoles, and any anti-cheat beyond what the server can enforce. Each is listed with its reason in
[4-status.md](4-status.md).

## Risks found in the audit, and what was done

| Risk | Answer |
|---|---|
| A ten-player game needs ten people at the same time | Bots fill every empty seat, online too. Quick play never waits |
| "Works on my machine" networking | Automatic tests on simulated bad connections (220 ms, loss, jitter), then real sockets, then two real browsers |
| Copying the games used as references | Own setting, names, map, rules, models, sounds and interface. The only things taken from others are open source and listed in THIRD-PARTY.md: three fonts and two code libraries |
| Claims without proof | Every number in these documents comes from a test or a tool in this repository, or is marked as a target or an assumption |
