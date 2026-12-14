"""Train the policy/value network (model.py) on the data from `npm run featurize`.

    python python/train.py data/features/gen9championsvgc2026regmc --out models/v1
    python python/train.py DIR --epochs 20 --batch 2048 --d 384 --layers 6 --loser-weight 0.3
    python python/train.py REPLAYS_DIR SELFPLAY_DIR --out models/v3     # several datasets together

Splits: held-out games (meta held_out, about 1 in 20) are only used for the final report; 2% of
the remaining games are a validation set that picks the best epoch (--select: by both losses,
the move choice only, or who-wins only).

Losses: value (who wins, every position), action (each labelled Pokémon's move or switch-in),
target (for moves, when the log showed it), Mega. The loser's choices count --loser-weight as
much as the winner's.

Reported at the end, on held-out positions (winners' choices, like `npm run replay-bench`):
  action   same move, or a switch when they switched   full   also same target / same Pokémon
  baselines: random legal action; the move this species uses most in training.
Writes OUT/model.pt (weights + config) and OUT/metrics.json.
"""
import argparse
import json
import math
import zlib
import os
import sys
import time

import numpy as np
import torch
import torch.nn.functional as F

sys.path.insert(0, os.path.dirname(__file__))
from dataset import load as load_dataset  # noqa: E402
from model import Net, load_properties, save  # noqa: E402


def parse():
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("data", nargs="+", help="one or more featurize output directories (same layout); DIR:N repeats that dataset's training positions N times per epoch (e.g. the newest self-play), validation is unchanged")
    a.add_argument("--out", default="models/latest")
    a.add_argument("--epochs", type=int, default=12)
    a.add_argument("--batch", type=int, default=1024)
    a.add_argument("--lr", type=float, default=1e-3)
    a.add_argument("--weight-decay", type=float, default=0.01)
    a.add_argument("--d", type=int, default=256)
    a.add_argument("--layers", type=int, default=4)
    a.add_argument("--heads", type=int, default=8)
    a.add_argument("--dropout", type=float, default=0.1)
    a.add_argument("--id-dropout", type=float, default=0.1)
    a.add_argument("--loser-weight", type=float, default=0.5)
    a.add_argument("--value-weight", type=float, default=1.0,
                   help="weight of the who-wins loss; lower (e.g. 0.3) slows it memorising games")
    a.add_argument("--select", choices=["both", "action", "value"], default="both",
                   help="which validation loss picks the saved epoch: both summed, the move choice only "
                        "(for --value heuristic / pruning), or who-wins only")
    a.add_argument("--min-rating", type=int, default=0, help="train only on games rated at least this (unrated games have 0)")
    a.add_argument("--max-rows", type=int, default=0, help="use only the first N positions (quick tests)")
    a.add_argument("--positions-per-game", type=int, default=0,
                   help="each epoch, train on at most this many random positions per game (times its DIR:N); "
                        "0 = all. 2-3 stops the who-wins head memorising games (AlphaZero samples positions too)")
    a.add_argument("--init", default="", help="start from this model.pt (its size settings replace --d/--layers/--heads)")
    a.add_argument("--freeze-trunk", action="store_true",
                   help="with --init: train only the who-wins head on the frozen network (e.g. --init models/v3/model.pt)")
    a.add_argument("--search-weight", type=float, default=0.0,
                   help="who-wins target = (1-w) x result + w x the search's own estimate, where self-play recorded it")
    a.add_argument("--mix-weight", type=float, default=0.0,
                   help="move-prediction target = (1-w) x the move played + w x the search's mix, where self-play recorded it")
    a.add_argument("--device", default="auto")
    a.add_argument("--seed", type=int, default=1)
    return a.parse_args()


class Data:
    """The dataset as tensors on the training device; batches are index lookups."""

    def __init__(self, d, device):
        self.ints = torch.from_numpy(d.ints).to(device)
        self.floats = torch.from_numpy(d.floats).to(device)  # int8, scaled per batch
        self.labels = torch.from_numpy(d.labels.astype(np.int64)).to(device)

    def batch(self, idx):
        return self.ints[idx], self.floats[idx].float() / 127, self.labels[idx]


def split_repeat(spec):
    """'DIR' or 'DIR:N' (N whole times; a Windows drive letter like C:\\ is not a repeat)."""
    head, sep, tail = spec.rpartition(":")
    if sep and tail.isdigit() and head and not (len(head) == 1 and head.isalpha()):
        return head, int(tail)
    return spec, 1


def load_all(specs):
    """Several datasets as one (game indices offset so they stay distinct). d.repeat[row] = times per epoch."""
    paths, repeats = zip(*(split_repeat(s) for s in specs))
    parts = [load_dataset(p, raw=True) for p in paths]
    sizes = [len(x.labels) for x in parts]  # before parts[0] becomes the concatenation
    d = parts[0]
    for p, other in zip(paths[1:], parts[1:]):
        for k in ("version", "mon_ints", "mon_floats", "global_floats", "vocab_sizes"):
            if other.layout[k] != d.layout[k]:
                raise SystemExit(f"{p} has a different {k} from {paths[0]}: rebuild both with the same featurize")
    width = max(x.labels.shape[1] for x in parts)
    for x in parts:  # older featurize output has no search_value column: unknown (-128)
        if x.labels.shape[1] < width:
            x.labels = np.concatenate([x.labels, np.full((len(x.labels), width - x.labels.shape[1]), -128, dtype=x.labels.dtype)], axis=1)
    if len(parts) > 1:
        for p, x, r in zip(paths, parts, repeats):
            print(f"  {p}: {len(x.labels)} positions from {len(x.games)} games" + (f", repeated {r}x" if r > 1 else ""))
        offsets = np.cumsum([0] + [len(x.games) for x in parts[:-1]])
        metas = []
        for off, x in zip(offsets, parts):
            m = x.meta.copy()
            m[:, 0] += off
            metas.append(m)
        d.ints = np.concatenate([x.ints for x in parts])
        d.floats = np.concatenate([x.floats for x in parts])
        d.labels = np.concatenate([x.labels for x in parts])
        d.meta = np.concatenate(metas)
        d.games = [g for x in parts for g in x.games]
    d.repeat = np.concatenate([np.full(n, r, dtype=np.int64) for n, r in zip(sizes, repeats)])
    d.source = np.concatenate([np.full(n, i, dtype=np.int64) for i, n in enumerate(sizes)])
    d.paths = list(paths)
    return d


@torch.no_grad()
def value_bce(model, data, rows, batch=4096):
    """Who-wins log loss on these rows (for per-dataset validation)."""
    model.eval()
    tot, n = 0.0, 0
    for i in range(0, len(rows), batch):
        idx = torch.from_numpy(rows[i:i + batch]).to(data.ints.device)
        ints, floats, labels = data.batch(idx)
        out = model(ints, floats)
        tot += float(F.binary_cross_entropy_with_logits(out["value"].float(), (labels[:, 6] > 0).float(), reduction="sum"))
        n += len(idx)
    model.train()
    return tot / max(1, n)


SEARCH_WEIGHT = 0.0  # set from --search-weight
MIX_WEIGHT = 0.0  # set from --mix-weight


def value_target(labels):
    """P(win) target: the result, mixed with the search's estimate where self-play recorded one."""
    won = (labels[:, 6] > 0).float()
    if SEARCH_WEIGHT <= 0 or labels.shape[1] < 8:
        return won
    sv = labels[:, 7]
    known = sv > -128
    est = (sv.float() / 127 + 1) / 2
    return torch.where(known, (1 - SEARCH_WEIGHT) * won + SEARCH_WEIGHT * est, won)


def losses(model, ints, floats, labels, loser_weight, can_mega_col):
    out = model(ints, floats)
    result = labels[:, 6]
    value = F.binary_cross_entropy_with_logits(out["value"].float(), value_target(labels))
    w_row = torch.where(result > 0, 1.0, loser_weight)
    B = ints.shape[0]
    ar = torch.arange(B, device=ints.device)
    act_l, tgt_l, mega_l = [], [], []
    act_w, tgt_w, mega_w = [], [], []
    stats = {"labelled": 0, "masked": 0}
    for s in (0, 1):
        a = labels[:, 3 * s]
        t = labels[:, 3 * s + 1]
        mega = labels[:, 3 * s + 2]
        has = (a >= 0) & out["own_exists"][:, s]
        legal_at = out["legal"][ar, s, a.clamp(min=0)]
        stats["labelled"] += int(has.sum())
        stats["masked"] += int((has & ~legal_at).sum())  # labelled choice the mask calls illegal (should be ~0)
        ok = has & legal_at
        # Self-play: blend in the search's mix for this slot (percent per action, -1 unknown).
        mix = labels[:, 8 + 10 * s: 18 + 10 * s].float() if MIX_WEIGHT > 0 and labels.shape[1] >= 28 else None
        if mix is not None:
            mix = mix.clamp(min=0) * out["legal"][:, s].float()
            has_mix = (mix.sum(-1) > 0) & out["own_exists"][:, s]
            ok = ok & ~has_mix  # rows with a mix use the soft target below
            if has_mix.any():
                q = mix[has_mix] / mix[has_mix].sum(-1, keepdim=True)
                hard = has[has_mix] & legal_at[has_mix]
                onehot = F.one_hot(a[has_mix].clamp(min=0), 10).float() * hard.unsqueeze(-1).float()
                w = MIX_WEIGHT * torch.ones_like(hard, dtype=torch.float)
                w = torch.where(hard, w, torch.ones_like(w))  # no played label: the mix alone
                target = (1 - w).unsqueeze(-1) * onehot + w.unsqueeze(-1) * q
                logp = F.log_softmax(out["action"][has_mix, s].float(), -1)
                act_l.append(-(target * logp).sum(-1))
                act_w.append(w_row[has_mix])
        if ok.any():
            act_l.append(F.cross_entropy(out["action"][ok, s].float(), a[ok], reduction="none"))
            act_w.append(w_row[ok])
        mv = ok & (a < 4)
        tk = mv & (t >= 0)
        if tk.any():
            tl = out["target"][ar[tk], s, a[tk]].float()
            tgt_l.append(F.cross_entropy(tl, t[tk], reduction="none"))
            tgt_w.append(w_row[tk])
        own = out["own_idx"][:, s]
        nmf = model.n_mon_floats
        can = floats[:, : 12 * nmf].reshape(B, 12, nmf)[ar, own, can_mega_col] > 0
        mk = mv & can
        if mk.any():
            mega_l.append(F.binary_cross_entropy_with_logits(out["mega"][mk, s].float(), mega[mk].float(), reduction="none"))
            mega_w.append(w_row[mk])
    wmean = lambda ls, ws: (torch.cat(ls) * torch.cat(ws)).sum() / torch.cat(ws).sum() if ls else torch.zeros((), device=ints.device)
    return {"value": value, "action": wmean(act_l, act_w), "target": wmean(tgt_l, tgt_w), "mega": wmean(mega_l, mega_w)}, stats, out


def active_index(ints):
    """(rows, 2) index of the deciding player's Pokémon in slot a/b, -1 if none."""
    pos = ints[:, :6, 8]
    out = np.full((len(ints), 2), -1)
    for s in (0, 1):
        hit = pos == 2 + s
        out[hit.any(1), s] = hit.argmax(1)[hit.any(1)]
    return out


def frequent_table(ints, labels):
    """Counts of (species, move id or -1 for a switch) over labelled training slots."""
    act = active_index(ints)
    keys = []
    for s in (0, 1):
        a = labels[:, 3 * s].astype(np.int64)
        ok = (a >= 0) & (act[:, s] >= 0)
        rows = np.nonzero(ok)[0]
        sp = ints[rows, act[rows, s], 0].astype(np.int64)
        mv = np.where(a[rows] < 4, ints[rows, act[rows, s], 3 + np.minimum(a[rows], 3)], -1).astype(np.int64)
        keys.append(sp * 100000 + mv + 1)
    k, c = np.unique(np.concatenate(keys), return_counts=True)
    return dict(zip(k.tolist(), c.tolist()))


@torch.no_grad()
def evaluate(model, data, rows, d, freq, can_mega_col, loser_weight, winners_only, batch=4096):
    model.eval()
    m = {"positions": 0, "value_bce": 0.0, "value_acc": 0.0, "brier": 0.0, "slots": 0, "exact": 0.0, "action": 0.0, "full": 0.0,
         "random_action": 0.0, "random_full": 0.0, "frequent_action": 0.0, "loss_action": 0.0, "n_loss": 0}
    for i in range(0, len(rows), batch):
        idx = torch.from_numpy(rows[i:i + batch]).to(data.ints.device)
        ints, floats, labels = data.batch(idx)
        l, _, out = losses(model, ints, floats, labels, loser_weight, can_mega_col)
        n = len(idx)
        p = torch.sigmoid(out["value"].float())
        y = (labels[:, 6] > 0).float()
        m["positions"] += n
        m["value_bce"] += float(F.binary_cross_entropy(p, y, reduction="sum"))
        m["value_acc"] += float(((p > 0.5).float() == y).sum())
        m["brier"] += float(((p - y) ** 2).sum())
        m["loss_action"] += float(l["action"]) * n
        m["n_loss"] += n
        np_ints = ints.cpu().numpy()
        legal = out["legal"].cpu().numpy()
        pred = out["action"].argmax(-1).cpu().numpy()
        tgt_pred = out["target"].argmax(-1).cpu().numpy()  # (B, 2, 4)
        lab = labels.cpu().numpy()
        act = out["own_idx"].cpu().numpy()
        exists = out["own_exists"].cpu().numpy()
        for s in (0, 1):
            a, t = lab[:, 3 * s], lab[:, 3 * s + 1]
            ok = (a >= 0) & exists[:, s] & legal[np.arange(n), s, np.maximum(a, 0)]
            if winners_only:
                ok &= lab[:, 6] > 0
            for r in np.nonzero(ok)[0]:
                pr, la = pred[r, s], a[r]
                m["slots"] += 1
                same_kind = (pr >= 4) == (la >= 4)
                m["exact"] += pr == la
                m["action"] += (pr == la) or (pr >= 4 and la >= 4)
                full = pr == la and (la >= 4 or t[r] <= 0 or tgt_pred[r, s, la] == t[r])
                m["full"] += full
                lg = np.nonzero(legal[r, s])[0]
                m["random_action"] += ((lg == la) | ((lg >= 4) & (la >= 4))).sum() / len(lg)
                m["random_full"] += 1 / len(lg) * (1 if (la >= 4 or t[r] <= 0) else 1 / 3)
                # Most frequent: the legal option this species picks most in training (any switch = one option).
                sp = int(np_ints[r, act[r, s], 0])
                def score(o):
                    mid = -1 if o >= 4 else int(np_ints[r, act[r, s], 3 + o])
                    return freq.get(sp * 100000 + mid + 1, 0)
                best = max(lg, key=score)
                m["frequent_action"] += (best == la) or (best >= 4 and la >= 4)
                del same_kind
    model.train()
    P, S = max(1, m["positions"]), max(1, m["slots"])
    return {
        "positions": m["positions"], "choices": m["slots"],
        "value_bce": m["value_bce"] / P, "value_accuracy": m["value_acc"] / P, "value_brier": m["brier"] / P,
        "action_loss": m["loss_action"] / max(1, m["n_loss"]),
        "action": m["action"] / S, "exact": m["exact"] / S, "full": m["full"] / S,
        "random_action": m["random_action"] / S, "random_full": m["random_full"] / S, "frequent_action": m["frequent_action"] / S,
    }


def epoch_rows(base_rows, games, repeat, k, rng):
    """At most k x repeat random positions from each game (base_rows: unique training rows)."""
    r = rng.random(len(base_rows))
    order = np.lexsort((r, games[base_rows]))
    gs = games[base_rows][order]
    start = np.r_[0, np.flatnonzero(gs[1:] != gs[:-1]) + 1]
    rank = np.arange(len(gs)) - np.repeat(start, np.diff(np.r_[start, len(gs)]))
    rows = base_rows[order]
    return rows[rank < k * repeat[rows]]


def main():
    global SEARCH_WEIGHT, MIX_WEIGHT
    args = parse()
    SEARCH_WEIGHT = args.search_weight
    MIX_WEIGHT = args.mix_weight
    torch.manual_seed(args.seed)
    np.random.seed(args.seed)
    device = ("cuda" if torch.cuda.is_available() else "cpu") if args.device == "auto" else args.device
    d = load_all(args.data)
    if not hasattr(d, "repeat"):
        d.repeat = np.ones(len(d.labels), dtype=np.int64)
    if args.max_rows:
        for k in ("ints", "floats", "labels", "meta", "repeat"):
            setattr(d, k, getattr(d, k)[: args.max_rows])
    props = load_properties(split_repeat(args.data[0])[0])
    layout = d.layout
    can_mega_col = layout["mon_floats"].index("can_mega")

    held = d.meta[:, 4] == 1
    # Validation by game id, not by row index: the same game can appear in two datasets (e.g.
    # data/features and a filtered subset of it), and must land on the same side of the split.
    val_game = np.array([zlib.crc32(str(g).encode()) % 50 == 7 for g in d.games], dtype=bool)
    val = ~held & val_game[d.meta[:, 0]]
    train = ~held & ~val
    if args.min_rating:
        train &= d.meta[:, 3] >= args.min_rating
    train_rows, val_rows, test_rows = (np.nonzero(x)[0] for x in (train, val, held))
    base_train = train_rows
    train_rows = np.repeat(train_rows, d.repeat[train_rows])  # DIR:N oversampling
    if not len(val_rows):  # tiny datasets (--max-rows): validate on a slice of training rows
        val_rows = train_rows[: max(1, len(train_rows) // 20)]
    print(f"{len(d.labels)} positions: {len(train_rows)} train, {len(val_rows)} validation, {len(test_rows)} held out; device {device}")

    data = Data(d, device)
    freq = frequent_table(d.ints[train_rows], d.labels[train_rows])
    if args.init:
        ck = torch.load(args.init, map_location=device, weights_only=False)
        model = Net(layout, props, **ck["config"]).to(device)
        model.load_state_dict(ck["state"])
        print(f"starting from {args.init} (epoch {ck.get('epoch')})")
    else:
        model = Net(layout, props, d=args.d, layers=args.layers, heads=args.heads, dropout=args.dropout, id_dropout=args.id_dropout).to(device)
    if args.freeze_trunk:
        if not args.init:
            raise SystemExit("--freeze-trunk needs --init (a trained model to freeze)")
        for name, p in model.named_parameters():
            p.requires_grad = name.startswith("value_head.")
    trainable = [p for p in model.parameters() if p.requires_grad]
    print(f"model: {sum(p.numel() for p in model.parameters()) / 1e6:.1f}M parameters"
          + (f", training {sum(p.numel() for p in trainable) / 1e3:.0f}K (who-wins head only)" if args.freeze_trunk else ""))
    opt = torch.optim.AdamW(trainable, lr=args.lr, weight_decay=args.weight_decay)
    rng = np.random.default_rng(args.seed)
    games_of_row = d.meta[:, 0]
    if args.positions_per_game:
        train_rows = epoch_rows(base_train, games_of_row, d.repeat, args.positions_per_game, rng)
        print(f"  {args.positions_per_game} positions per game: {len(train_rows)} training positions per epoch")
    steps_per_epoch = max(1, math.ceil(len(train_rows) / args.batch))
    total = steps_per_epoch * args.epochs
    warmup = max(1, total // 50)
    sched = torch.optim.lr_scheduler.LambdaLR(opt, lambda s: min(1, (s + 1) / warmup) * 0.5 * (1 + math.cos(math.pi * min(1, s / total))))
    amp = device == "cuda"
    os.makedirs(args.out, exist_ok=True)
    best, history = float("inf"), []
    started = time.time()
    for epoch in range(1, args.epochs + 1):
        if args.positions_per_game and epoch > 1:
            train_rows = epoch_rows(base_train, games_of_row, d.repeat, args.positions_per_game, rng)
        perm = torch.from_numpy(np.random.permutation(train_rows)).to(device)
        if args.freeze_trunk:
            model.eval()  # frozen trunk: no dropout there
            model.value_head.train()
        sums, masked, labelled = {"value": 0.0, "action": 0.0, "target": 0.0, "mega": 0.0}, 0, 0
        t0 = time.time()
        steps = max(1, math.ceil(len(train_rows) / args.batch))
        for step in range(steps):
            idx = perm[step * args.batch:(step + 1) * args.batch]
            ints, floats, labels = data.batch(idx)
            with torch.autocast(device_type="cuda", dtype=torch.bfloat16, enabled=amp):
                l, st, _ = losses(model, ints, floats, labels, args.loser_weight, can_mega_col)
            loss = l["value"] if args.freeze_trunk else args.value_weight * l["value"] + l["action"] + 0.5 * l["target"] + 0.2 * l["mega"]
            opt.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            opt.step()
            sched.step()
            for k in sums:
                sums[k] += float(l[k].detach())
            masked += st["masked"]
            labelled += st["labelled"]
        v = evaluate(model, data, val_rows, d, freq, can_mega_col, args.loser_weight, winners_only=False)
        score = {"both": v["value_bce"] + v["action_loss"], "action": v["action_loss"], "value": v["value_bce"]}[args.select]
        tr = {k: x / steps for k, x in sums.items()}
        history.append({"epoch": epoch, "train": tr, "validation": v, "seconds": time.time() - t0})
        mark = ""
        if score < best:
            best = score
            save(os.path.join(args.out, "model.pt"), model, {"epoch": epoch, "layout_version": layout["version"], "args": vars(args)})
            mark = "  (best so far, saved)"
        print(f"epoch {epoch}: train value {tr['value']:.3f} action {tr['action']:.3f} | validation value {v['value_bce']:.3f} "
              f"(acc {v['value_accuracy']:.1%}) action {v['action_loss']:.3f} (top-1 {v['exact']:.1%}) "
              f"[{time.time() - t0:.0f} s]{mark}")
        if hasattr(d, "source"):
            per = [f"{os.path.basename(os.path.dirname(os.path.normpath(p))) or p} {value_bce(model, data, val_rows[d.source[val_rows] == i]):.3f}"
                   for i, p in enumerate(d.paths) if (d.source[val_rows] == i).any()]
            print("  validation who-wins loss by dataset: " + ", ".join(per))
        if epoch == 1 and labelled:
            note = "  <- should be near 0: check the featurizer" if masked / labelled > 0.01 else ""
            print(f"  labelled choices the network's legality mask rules out: {masked / labelled:.2%}{note}")

    ck = torch.load(os.path.join(args.out, "model.pt"), map_location=device, weights_only=False)
    model.load_state_dict(ck["state"])
    test_win = evaluate(model, data, test_rows, d, freq, can_mega_col, args.loser_weight, winners_only=True)
    test_all = evaluate(model, data, test_rows, d, freq, can_mega_col, args.loser_weight, winners_only=False)
    print(f"\nheld out ({test_win['positions']} positions, best epoch {ck['epoch']}, {time.time() - started:.0f} s total)")
    print(f"  who wins: accuracy {test_all['value_accuracy']:.1%}, log loss {test_all['value_bce']:.3f}, Brier {test_all['value_brier']:.3f}")
    print(f"  winners' choices ({test_win['choices']}):  {'action':>8} {'full':>8}")
    print(f"    network            {test_win['action']:>8.1%} {test_win['full']:>8.1%}")
    print(f"    most frequent move {test_win['frequent_action']:>8.1%}")
    print(f"    random             {test_win['random_action']:>8.1%} {test_win['random_full']:>8.1%}")
    json.dump({"held_out_winners": test_win, "held_out_all": test_all, "history": history, "args": vars(args)},
              open(os.path.join(args.out, "metrics.json"), "w"), indent=1)
    print(f"saved {os.path.join(args.out, 'model.pt')} and metrics.json")


if __name__ == "__main__":
    main()
