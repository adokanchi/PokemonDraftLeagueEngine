"""Export a trained network to ONNX for the engine (Node, onnxruntime-node).

    python python/export.py models/v1/model.pt data/features/gen9championsvgc2026regmc

Writes next to the checkpoint:
  model.onnx        inputs  ints (batch, 12, 9) int32, floats (batch, F) float32 in [-1, 1]
                    outputs win (batch) P(deciding player wins), action (batch, 2, 10) logits with
                            illegal actions at -1e4, target (batch, 2, 4, 5) logits, mega (batch, 2) logits
  model.json        layout version, sizes and the reference outputs for the first rows of shard 0
                    (`npm run check-net` compares the engine's results with them)
"""
import json
import os
import sys

import numpy as np
import torch

sys.path.insert(0, os.path.dirname(__file__))
from dataset import load as load_dataset  # noqa: E402
from model import load, load_properties  # noqa: E402


class Exported(torch.nn.Module):
    def __init__(self, net):
        super().__init__()
        self.net = net

    def forward(self, ints, floats):
        out = self.net(ints, floats)
        return torch.sigmoid(out["value"]), out["action"], out["target"], out["mega"]


def main():
    ckpt, data = sys.argv[1], sys.argv[2]
    d = load_dataset(data)
    props = load_properties(data)
    net, ck = load(ckpt, d.layout, props)
    net.eval()
    model = Exported(net).eval()
    n = 8
    ints = torch.from_numpy(d.ints[:n].astype(np.int32))
    floats = torch.from_numpy(d.floats[:n].astype(np.float32))
    out_dir = os.path.dirname(ckpt)
    onnx_path = os.path.join(out_dir, "model.onnx")
    batch = torch.export.Dim("batch", min=1, max=4096)
    torch.onnx.export(model, (ints, floats), onnx_path, input_names=["ints", "floats"],
                      output_names=["win", "action", "target", "mega"],
                      dynamic_shapes={"ints": {0: batch}, "floats": {0: batch}}, dynamo=True, external_data=False)
    with torch.no_grad():
        win, action, target, mega = model(ints, floats)
    json.dump({
        "layout_version": d.layout["version"], "epoch": ck.get("epoch"), "config": ck["config"],
        "reference": {"rows": n, "win": win.tolist(), "action": action.tolist(), "mega": mega.tolist()},
    }, open(os.path.join(out_dir, "model.json"), "w"))
    print(f"wrote {onnx_path} ({os.path.getsize(onnx_path) / 1e6:.1f} MB) and model.json")


if __name__ == "__main__":
    main()
