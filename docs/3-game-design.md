# 3. Game design

## The game in one sentence

Five against five in a drydock around a dismantled Titan, where **the team that lost the last round chooses which door is welded
shut in the next one**.

## Pillars

1. **The crosshair never lies.** Recoil moves the real view and bullets go exactly where it points. Every weapon has one fixed
   pattern. The only randomness is a small cone that you control by standing still, crouching and firing in bursts.
2. **Every death has a reason.** Sound, line of sight and abilities are readable. Every ability has a tell and an answer.
3. **The losing team shapes the map.** This is the signature rule, called Shift.

## Shift

Three gates connect the middle lane to the rest of the map. Exactly one is sealed each round:

| Gate | Seals | Effect |
|---|---|---|
| Elbow | Spine to Hand | Site A is slower to reach from the middle |
| Throat | Spine to Crown | Defenders have to rotate the long way round |
| Artery | Spine to Heart | Site B is slower to reach from the middle |

The losing team picks within ten seconds of the shop phase. It is a comeback tool that is a decision instead of a handout, and it
gives players something to talk about between rounds. In team deathmatch the sealed gate moves every 70 seconds.

**Unproven:** that people enjoy this. Bots cannot tell us. It is the first thing to test with players.

## Modes

| Mode | Rules |
|---|---|
| Ignition | Attackers plant the Igniter at the Hand (A) or the Heart (B) in 3.4 s and guard it for 40 s. Defusing takes 6.4 s; half of it is kept. First to 7 rounds, sides swap after 6 |
| Team deathmatch | First to 75 kills or 9 minutes. Free weapon choice, back in after 2.6 s |
| Proving hall | Practice: every weapon, still and moving targets, a recoil wall, an accuracy counter |
| Private match | A five-letter code, teams, bot level and team size chosen by the host. Needs the server |

## Money

900 at the start of a half, 3,000 for a win, 1,900 / 2,400 / 2,900 for the first, second and third loss in a row, 200 for a kill,
300 for the planting team. The most you can hold is 9,000. Plates cost 400 (25 points) or 1,000 (50 points) and take two thirds
of each hit until they are gone.

## Weapons

Times are for body hits at 10 m, from the first shot, with every shot on target.

| Weapon | Class | Price | Per minute | Damage | Magazine | Reload | Kill, no plate | Kill, heavy plate | Headshots, heavy plate |
|---|---|---|---|---|---|---|---|---|---|
| RIVET | Pistol | free | 390 | 27 | 12 / 36 | 1.45 s | 4 hits, 0.46 s | 6 hits, 0.77 s | 2 |
| ANVIL | Revolver | 700 | 165 | 56 | 6 / 18 | 2.2 s | 2 hits, 0.36 s | 3 hits, 0.73 s | 1 |
| SLAG | Shotgun | 1,400 | 74 | 9 × 16 | 6 / 18 | 0.52 s a shell | 1 shot | 2 shots, 0.81 s | 1 |
| SINTER | SMG | 1,600 | 880 | 25 | 30 / 90 | 1.85 s | 4 hits, 0.21 s | 7 hits, 0.41 s | 3 |
| TEMPER | Rifle | 2,800 | 640 | 35 | 30 / 90 | 2.15 s | 3 hits, 0.19 s | 5 hits, 0.38 s | 1 |
| INGOT | LMG | 3,000 | 590 | 37 | 80 / 80 | 4.1 s | 3 hits, 0.20 s | 5 hits, 0.41 s | 2 |
| AWL | Sniper | 4,500 | 41 | 155 | 5 / 15 | 2.7 s | 1 hit | 1 hit | 1 |
| TINE | Blade | free | | | | | | | |

SLAG counts every pellet as a hit, which only happens close up. INGOT works the other way round from a rifle: its spread
**shrinks** while you hold the trigger, so it rewards holding an angle and punishes running.

## Agents

| Agent | Role | First ability | Second ability |
|---|---|---|---|
| OKORO | Breacher | **Kickstart:** a 3.5 m burst. Loud, straight, gun down | **Flare:** blinds whoever looks at it. It hisses first; turn away |
| VESNA | Listener | **Sounding:** a dart that pings twice and shows enemies within 13 m. It beeps first and can be shot | **Mimic:** fakes footsteps and gunfire for 9 s. The loop never makes a mistake |
| HALDEN | Shaper | **Shroud:** smoke for 13 s. Hides both sides equally | **Bulkhead:** a steel wall with 600 points. Shoot it or walk round |

## Map: Cradle

Two sites, three lanes, 20 named places. Landmarks are parts of the Titan, so callouts name what people see: Hand, Knuckles,
Heart, Lung, Spine, Throat. Teal marks A, orange marks B, yellow marks the middle.

| Measured | Result |
|---|---|
| Attackers to A or B, sprinting | 12.7 s |
| Defenders to A / to B | 9.3 s / 9.4 s |
| First possible contact | about 11 s |
| Highest place a player can reach | 4.45 m, a railing on the catwalk, only with Kickstart |
| Places outside the arena reached in 126 hours of simulated climbing | none |

## Bots

Bots use the same controls as people and know only what they see, hear or are told by a teammate after a delay. The levels
differ in reaction time, aim error, recoil control, hearing and use of abilities.

| Level | Reaction | First aim error |
|---|---|---|
| Recruit | 0.42 to 0.68 s | 6.5° |
| Regular | 0.30 to 0.46 s | 4.8° |
| Veteran | 0.22 to 0.33 s | 3.5° |
| Elite | 0.17 to 0.24 s | 2.3° |

## Progression

XP, levels, weapon mastery, 14 achievements, three daily challenges and seven weapon finishes. Finishes are earned, visible only
to you for now, and change nothing but color. It is stored in the browser: **clearing the browser clears it, and anyone can edit
it.** It must move to the server before it means anything to other players.

## Look and sound

Bone-white enamel and green bronze for the Titan against cool gray concrete. Signs, plates and buttons follow the same enamel
look. Sounds are tuned so that footsteps win over ambience and each weapon can be told apart. Nobody with trained ears has judged
them yet.

## Accessibility

Four enemy colors with outlines, softer flashes, separate sliders for sway and shake, HUD size, minimap size and rotation, hold or
toggle for aiming and crouching, two keys per action, full key rebinding, reduced motion on first start when the system asks for
it.
