# Designer payload and canvas rules

## Payload to the designer

Dispatch the designer at mid tier. The payload is the DS URL plus the artboards wanted, at most
1 kB:

- the DS URL (from `docs/design/README.md`) and the product name;
- the canvas name, `<product> · <slug>`;
- one line per artboard: the AC id, the screen, the states to show (default, loading, empty,
  error, disabled — only those the AC names);
- the reply asked: the canvas link and the `.dc.html` of each artboard.

Never paste the brief, the code or the token values: the designer reads the DS.

## Canvas rules

- One artboard per acceptance criterion that shows UI; a criterion with no UI has no artboard.
- Name artboards `AC-<nn> · <screen> · <state>`; the closeout checks parity: every AC with UI
  has an artboard, every artboard maps to an AC.
- Overlays are drawn static (open) inside their artboard; the canvas cannot drive a trigger.
- Set type inline on artboard markup: the bundle's CSS reset leaks into artboard elements.
- The canvas mounts components on its own React 18.3.1 (see react-rules.md).
- A canvas that cannot be opened by the worker is read from `.ca-plans/<slug>/design/`.

## Design ref in tasks

A task implementing a screen states `Design ref: <canvas link> · <artboard>` and
`Stories: <ids>`; its done-criteria include the stories. The gate runs the coverage guard
(`pnpm test`) and the artboard-to-story parity check.
