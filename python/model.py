"""Policy/value network over the positions written by `npm run featurize` (layout in layout.json).

A position is 12 Pokémon tokens (the deciding player's six, then the opponent's six) plus one field
token. Each Pokémon token adds up embeddings of its ids (species, item, ability, moves, status,
position) and of what those ids *are* (types, base stats, move power, category, priority, target,
flags: properties.json). A transformer mixes the 13 tokens. Heads:

  value     logit of P(deciding player wins), from the field token
  action    per own active slot: 4 move scores + 6 switch scores (team index), illegal ones masked
  target    per own active slot and move: 0 none, 1 foe a, 2 foe b, 3 ally, 4 self
  mega      per own active slot: logit of Mega Evolving with the chosen move

Ids are dropped (zeroed) at random during training, so the network also learns to read a Pokémon
or move from its properties alone (design doc §9: new regulations bring new species).
"""
import json
import math
import os

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

N_ACTIONS = 10  # 4 moves + 6 switches
N_TARGETS = 5


def load_properties(path):
    """Property tables aligned with vocab rows, as float tensors (zeros for unknown/padding)."""
    p = json.load(open(os.path.join(path, "properties.json")))
    sp_rows, mv_rows = p["species"]["rows"], p["moves"]["rows"]
    n_types = len(p["types"])

    sp_types = np.zeros((len(sp_rows), 2), np.int64)
    sp_num = np.zeros((len(sp_rows), 8), np.float32)  # 6 stats, log weight, mega
    for i, r in enumerate(sp_rows):
        if r is None:
            continue
        t1, t2, hp, atk, df, spa, spd, spe, w, mega = r
        sp_types[i] = (t1, t2)
        sp_num[i] = (hp / 150, atk / 150, df / 150, spa / 150, spd / 150, spe / 150, math.log1p(w) / 6, mega)

    n_targets = len(p["moves"]["targets"])
    mv_type = np.zeros(len(mv_rows), np.int64)
    mv_target = np.zeros(len(mv_rows), np.int64)
    n_flags = len(p["moves"]["columns"]) - 7
    mv_num = np.zeros((len(mv_rows), 3 + 4 + n_flags), np.float32)  # category one-hot, power, accuracy, priority, pp, flags
    for i, r in enumerate(mv_rows):
        if r is None:
            continue
        mtype, cat, power, acc, prio, target, pp, *flags = r
        mv_type[i] = mtype
        mv_target[i] = target + 1
        if cat >= 0:
            mv_num[i, cat] = 1
        mv_num[i, 3:7] = (power / 120, acc / 100, prio / 5, pp / 40)
        mv_num[i, 7:] = flags
    t = lambda a: torch.from_numpy(a)
    return dict(sp_types=t(sp_types), sp_num=t(sp_num), mv_type=t(mv_type), mv_target=t(mv_target), mv_num=t(mv_num),
                n_types=n_types, n_targets=n_targets)


class MLP(nn.Sequential):
    def __init__(self, d_in, d_hidden, d_out):
        super().__init__(nn.Linear(d_in, d_hidden), nn.GELU(), nn.Linear(d_hidden, d_out))


class Net(nn.Module):
    def __init__(self, layout, props, d=256, layers=4, heads=8, dropout=0.1, id_dropout=0.1):
        super().__init__()
        self.config = dict(d=d, layers=layers, heads=heads, dropout=dropout, id_dropout=id_dropout)
        v = layout["vocab_sizes"]
        self.n_mon_floats = len(layout["mon_floats"])
        self.tokens = layout["tokens"]
        self.id_dropout = id_dropout
        for k in ("sp_types", "sp_num", "mv_type", "mv_target", "mv_num"):
            self.register_buffer(k, props[k], persistent=False)

        self.species = nn.Embedding(v["species"], d)
        self.items = nn.Embedding(v["items"], d)
        self.abilities = nn.Embedding(v["abilities"], d)
        self.moves = nn.Embedding(v["moves"], d)
        self.types = nn.Embedding(props["n_types"] + 1, d)
        self.move_targets = nn.Embedding(props["n_targets"] + 1, d)
        self.species_num = nn.Linear(props["sp_num"].shape[1], d)
        self.move_num = nn.Linear(props["mv_num"].shape[1], d)
        self.status = nn.Embedding(len(layout["statuses"]), d)
        self.position = nn.Embedding(5, d)
        self.side = nn.Embedding(2, d)
        self.mon_in = nn.Linear(self.n_mon_floats, d)
        self.moves_in = nn.Linear(d, d)
        self.global_in = nn.Linear(len(layout["global_floats"]), d)
        self.field = nn.Parameter(torch.zeros(d))

        layer = nn.TransformerEncoderLayer(d, heads, 4 * d, dropout, batch_first=True, norm_first=True, activation="gelu")
        self.encoder = nn.TransformerEncoder(layer, layers, enable_nested_tensor=False)
        self.norm = nn.LayerNorm(d)

        self.value_head = MLP(d, d, 1)
        self.move_head = MLP(2 * d, d, 1)
        self.switch_head = MLP(2 * d, d, 1)
        self.target_head = MLP(4 * d, d, N_TARGETS)
        self.mega_head = MLP(d, d, 1)

    def _drop(self, ids, emb):
        """Embedding with ids dropped at random (training only): the properties have to carry them."""
        e = emb(ids)
        if self.training and self.id_dropout > 0:
            keep = (torch.rand(ids.shape, device=ids.device) >= self.id_dropout) | (ids <= 2)
            e = e * keep.unsqueeze(-1)
        return e

    def move_vectors(self, ids):
        return (self._drop(ids, self.moves) + self.move_num(self.mv_num[ids]) + self.types(self.mv_type[ids])
                + self.move_targets(self.mv_target[ids]))

    def forward(self, ints, floats):
        """ints: (B, 12, 9) int; floats: (B, 12 * mon floats + global floats) float."""
        B, T = ints.shape[0], self.tokens
        ints = ints.long()
        sp, item, ab, mv, status, pos = ints[..., 0], ints[..., 1], ints[..., 2], ints[..., 3:7], ints[..., 7], ints[..., 8]
        mon_f = floats[:, : T * self.n_mon_floats].view(B, T, self.n_mon_floats)
        glob_f = floats[:, T * self.n_mon_floats:]

        species = (self._drop(sp, self.species) + self.species_num(self.sp_num[sp])
                   + self.types(self.sp_types[sp][..., 0]) + self.types(self.sp_types[sp][..., 1]))
        moves = self.move_vectors(mv)  # (B, 12, 4, d)
        present = (mv > 0).unsqueeze(-1).float()
        move_sum = (moves * present).sum(-2) / present.sum(-2).clamp(min=1)
        side = torch.arange(T, device=ints.device) // 6
        tok = (species + self._drop(item, self.items) + self._drop(ab, self.abilities) + self.moves_in(move_sum)
               + self.status(status) + self.position(pos) + self.side(side).unsqueeze(0) + self.mon_in(mon_f))
        tok = tok * (sp > 0).unsqueeze(-1)  # empty team slots stay empty
        field = self.global_in(glob_f) + self.field
        x = torch.cat([tok, field.unsqueeze(1)], 1)
        pad = torch.cat([sp == 0, torch.zeros(B, 1, dtype=torch.bool, device=ints.device)], 1)
        h = self.norm(self.encoder(x, src_key_padding_mask=pad))
        h_mon, h_field = h[:, :T], h[:, T]

        out = {"value": self.value_head(h_field).squeeze(-1)}

        # Own and foe actives for slots a, b (position 2 and 3).
        own_pos, foe_pos = pos[:, :6], pos[:, 6:]
        def active(posn, base):
            onehot = torch.stack([(posn == 2), (posn == 3)], 1).float()  # (B, 2, 6)
            exists = onehot.sum(-1) > 0
            idx = onehot.argmax(-1) + base  # (B, 2)
            return idx, exists
        own_idx, own_exists = active(own_pos, 0)
        foe_idx, foe_exists = active(foe_pos, 6)
        gather = lambda t, idx: t[torch.arange(B, device=t.device).unsqueeze(1), idx]
        h_act = gather(h_mon, own_idx)  # (B, 2, d)
        h_foe = gather(h_mon, foe_idx) * foe_exists.unsqueeze(-1)
        m_act = gather(moves, own_idx)  # (B, 2, 4, d)
        mv_act = gather(mv, own_idx)  # (B, 2, 4)

        h_rep = h_act.unsqueeze(2)
        move_logits = self.move_head(torch.cat([h_rep.expand(-1, -1, 4, -1), m_act], -1)).squeeze(-1)
        own_h = h_mon[:, :6].unsqueeze(1).expand(-1, 2, -1, -1)
        switch_logits = self.switch_head(torch.cat([h_rep.expand(-1, -1, 6, -1), own_h], -1)).squeeze(-1)
        legal_move = mv_act >= 2
        # Any of ours not on the field or fainted (layout v2: a back Pokémon not seen yet is position 0).
        legal_switch = (((own_pos == 0) | (own_pos == 1)) & (sp[:, :6] > 0)).unsqueeze(1).expand(-1, 2, -1)
        logits = torch.cat([move_logits, switch_logits], -1)
        legal = torch.cat([legal_move, legal_switch], -1) & own_exists.unsqueeze(-1)
        out["action"] = logits.masked_fill(~legal, -1e4)
        out["legal"] = legal
        foes = h_foe.reshape(B, 1, 1, -1).expand(-1, 2, 4, -1)
        out["target"] = self.target_head(torch.cat([h_rep.expand(-1, -1, 4, -1), m_act, foes], -1))  # (B, 2, 4, 5)
        out["mega"] = self.mega_head(h_act).squeeze(-1)
        out["own_exists"] = own_exists
        out["own_idx"] = own_idx
        return out


def save(path, model, extra):
    torch.save({"state": model.state_dict(), "config": model.config, **extra}, path)


def load(path, layout, props, device="cpu"):
    ck = torch.load(path, map_location=device, weights_only=False)
    model = Net(layout, props, **ck["config"]).to(device)
    model.load_state_dict(ck["state"])
    return model, ck
