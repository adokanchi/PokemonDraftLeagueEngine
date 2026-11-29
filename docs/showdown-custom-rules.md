# Showdown custom rules (pinned Showdown version)

Generated from `vendor/pokemon-showdown`: `data/rulesets.ts` (165 rules), `data/mods/champions/rulesets.ts` (9), `data/tags.ts` (89 tags), and the rule syntax in `sim/dex-formats.ts` (`validateRule`).

## How custom rules are written

Challenge or tournament: `format@@@rule1, rule2, ...`, e.g. `gen9championsvgc2026regmc@@@+Past, !Obtainable Moves, bestof=3`. The battle log announces them in a `|raw|` box ("N custom rules: ...").

| Form | Meaning | Example |
|---|---|---|
| `Rule Name` | add a rule | `Sleep Clause Mod` |
| `Rule Name=value` | add a rule with a value | `bestof=3`, `Adjust Level=50`, `Picked Team Size=4` |
| `!Rule Name` | remove a rule the format has | `!Obtainable Moves`, `!Species Clause` |
| `!!Rule Name=value` | replace a rule's value | `!!Item Clause=2` |
| `^Rule` / `^!Rule` | add / remove a rule only at the top level (not inherited by sub-rules) | |
| `-Thing` | ban a Pokémon, move, item, ability, nature or tag | `-Incineroar`, `-Fake Out`, `-Mega` |
| `+Thing` | unban one | `+Past` (Pokémon from past games), `+Garchomp-Mega` |
| `*Thing` | restrict (for rules that count "restricted" Pokémon) | `*Restricted Legendary` |
| `-A + B` | ban the combination on one Pokémon | `-Kingambit + Swords Dance` |
| `-A ++ B` | ban the combination on one team | `-Tornadus ++ Thundurus` |
| `-A ++ B > N` | allow at most N of them on a team | `-Restricted Legendary > 1` |
| `+A > N` / `-A > N` | numeric limits on a thing | |
| a format's name | include that format's rules | |

## Team rules (checked by the team validator)

| Rule | ID | Value | What it does |
|---|---|---|---|
| AAA Restricted Abilities | `aaarestrictedabilities` |  | Allows validation for AAA formats to use restricted Abilities instead of banned ones |
| Ability Clause | `abilityclause` | positive-integer | Prevents teams from having more Pokemon with the same Ability than allowed |
| Accuracy Moves Clause | `accuracymovesclause` |  | Bans moves that have a chance to lower the target's accuracy when used |
| Accuracy Trap Clause | `accuracytrapclause` |  | Bans guaranteed accuracy-dropping moves on Pokemon that also have a trapping move or Ability |
| Adjust Level | `adjustlevel` | positive-integer | All Pokemon will be set to exactly this level (but unlike Max Level and Min Level, it will still be able to learn moves from above this level) (when using this, Max Level is the level of the Pokemon before it's level-adjusted down) |
| Adjust Level Down | `adjustleveldown` | positive-integer | Any Pokemon above this level will be set to this level (but unlike Max Level, it will still be able to learn moves from above this level) |
| Allow Tradeback | `allowtradeback` |  | Allows Gen 1 Pokemon to have moves from their Gen 2 learnsets |
| Allowed Pokemoves | `allowedpokemoves` | positive-integer | Allows players to define the amount of Pokemoves allowed per set |
| Alphabet Cup Move Legality | `alphabetcupmovelegality` |  | Allows Pokemon to use any move that shares the same first letter as their name or a previous evolution's name |
| APT Clause | `aptclause` |  | Bans the combination of Agility and partial trapping moves like Wrap |
| Baton Pass Clause | `batonpassclause` |  | Stops teams from having more than one Pokemon with Baton Pass, and no Pokemon may be capable of passing boosts to both Speed and another stat |
| Baton Pass Stat Clause | `batonpassstatclause` |  | Stops teams from having a Pokemon with Baton Pass that has any way to boost its stats |
| Baton Pass Stat Trap Clause | `batonpassstattrapclause` |  | Stops teams from having a Pokemon with Baton Pass that has any way to boost its stats or trap Pokemon |
| Baton Pass Trap Clause | `batonpasstrapclause` |  | Stops teams from having a Pokemon with Baton Pass that has any way to trap Pokemon |
| Best Of | `bestof` | positive-integer | Allows players to define a best-of series where the winner of the series is the winner of the majority of games |
| Blueberry Pokedex | `blueberrypokedex` |  | Only allows Pokemon native to the Blueberry Academy (Scarlet/Violet DLC2) |
| CFZ Clause | `cfzclause` |  | Bans the use of crystal-free Z-Moves |
| Convergence Legality | `convergencelegality` |  | Allows all Pokemon that have identical types to share moves and abilities |
| Crown Tundra Pokedex | `crowntundrapokedex` |  | Only allows Pokemon native to the Galar region's Crown Tundra (Sword/Shield DLC2) |
| Default Level | `defaultlevel` | positive-integer | Default level of brought Pokemon (normally should be equal to Max Level, except Custom Games have a very high max level but still default to 100) |
| DryPass Clause | `drypassclause` |  | Stops teams from bringing Pokemon with Baton Pass + any form of trapping, residual recovery, boosting, or Substitute |
| Enforce Same Tera Type | `enforcesameteratype` |  | Forces Pokemon to have a Tera Type matching one of their original types |
| EV Limit | `evlimit` | integer | Maximum total EVs on each Pokemon |
| EV Limits | `evlimits` | text | Requires EVs to be in specific ranges, such as: "EV Limits = Atk 0-124 / Def 100-252" |
| Evasion Abilities Clause | `evasionabilitiesclause` |  | Bans Abilities that boost evasiveness under certain weather conditions |
| Evasion Clause | `evasionclause` |  | Bans Abilities, items, and moves that boost evasiveness |
| Evasion Items Clause | `evasionitemsclause` |  | Bans items that lower the accuracy of moves used against the holder |
| Evasion Moves Clause | `evasionmovesclause` |  | Bans moves that can raise the user's evasiveness |
| Event Moves Clause | `eventmovesclause` |  | Bans moves only obtainable through events |
| Flat Rules | `flatrules` |  | Enforces in-game Flat Rules: Adjust Level Down 50, Species Clause, Item Clause = 1, -Mythical, -Restricted Legendary, Bring 6 Pick 3-6 depending on game type |
| Force Monocolor | `forcemonocolor` | text | Forces all teams to have Pokemon of the same color. Usage: Force Monocolor = [Color], e.g. "Force Monocolor = Blue" |
| Force Monotype | `forcemonotype` | text | Forces all teams to have the same type. Usage: Force Monotype = [Type], e.g. "Force Monotype = Water" |
| Force Select | `forceselect` | text | Forces a Pokemon to be on the team and selected at Team Preview. Usage: Force Select = [Pokemon], e.g. "Force Select = Magikarp" |
| Force Tera Type | `forceteratype` | text | Forces all Pokemon to have the same Tera Type. Usage: Force Tera Type = [Type], e.g. "Force Tera Type = Dragon" |
| Forme Clause | `formeclause` |  | Prevents teams from having more than one Pokemon of the same forme |
| Full Arceus Clause | `fullarceusclause` |  | Allows Level 80 Arceus from Hall of Origin |
| Galar Expansion Pokedex | `galarexpansionpokedex` |  | Only allows Pokemon native to the Galar region, Isle of Armor, or Crown Tundra (Sword/Shield + Expansion Pass) |
| Galar Pokedex | `galarpokedex` |  | Only allows Pokemon native to the Galar region (Sword/Shield) |
| Gems Clause | `gemsclause` |  | Bans all Gems |
| Gravity Sleep Clause | `gravitysleepclause` |  | Bans teams with any sleep move below 100% accuracy along with Gravity or Gigantamax Orbeetle |
| Hackmons Forme Legality | `hackmonsformelegality` |  | Enforces proper forme legality for hackmons-based metagames |
| Hoenn Pokedex | `hoennpokedex` |  | Only allows Pokemon native to the Hoenn region (Omega Ruby/Alpha Sapphire) |
| Isle of Armor Pokedex | `isleofarmorpokedex` |  | Only allows Pokemon native to the Galar region's Isle of Armor (Sword/Shield DLC1) |
| Item Clause | `itemclause` | positive-integer | Prevents teams from having more than one Pokemon with the same item |
| Kalos Pokedex | `kalospokedex` |  | Only allows Pokemon native to the Kalos region (X/Y) |
| Kitakami Pokedex | `kitakamipokedex` |  | Only allows Pokemon native to the land of Kitakami (Scarlet/Violet DLC1) |
| LGPE Normal Rules | `lgpenormalrules` |  | Tells formats with the 'gen7letsgo' mod to set the level to 50 and all Awakening Values to 0 |
| Limit One Restricted | `limitonerestricted` |  | Allows a team to have one Restricted Legendary Pokemon |
| Limit Two Restricted | `limittworestricted` |  | Allows a team to have up to two Restricted Legendary Pokemon |
| Little Cup | `littlecup` |  | Only allows Pokemon that can evolve and don't have any prior evolutions |
| Max Level | `maxlevel` | positive-integer | Maximum level of brought Pokemon (if you're using both this and Adjust Level, this will control what level moves you have access to) |
| Max Move Count | `maxmovecount` | positive-integer | Max number of moves allowed on a single Pokemon (defaults to 4 in a normal game) |
| Max Team Size | `maxteamsize` | positive-integer | Maximum team size (number of Pokemon) that can be brought into Team Preview (or into the battle, in formats without Team Preview) |
| Mimic Glitch Clause | `mimicglitchclause` |  | Allows any Pokemon with access to Assist, Copycat, Metronome, Mimic, or Transform to gain access to almost any other move |
| Min Level | `minlevel` | positive-integer | Minimum level of brought Pokemon |
| Min Source Gen | `minsourcegen` | positive-integer | Pokemon must be obtained from this generation or later |
| Min Team Size | `minteamsize` | positive-integer | Minimum team size (number of Pokemon) that can be brought into Team Preview (or into the battle, in formats without Team Preview) |
| NatDex Mod | `natdexmod` |  | Mechanics for National Dex formats |
| NC 1997 Move Legality | `nc1997movelegality` |  | Bans move combinations on Pokemon that weren't legal in NC 1997 |
| NC 2000 Move Legality | `nc2000movelegality` |  | Prevents Pokemon from having moves that would only be obtainable in Pokémon Crystal |
| New Alola Pokedex | `newalolapokedex` |  | Only allows Pokemon native to the Alola region (Ultra Sun/Ultra Moon) |
| New Unova Pokedex | `newunovapokedex` |  | Only allows Pokemon native to the Unova region (Black 2/White 2) |
| NFE Clause | `nfeclause` |  | Bans all NFE Pokemon |
| Nickname Clause | `nicknameclause` |  | Prevents teams from having more than one Pokemon with the same nickname |
| Not Fully Evolved | `notfullyevolved` |  | Bans Pokemon that are fully evolved or can't evolve |
| Obtainable | `obtainable` |  | Makes sure the team is possible to obtain in-game |
| Obtainable Abilities | `obtainableabilities` |  | Makes sure abilities match the species |
| Obtainable Formes | `obtainableformes` |  | Makes sure in-battle formes only appear in-battle |
| Obtainable Misc | `obtainablemisc` |  | Validate all obtainability things that aren't moves/abilities (Hidden Power type, gender, IVs, events, duplicate moves) |
| Obtainable Moves | `obtainablemoves` |  | Makes sure moves are learnable by the species |
| OHKO Clause | `ohkoclause` |  | Bans all OHKO moves |
| Old Alola Pokedex | `oldalolapokedex` |  | Only allows Pokemon native to the Alola region (Sun/Moon) |
| Old Unova Pokedex | `oldunovapokedex` |  | Only allows Pokemon native to the Unova region (Black/White) |
| OM Unobtainable Moves | `omunobtainablemoves` |  | Allows special move legality rules to allow moves which are otherwise unobtainable without hacking or glitches |
| One Baton Pass Clause | `onebatonpassclause` |  | Stops teams from having more than one Pokemon with Baton Pass |
| One Boost Passer Clause | `oneboostpasserclause` |  | Stops teams from having a Pokemon with Baton Pass that has multiple ways to boost its stats, and no more than one Baton Passer may be able to boost its stats |
| Paldea Pokedex | `paldeapokedex` |  | Only allows Pokemon native to the Paldea region (Scarlet/Violet) |
| Pomeg Glitch Clause | `pomegglitchclause` |  | Allows any Pokemon from Generation 3 at level 5 or higher to have any of its level-up moves. This implementation is allowed only to enable an otherwise legal Pokemon to obtain moves it would not normally have access to at an earlier level |
| Same Color Clause | `samecolorclause` |  | Forces all Pokemon on a team to share a color |
| Same Letter Clause | `sameletterclause` |  | Forces all Pokemon species on a team to start with the same letter |
| Same Type Clause | `sametypeclause` |  | Forces all Pokemon on a team to share a type with each other |
| Sinnoh Pokedex | `sinnohpokedex` |  | Only allows Pokemon native to the Sinnoh region (Platinum) |
| Sketch Post-Gen 7 Moves | `sketchpostgen7moves` |  | Allows Pokemon who learn Sketch to learn any Gen 8+ move (normally, Sketch is not usable in Gen 8 or Gen 9 Pre-DLC2) |
| Sketchmons Move Legality | `sketchmonsmovelegality` |  | Pokemon can learn one of any move they don't normally learn |
| Sleep Moves Clause | `sleepmovesclause` |  | Bans Status moves that induce drowsiness or sleep |
| Species Clause | `speciesclause` |  | Prevents teams from having more than one Pokemon from the same species |
| Speed Pass Clause | `speedpassclause` |  | Stops teams from having a Pokemon with Baton Pass that can boost its Speed |
| STABmons Move Legality | `stabmonsmovelegality` |  | Allows Pokemon to use any move that they or a previous evolution/out-of-battle forme share a type with |
| Stadium Items Clause | `stadiumitemsclause` |  | Bans items that are not usable in Pokémon Stadium 2 |
| Stadium Poke Cup Rentals | `stadiumpokecuprentals` |  | Enforces Stadium Poké Cup Rentals legality |
| Standard | `standard` |  | The standard ruleset for all official Smogon singles tiers (Ubers, OU, etc.) |
| Standard AG | `standardag` |  | The minimal ruleset for Anything Goes |
| Standard Doubles | `standarddoubles` |  | The standard ruleset for all official Smogon doubles tiers |
| Standard Draft | `standarddraft` |  | The custom Draft League ruleset |
| Standard NatDex | `standardnatdex` |  | The standard ruleset for all National Dex tiers |
| Standard NEXT | `standardnext` |  | The standard ruleset for the NEXT mod |
| Standard OMs | `standardoms` |  | The standard ruleset for all Smogon OMs (Almost Any Ability, STABmons, etc.) |
| Unique Pokemoves | `uniquepokemoves` | positive-integer | Allows players to define how many times a Pokemon can be used as a Pokemove per team |
| Z-Move Clause | `zmoveclause` |  | Bans Pokemon from holding Z-Crystals |

## Battle rules (change how the battle plays)

| Rule | ID | Value | What it does |
|---|---|---|---|
| 350 Cup Mod | `350cupmod` |  | If a Pokemon's BST is 350 or lower, all of its stats get doubled |
| Bad 'n Boosted Mod | `badnboostedmod` |  | All of a Pokemon's base stats below 70 are doubled |
| Beat Up Nicknames Mod | `beatupnicknamesmod` |  | Prevents Beat Up from revealing the names of party members |
| Blitz | `blitz` |  | Super-fast 'Blitz' timer giving 30 second Team Preview and 10 seconds per turn |
| Bonus Type Mod | `bonustypemod` |  | Pokemon have their Tera Type added onto their current ones |
| Broken Record Mod | `brokenrecordmod` |  | Pokemon can hold a TR to use that move in battle |
| Camomons Mod | `camomonsmod` |  | Pokemon have their types set to match their first two moves |
| Cancel Mod | `cancelmod` |  | Allows players to change their own choices before their opponents make one |
| Category Swap Mod | `categoryswapmod` |  | All physical moves become special, and all special moves become physical |
| Chimera 1v1 Rule | `chimera1v1rule` |  | Merges a team of six into a single Pokemon depending on the order chosen at Team Preview: It gains the typing of the first, item of the second, Ability of the third, stats of the fourth, the first two moves of the fifth, and the last two moves of the sixth |
| Data Preview | `datapreview` |  | When a new Pokemon switches in for the first time, information about its types, stats and Abilities is displayed to both players |
| DC Timer | `dctimer` |  | Enables or disables the disconnection timer |
| DC Timer Bank | `dctimerbank` |  | Enables or disables the disconnection timer bank |
| Deoxys Camouflage Clause Mod | `deoxyscamouflageclausemod` |  | Reveals the Deoxys forme when it is sent in battle |
| Desync Clause Mod | `desyncclausemod` |  | Causes moves to resolve to link battle behavior from the acting player's perspective if a desync would happen. This rule covers online desyncs related to move selection, and offline disparities related to Bide and Psywave |
| Dynamax Clause | `dynamaxclause` |  | Prevents Pokemon from Dynamaxing |
| Endless Battle Clause | `endlessbattleclause` |  | Prevents players from forcing a battle which their opponent cannot end except by forfeit |
| Exact HP Mod | `exacthpmod` |  | Shows the exact HP of all Pokemon |
| Fervent Impersonation Mod | `ferventimpersonationmod` |  | Nickname a Pokemon after another Pokemon that it shares a moveset with, and it will transform into the Pokemon it's nicknamed after once it drops to or below 50% health |
| First Blood Rule | `firstbloodrule` |  | The first team to have a Pokemon faint loses |
| Flipped Mod | `flippedmod` |  | Reverses every Pokemon's stats. HP becomes Spe, Atk becomes Sp. Def, Def becomes Sp. Atk, and vice versa |
| Force of the Fallen Mod | `forceofthefallenmod` |  | Pokemon pass the move in their last moveslot to their allies when they are KOed |
| Force Open Team Sheets | `forceopenteamsheets` |  | Allows players to see each other's Pokemon and all non-stat information about them, before selecting their lead Pokemon |
| Frantic Fusions Mod | `franticfusionsmod` |  | Pokemon nicknamed after another Pokemon get their stats buffed by 1/4 of that Pokemon's stats, barring HP, and access to their abilities |
| Freeze Clause Mod | `freezeclausemod` |  | Prevents players from freezing more than one of their opponent's Pokemon at a time |
| Godly Gift Mod | `godlygiftmod` |  | Each Pokemon receives one base stat from a God (Restricted Pokemon) depending on its position in the team. If there is no restricted Pokemon, it uses the Pokemon in the first slot |
| Guaranteed Secondary Mod | `guaranteedsecondarymod` |  | Sets the secondary effect chances of moves to 100% (Tri Attack and Dire Claw set a random status; Poison Touch is not a real secondary and remains at 30%) |
| HP Percentage Mod | `hppercentagemod` |  | Shows the HP of Pokemon in percentages |
| Illusion Level Mod | `illusionlevelmod` |  | Changes the Illusion Ability to disguise the Pokemon's level instead of leaking it |
| Inverse Mod | `inversemod` |  | Inverts type effectiveness: weaknesses become resistances, while resistances and immunities become weaknesses |
| Max Total Level | `maxtotallevel` | positive-integer | Teams are restricted to a total maximum Level limit and Pokemon are restricted to a set range of Levels |
| Mega Rayquaza Clause | `megarayquazaclause` |  | Prevents Rayquaza from Mega Evolving |
| Mix and Mega Old Aggronite | `mixandmegaoldaggronite` |  | Causes Aggronite to no longer give the Steel type in Mix and Mega |
| No Freeze Mod | `nofreezemod` |  | Prevents moves from freezing Pokemon |
| No Switching | `noswitching` |  | Traps all Pokemon (cannot switch naturally, but can as the effect of an item, move, or Ability) |
| One vs One | `onevsone` |  | Only allows one Pokemon in battle |
| Open Team Sheets | `openteamsheets` |  | Allows players to see each other's Pokemon and all non-stat information about them, before selecting their lead Pokemon |
| Overflow Stat Mod | `overflowstatmod` |  | Caps stats at 654 after a positive nature, or 655 after a negative nature |
| Picked Team Size | `pickedteamsize` | positive-integer | Team size (number of Pokemon) that can be brought out of Team Preview |
| PotD | `potd` |  | Forces the Pokemon of the Day onto every random team |
| Protean Palace Mod | `proteanpalacemod` |  | Pokemon become the type of the move they use |
| Re-Evolution Mod | `reevolutionmod` |  | Pokemon gain the stat changes they would gain from evolving again |
| Rebalance Levels | `rebalancelevels` |  | Automatically rebalances each Pokemon's level if an added rule modifies its base stats in a way that only depends on its species |
| Revelationmons Mod | `revelationmonsmod` |  | The moves in the first slot(s) of a Pokemon's set have their types changed to match the Pokemon's type(s) |
| Scalemons Mod | `scalemonsmod` |  | Scales Pokemon's stats, barring HP, to give them a BST as close to 600 as possible |
| Sleep Clause Mod | `sleepclausemod` |  | Prevents players from putting more than one of their opponent's Pokemon to sleep at a time |
| Species Reveal Clause | `speciesrevealclause` |  | Reveals a Pokemon's true species in hackmons-based metagames |
| Stadium Sleep Clause | `stadiumsleepclause` |  | Prevents players from putting two of their opponent's Pokemon to sleep at a time, even if the first is asleep from Rest |
| Switch Priority Clause Mod | `switchpriorityclausemod` |  | Makes a faster Pokemon switch first when double-switching |
| Team Preview | `teampreview` |  | Allows players to see the Pokemon on their opponent's team before selecting their lead Pokemon |
| Team Type Preview | `teamtypepreview` |  | Allows players to see the Pokemon on their opponent's team and those Pokemon's types before selecting their lead Pokemon |
| Tera Type Preview | `teratypepreview` |  | Allows players to see the Tera Types of each Pokemon on their opponent's team before selecting their lead Pokemon |
| Terapagos Terastallization Clause | `terapagosterastallizationclause` |  | Prevents Terapagos from Terastallizing |
| Terastal Clause | `terastalclause` |  | Prevents Pokemon from Terastallizing |
| Tier Shift Mod | `tiershiftmod` |  | Pokemon below OU get their stats, excluding HP, boosted. UU/RUBL get +15, RU/NUBL get +20, NU/PUBL get +25, and PU or lower get +30 |
| Timeout Auto Choose | `timeoutautochoose` |  | Enables or disables automatic selection of moves when a player times out |
| Timer Accelerate | `timeraccelerate` |  | Enables or disables timer acceleration |
| Timer Add Per Turn | `timeraddperturn` | integer | Amount of additional time given per turn in seconds |
| Timer Grace | `timergrace` | positive-integer | Grace period between timer activation and when total time starts ticking down |
| Timer Max First Turn | `timermaxfirstturn` | positive-integer | Maximum amount of time allowed for the first turn in seconds |
| Timer Max Per Turn | `timermaxperturn` | positive-integer | Maximum amount of time allowed per turn in seconds |
| Timer Starting | `timerstarting` | positive-integer | Amount of time given at the start of the battle in seconds |
| Twisted Dimension Mod | `twisteddimensionmod` |  | The effects of Trick Room are always active, using Trick Room reverts the field to normal for 5 turns |
| Two vs Two | `twovstwo` |  | Only allows two Pokemon in battle |
| VGC Timer | `vgctimer` |  | VGC's timer: 90 second Team Preview, 7 minutes Your Time, 1 minute per turn |
| VoltTurn Mayhem Mod | `voltturnmayhemmod` |  | Every move that targets a foe causes the user to switch out after use |

## Champions mod rules (used by the Champions formats)

| Rule | ID | Value | What it does |
|---|---|---|---|
| Standard AG | `standardag` | | The minimal ruleset for Anything Goes. Champions version: Obtainable, Team Preview, Cancel Mod, Endless Battle Clause, Adjust Level = 50, Species Clause, Item Clause = 1, Min Team Size = 6 |
| Standard | `standard` | | The standard ruleset for all official Smogon singles tiers (Ubers, OU, etc.). Champions version: Standard AG, Sleep Moves Clause, Nickname Clause, OHKO Clause, Evasion Clause |
| Standard Doubles | `standarddoubles` | | The standard ruleset for all official Smogon doubles tiers. Champions version: Standard AG, Nickname Clause, OHKO Clause, Evasion Moves Clause, Gravity Sleep Clause |
| Standard NatDex | `standardnatdex` | | The standard ruleset for all National Dex tiers. Champions version: Obtainable, NatDex Mod, Team Preview, Cancel Mod, Endless Battle Clause, Species Clause, Level Clause Mod, Sleep Moves Clause, Nickname Clause, OHKO Clause, Evasion Clause, Z-Move Clause, Terastal Clause |
| Standard Draft | `standarddraft` | | The custom Draft League ruleset. Champions version: Standard AG, Nickname Clause, Sleep Clause Mod, OHKO Clause, Evasion Clause, !Item Clause |
| Flat Rules | `flatrules` | | The in-game Flat Rules: Adjust Level 50, Species Clause, Item Clause = 1, -Mythical, -Restricted Legendary, Bring 6 Pick 3-6 depending on game type. Champions version: Obtainable, Team Preview, Species Clause, Nickname Clause, Item Clause = 1, Adjust Level = 50, Picked Team Size = Auto, Min Team Size = 6, Cancel Mod |
| Team Preview | `teampreview` | | Allows players to see the Pokemon on their opponent's team before selecting their lead Pokemon |
| Level Clause Mod | `levelclausemod` | | Changes stat calculation to depend on the Pokémon's level, which need not be 50 |
| NatDex Mod | `natdexmod` | | Mechanics for National Dex formats |

## Tags (for `+Tag` / `-Tag` bans)

| Tag | ID | What it covers |
|---|---|---|
| Physical | `physical` |  |
| Special | `special` |  |
| Status | `status` |  |
| Mega | `mega` |  |
| Gigantamax | `gigantamax` |  |
| Mythical | `mythical` |  |
| Sub-Legendary | `sublegendary` |  |
| Restricted Legendary | `restrictedlegendary` |  |
| Ultra Beast | `ultrabeast` |  |
| Paradox | `paradox` |  |
| Pokestar | `pokestar` |  |
| Z-Move | `zmove` |  |
| Max Move | `maxmove` |  |
| Contact | `contact` |  |
| Sound | `sound` |  |
| Powder | `powder` |  |
| Fist | `fist` |  |
| Pulse | `pulse` |  |
| Bite | `bite` |  |
| Bullet | `bullet` |  |
| Dance | `dance` |  |
| Slicing | `slicing` |  |
| Wind | `wind` |  |
| Two-turn move | `twoturnmove` |  |
| Recharge | `recharge` |  |
| Suppressed by Gravity | `suppressedbygravity` |  |
| Boosted by Sheer Force | `boostedbysheerforce` |  |
| Bypasses Protect | `bypassprotect` |  |
| Nonreflectable | `nonreflectable` |  |
| Nonmirror | `nonmirror` |  |
| Nonsnatchable | `nonsnatchable` |  |
| Bypasses Substitutes | `bypasssubstitute` |  |
| G-Max Move | `gmaxmove` |  |
| Uber | `uber` |  |
| OU | `ou` |  |
| UUBL | `uubl` |  |
| UU | `uu` |  |
| RUBL | `rubl` |  |
| RU | `ru` |  |
| NUBL | `nubl` |  |
| NU | `nu` |  |
| PUBL | `publ` |  |
| PU | `pu` |  |
| ZUBL | `zubl` |  |
| ZU | `zu` |  |
| NFE | `nfe` |  |
| LC | `lc` |  |
| CAP Tier | `captier` |  |
| CAP LC | `caplc` |  |
| CAP NFE | `capnfe` |  |
| AG | `ag` |  |
| DUber | `duber` |  |
| DOU | `dou` |  |
| DBL | `dbl` |  |
| DUU | `duu` |  |
| DNU | `dnu` |  |
| ND AG | `ndag` |  |
| ND Uber | `nduber` |  |
| ND OU | `ndou` |  |
| ND UUBL | `nduubl` |  |
| ND UU | `nduu` |  |
| ND RUBL | `ndrubl` |  |
| ND RU | `ndru` |  |
| ND NFE | `ndnfe` |  |
| ND LC | `ndlc` |  |
| Past | `past` |  |
| True Past | `truepast` |  |
| Past Unobtainable | `pastunobtainable` |  |
| Future | `future` |  |
| LGPE | `lgpe` |  |
| Legends | `legends` |  |
| Unobtainable | `unobtainable` |  |
| CAP | `cap` |  |
| Custom | `custom` |  |
| Nonexistent | `nonexistent` |  |
| Introduced Gen | `introducedgen` |  |
| Height | `height` |  |
| Weight | `weight` |  |
| HP | `hp` |  |
| Atk | `atk` |  |
| Def | `def` |  |
| SpA | `spa` |  |
| SpD | `spd` |  |
| Spe | `spe` |  |
| BST | `bst` |  |
| Base Power | `basepower` |  |
| Priority | `priority` |  |
| Accuracy | `accuracy` |  |
| Max PP | `maxpp` |  |
