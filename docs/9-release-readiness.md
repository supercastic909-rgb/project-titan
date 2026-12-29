# 9. Release readiness and next phase

**Verdict: a complete, playable milestone. Not a release.** It is ready for friends on a server of yours. It is not ready for
strangers, a store page or money.

## The quality gate from the brief

"Do not call the project finished if …"

| Condition | State |
|---|---|
| Core gameplay is broken | **Passed** in tests. Whether it is fun is unknown |
| Critical crashes remain | **None known.** 29 browser cases, among them lost graphics, missing files and server restarts. Never run for days |
| Performance claims are unverified | **Open.** No claim is made. Needs the built-in test on real computers |
| Multiplayer is only simulated | **Passed locally:** a real server, real sockets, two real browsers. **Open:** people on the internet |
| Weapons have placeholder audio | **Open.** Every weapon has its own layered sound, but nobody has listened to it critically |
| Important UI controls do not work | **Passed.** Every control on every settings page is operated by a test |
| Players can exploit collision or map borders | **Passed** for 126 simulated hours. People will be more inventive |

Three of seven are open, and all three need things that did not exist here: a graphics card, ears, and people.

## The twelve stages of the brief

| Stage | State |
|---|---|
| 1 Audit | Done |
| 2 Movement and camera | Done |
| 3 Gunplay | Done |
| 4 Audio | Works; needs a trained listener |
| 5 Map | Done: one complete map |
| 6 Modes | Done: bomb mode, team deathmatch, practice, private matches |
| 7 Multiplayer | Done and tested locally |
| 8 Graphics | Done: four presets. Below the quality of a native engine |
| 9 Optimization | Measured on the processor. **Hardware tests open** |
| 10 Progression and interface | Interface done. Progression is local. **Accounts open** |
| 11 Security and QA | Done for this size. **Long runs and real attackers open** |
| 12 Publishing | Documentation done. **No release candidate** |

## What separates this from a public release

1. Results from real computers, and fixes for what they show.
2. A distinct name, checked by a trademark professional. See [8-commercial-plan.md](8-commercial-plan.md).
3. Accounts, mute, report, and removal of idle players.
4. Terms, a privacy notice, an age rating, a contact address.
5. Error reports from players' browsers. Today an error is visible only to the person who has it.
6. A server that lets matches finish before it updates.
7. Your choice of license for your own code. Until then the source is simply yours, all rights reserved.

A Steam version additionally needs a desktop package. The game runs in any Chromium shell, but none has been built or tested.

## Recommended next phase: find out whether people come back

**Goal:** an answer to one question: do players choose a second match? Everything else waits for it.

| Step | Work | Done when |
|---|---|---|
| 1 | Play it yourself for an hour. Run the hardware test on three different computers | You have three results and a list of what feels wrong |
| 2 | Host it ([6-deployment.md](6-deployment.md)) and play an evening with about ten people | Ten people finished a match over the internet |
| 3 | Watch, do not explain. Note where they get lost, what they laugh at, and who asks for another round | You know the share who started a second match unasked |
| 4 | Fix the three worst problems. Repeat with other people | Gate 1 of the business plan is passed or failed |

**Add no maps, agents, ranks or skins during this phase.** They cannot repair a match that people do not want to repeat, and if people
do want to repeat it, one map is enough to prove it.

**If gate 1 passes:** accounts, moderation, error reports, a second map, then a hundred strangers.

**If people return for months:** move to Unreal Engine 5 with the tuning, rules, map layout and network design from here, and with money or
a team. That is where the graphics quality in the brief becomes realistic.

**If it fails twice:** keep the server and simulation, change the hook. They are the expensive part and they are done.
