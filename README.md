# PokemonDraftLeagueEngine

An analysis and practice engine for Pokémon Champions VGC draft league matches, played on
Pokémon Showdown. Goals: team construction, team preview, and move evaluation. The design is
in [docs/design.md](docs/design.md).

**Status:** P0 and a first version of P1 are done: simulator harness, draft-rule validator,
battle-log parser, Illusion inference, opponent set tracking (including damage-based inference)
and a **one-turn solver** you can ask for advice on any turn of a real battle. Next: faster
(parallel) search, practice mode, and the team-preview solver.

## Setup

Requires **Node.js 22+** and **Git**. Works on Windows, macOS and Linux. Run these once, in order,
from the project folder:

```sh
git clone https://github.com/adokanchi/PokemonDraftLeagueEngine.git
cd PokemonDraftLeagueEngine
npm install        # installs the dev tools (vitest, tsx, TypeScript)
npm run setup      # fetches and builds the pinned Pokémon Showdown simulator (~1-2 min)
npm test
```

After pulling new changes, run `npm install` again, plus `npm run setup` if the Showdown version
changed. If `npm test` says setup isn't finished, it tells you which step is missing.
(`'vitest' is not recognized` means `npm install` hasn't been run in this folder.)

## Practice against the engine

1. Start a local Showdown server (first start takes a minute): `npm run server`
2. In a second terminal, start the engine with the team it should play (Showdown export format):
   `npm run practice -- --team their-team.txt`
   (optional: `--bring "A,B,C,D"` to fix its four and their order instead of using its preview solver, `--name`, `--threads N`)
3. Open http://localhost:8000 in your browser. It opens the normal Showdown client connected to your
   server. Pick any name (no password needed), import your team in the teambuilder, and challenge
   **EngineBot** to **[Gen 9 Champions] VGC 2026 Reg M-C** — single game or Bo3.

It plays from what a player would know (it never sees your sets), remembers what you revealed in
earlier games of a Bo3, and prints its reasoning for each turn in its terminal. Ignore the Open Team
Sheets prompt (it never accepts). Teams in the browser on `localhost.psim.us` are stored separately
from your main Showdown account, so import them there once.

## Commands

| Command | What it does |
|---|---|
| `npm test` | Run all tests |
| `npm run typecheck` | TypeScript type check |
| `npm run bench` | Simulator throughput on this machine, 1 thread and all threads (`-- --threads 8 --seconds 20`) |
| `npm run validate -- examples/rosters.json:a examples/team-a.txt` | Check a roster and team against the league rules and Showdown's validator |
| `npm run check-parser -- 1000` | Deep check of the log parser against simulator truth over many random battles |
| `npm run parse-log -- examples/sample-battle.log --turn 4` | Show what a player knows at a point in a battle (log, replay JSON or saved replay HTML; `--as p1`, `--json`) |
| `npm run parse-log -- replay.html --as p1 --team my-team.txt --turn 5` | Same, plus the chance each opposing Pokémon is a disguised Zoroark (when one is in their preview) |
| `npm run advise -- replay.html --as p1 --team my-team.txt --turn 5` | Recommended play for a turn (a mixed strategy), what they're likely to do, Illusion odds, and their likely sets. Optional `--bring "A,B,C,D"` (in the order you picked them; also lets it see through your own Zoroark), `--zoroark a\|b\|none` (which slot is your Zoroark, when the log can't tell), `--their-roster rosters.json:b`, `--samples N --keep N`, `--threads N` (default: all hardware threads but one) |
| `npm run preview -- --team my-team.txt --theirs "A, B, C, D, E, F"` | Team preview advice: which four to bring and who leads, a one-on-one matchup table, and what they're likely to bring. `--log game1.html --as p1` (repeatable) takes their six and what earlier games revealed from logs; `--their-roster` marks their Megas |
| `npm run fetch-replays [-- --probe \| --max N \| --min-rating R]` | Download public Showdown replays of M-C (singles games and Bo3 ladder) into `data/replays/`, resumable; `--probe` checks what the replay site supports first |
| `npm run replay-stats` | Parse every saved replay and report counts, ratings, parse problems and what each species was seen running |
| `npm run extract-positions` | Read each player's per-turn choices (move, target, Mega, switch) and the result from every saved replay into `data/positions/<format>.jsonl.gz` |
| `npm run check-labels` | Check the choice reader against simulated battles where the real choices are known (should report 0 wrong) |
| `npm run replay-bench` | How often the engine picks what the winning player picked, on held-out replays (with random and most-frequent-move baselines; `--no-usage` to compare priors) |
| `npm run featurize` | Build the neural network training data from saved replays into `data/features/<format>/` (read it with `python python/dataset.py DIR`) |
| `npm run check-net -- models/v1 DATA_DIR` | Check an exported network runs in the engine with the same outputs as in Python, and time it |
| `npm run arena -- 40 --vs self --net models/v1` | The search using the network (its P(win) for positions, its policy to pick the options searched) against the hand-written search; `--policy` plays the network's own choice with no search; `--value`/`--prune net\|heuristic\|search` pick the parts (default: pruning only); `--value-net DIR` scores positions with another model's win estimate (e.g. `--net models/v4 --value-net models/v4v`); `--rollout N` turns the network plays after each searched turn (default 0 = one-turn search); `--vs-net` etc. for the opponent |
| `npm run selfplay -- --games 2000 --net models/v2` | The engine against itself on teams from training replays, saved like replays with both true sets (`data/selfplay/`), for training on its own games |
| `npm run preview-bench -- --net models/v1` | Team preview on held-out replays: how often the network, the preview solver, species lead rates and random put the leads players chose on top |
| `npm run arena -- 100 --vs self --teams replays --preview net --preview-net models/v1` | Network team preview against the preview solver (same turn search on both sides) |
| `npm run replay-bench -- --net models/v1` | The benchmark with the network in the search, plus a row for the network's own choice |
| `npm run server` | Local Showdown server on port 8000 (no passwords), for practice games |
| `npm run practice -- --team their-team.txt` | The engine as a Showdown bot ("EngineBot") that accepts challenges on the local server; see above |
| `npm run arena -- 20 [--vs greedy] [--jobs N]` | Bot-vs-bot games: the solver against a random player (or a one-turn greedy bot that can see both teams); `--jobs` games at a time on worker threads (default: all threads but one) |
| `npm run fetch-usage` | Download Smogon usage stats for the format (priors for opponents' sets) into `data/usage/` |
| `npm run check-illusion -- 300` | Check Illusion inference against simulator truth over many battles |
| `npm run check-damage -- 300` | Check the damage model against every hit of many random battles, with the true sets (`--misses` lists what it can't explain) |
| `npm run check-reconstruct -- 300` | Check that battles rebuilt from a player's knowledge match the real ones (state and legal moves) |
| `npm run check-sets -- 60` | Check that the opponent model learns from damage: how often later hits land in the range it predicts, with and without the evidence |

Rosters can be JSON (`{"coach": "...", "pokemon": ["Mega Garchomp Z", "Incineroar", ...]}`,
several per file selected with `file.json:key`) or a text file with one Pokémon per line. Teams use
Showdown's export format. In Champions formats the `EVs:` line holds **stat points** (max 32 per
stat, 66 total).

## Training the neural network (desktop, GPU)

The network learns from replays: what players chose (policy) and who won (value). Data comes
from `npm run fetch-replays`, `npm run fetch-usage`, `npm run extract-positions` and
`npm run featurize` (any machine). Training wants the GPU:

```
pip install torch --index-url https://download.pytorch.org/whl/cu128
pip install -r python/requirements.txt
python python/train.py data/features/gen9championsvgc2026regmc --out models/v1
python python/export.py models/v1/model.pt data/features/gen9championsvgc2026regmc
npm run check-net -- models/v1 data/features/gen9championsvgc2026regmc
```

`train.py` prints the validation loss each epoch (the best epoch is kept), then how often it
picks the winner's action on held-out games next to the random and most-frequent-move
baselines, and how well it predicts the winner. Options: `--epochs`, `--batch`, `--d` and
`--layers` (size), `--loser-weight` (how much the loser's choices count), `--min-rating`.
`export.py` writes `model.onnx` for the engine (needs `onnx` and `onnxscript`, in
`requirements.txt`).

### Desktop run checklist (input layout v2)

1. Set up: `git clone --recursive https://github.com/adokanchi/PokemonDraftLeagueEngine`, then
   `npm install` and `npm run setup` (or `git pull` and the same two commands in an existing copy).
2. Copy `data/replays/` and `data/usage/` from the laptop (or `npm run fetch-usage`, and
   `npm run fetch-replays`, which takes hours; afterwards it only fetches new games, so it's also
   how to top up).
3. `npm run featurize` (rebuilds the data in layout v2; ~10 min).
4. GPU PyTorch: `pip install torch --index-url https://download.pytorch.org/whl/cu128` and
   `pip install -r python/requirements.txt`; check with
   `python -c "import torch; print(torch.cuda.is_available())"` (should print True).
5. Train: `python python/train.py data/features/gen9championsvgc2026regmc --out models/v2 --epochs 15`
   (default size: `--d 256 --layers 4`; try `--d 384 --layers 6` too if there's time).
6. `python python/export.py models/v2/model.pt data/features/gen9championsvgc2026regmc`, then
   `npm run check-net -- models/v2 data/features/gen9championsvgc2026regmc`.
7. While the GPU trains, the CPU can play self-play games for the next round:
   `npm run selfplay -- --games 5000 --net models/v1-or-v2` (engine vs itself on teams from training
   replays, saved with the true sets in `data/selfplay/`; needs a layout-v2 model, so start it once
   step 6 is done). Then `npm run featurize -- --dir data/selfplay --out data/features-selfplay` and
   train on both: `python python/train.py data/features/gen9championsvgc2026regmc data/features-selfplay/gen9championsvgc2026regmc --out models/v3`.
8. Measure: `npm run replay-bench -- --n 2000 --net models/v2 --policy-only`, and
   `npm run arena -- 200 --vs self --teams replays --net models/v2 --value heuristic` (and without
   `--value heuristic`). `npm run bench` measures the desktop's simulation speed.

Models trained on layout v1 (`models/v1`) are refused by the engine: v1 marked our Pokémon as brought if
they appeared at any point in the game, which told the network about the future. v2 marks only what has
been seen so far. With v2 the network can't tell which four you brought before they appear, so network
team preview (`--preview net`) only has the leads to go on; keep the preview solver for brings.

## Layout

```
src/
  showdown.ts        the only import point for the pinned Showdown simulator
  config.ts          format selection (Reg M-C today; change here for a new regulation)
  sim/               battle harness: create/copy/step battles, legal choices, policies, game loop
  draft/             league draft rules (roster size, Megas, dex numbers, Mega stones)
  state/             known-information battle state, Showdown log parser, Bo3 knowledge
  data/              replays (download, labels, benchmark positions), usage priors
  nn/                network inputs (features.ts, examples.ts) and the trained network (net.ts)
python/              training: dataset.py (reader), model.py, train.py, export.py
scripts/             CLI tools (bench, validate, parse-log, setup)
test/                vitest tests (incl. parser-vs-simulator-truth checks)
examples/            example rosters, teams and a sample battle log
vendor/pokemon-showdown   pinned git submodule (smogon/pokemon-showdown)
docs/design.md       spec and design
```

## Ground rules

- **Showdown is the source of truth** for mechanics and legality. Nothing is hand-maintained.
- Showdown is pinned to an exact commit. To move to a newer Showdown or regulation:
  `cd vendor/pokemon-showdown && git fetch --depth 1 origin <commit> && git checkout <commit>`,
  then `npm run setup`, update `src/config.ts` if the format ID changed, run `npm test`, and commit
  the submodule bump.
