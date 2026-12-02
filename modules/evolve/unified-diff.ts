export interface UnifiedDiffOptions {
  context?: number;
  maxEditLength?: number;
}

type OpKind = "equal" | "delete" | "insert";
interface Op { kind: OpKind; text: string }
type Block =
  | { equal: true; lines: string[]; oldStart: number; newStart: number }
  | { equal: false; del: string[]; add: string[]; oldStart: number; newStart: number };

const SEPARATOR = "===================================================================";

function splitLines(text: string): string[] {
  if (text.length === 0) return [];
  const lines: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      lines.push(text.slice(start, i + 1));
      start = i + 1;
    }
  }
  if (start < text.length) lines.push(text.slice(start));
  return lines;
}

function chooseStep(
  prevDown: number,
  prevRight: number,
  k: number,
  n: number,
  m: number,
): "down" | "right" | "none" {
  const canDown = prevDown >= 0 && prevDown - (k + 1) < m;
  const canRight = prevRight >= 0 && prevRight < n;
  if (!canDown && !canRight) return "none";
  if (!canRight) return "down";
  if (!canDown) return "right";
  return prevRight < prevDown ? "down" : "right";
}

function myersDiff(a: string[], b: string[], maxD: number): Op[] | undefined {
  const n = a.length;
  const m = b.length;
  if (n === 0 && m === 0) return [];
  if (Math.abs(n - m) > maxD) return undefined;
  if (n === 0) return b.map((text) => ({ kind: "insert", text }));
  if (m === 0) return a.map((text) => ({ kind: "delete", text }));

  const limit = Math.min(maxD, n + m);
  const offset = limit;
  const v = new Int32Array(2 * limit + 1);
  v.fill(-1);
  const trace: Int32Array[] = [];
  let found = false;

  for (let d = 0; d <= limit; d++) {
    const snap = new Int32Array(d + 1);
    snap.fill(-1);
    for (let k = -d; k <= d; k += 2) {
      let x: number;
      if (d === 0) {
        x = 0;
      } else {
        const prevDown = k < d ? v[offset + k + 1] : -1;
        const prevRight = k > -d ? v[offset + k - 1] : -1;
        const step = chooseStep(prevDown, prevRight, k, n, m);
        if (step === "none") {
          v[offset + k] = -1;
          continue;
        }
        x = step === "down" ? prevDown : prevRight + 1;
      }
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      snap[(k + d) >> 1] = x;
      if (x === n && y === m) {
        trace.push(snap);
        found = true;
        break;
      }
    }
    if (found) break;
    trace.push(snap);
  }
  if (!found) return undefined;

  const ops: Op[] = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d > 0; d--) {
    const prev = trace[d - 1];
    const k = x - y;
    const prevDown = k < d ? prev[(k + 1 + d - 1) >> 1] : -1;
    const prevRight = k > -d ? prev[(k - 1 + d - 1) >> 1] : -1;
    const step = chooseStep(prevDown, prevRight, k, n, m);
    const goDown = step === "down";
    const prevK = goDown ? k + 1 : k - 1;
    const px = goDown ? prevDown : prevRight;
    const py = px - prevK;
    const snakeStartX = goDown ? px : px + 1;
    const snakeStartY = goDown ? py + 1 : py;
    while (x > snakeStartX && y > snakeStartY) {
      x--;
      y--;
      ops.push({ kind: "equal", text: a[x] });
    }
    ops.push(goDown ? { kind: "insert", text: b[py] } : { kind: "delete", text: a[px] });
    x = px;
    y = py;
  }
  while (x > 0 && y > 0) {
    x--;
    y--;
    ops.push({ kind: "equal", text: a[x] });
  }
  ops.reverse();
  return ops;
}

function toBlocks(ops: Op[]): Block[] {
  const blocks: Block[] = [];
  let oldPos = 0;
  let newPos = 0;
  for (const op of ops) {
    const last = blocks.at(-1);
    if (op.kind === "equal") {
      if (last && last.equal) last.lines.push(op.text);
      else blocks.push({ equal: true, lines: [op.text], oldStart: oldPos, newStart: newPos });
      oldPos++;
      newPos++;
    } else {
      let cur = last && !last.equal ? last : undefined;
      if (!cur) {
        cur = { equal: false, del: [], add: [], oldStart: oldPos, newStart: newPos };
        blocks.push(cur);
      }
      if (op.kind === "delete") {
        cur.del.push(op.text);
        oldPos++;
      } else {
        cur.add.push(op.text);
        newPos++;
      }
    }
  }
  return blocks;
}

function pushFormatted(out: string[], prefix: string, lines: string[]): void {
  for (const line of lines) {
    if (line.endsWith("\n")) {
      out.push(prefix + line.slice(0, -1));
    } else {
      out.push(prefix + line);
      out.push("\\ No newline at end of file");
    }
  }
}

export function createTwoFilesPatch(
  oldFileName: string,
  newFileName: string,
  oldStr: string,
  newStr: string,
  options: UnifiedDiffOptions = {},
): string | undefined {
  const rawCtx = options.context ?? 3;
  const context = Number.isNaN(rawCtx)
    ? 3
    : rawCtx === Infinity
      ? Number.MAX_SAFE_INTEGER
      : Math.max(0, Math.floor(rawCtx));
  const rawMax = options.maxEditLength ?? 4000;
  const maxEditLength = Number.isNaN(rawMax)
    ? 4000
    : rawMax === Infinity
      ? Number.MAX_SAFE_INTEGER
      : Math.max(0, Math.floor(rawMax));

  const oldLines = splitLines(oldStr);
  const newLines = splitLines(newStr);

  let prefix = 0;
  while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix++;
  }

  const midOld = oldLines.slice(prefix, oldLines.length - suffix);
  const midNew = newLines.slice(prefix, newLines.length - suffix);
  const midOps = myersDiff(midOld, midNew, maxEditLength);
  if (midOps === undefined) return undefined;

  const out: string[] = [];
  if (oldFileName === newFileName) out.push(`Index: ${oldFileName}`);
  out.push(SEPARATOR, `--- ${oldFileName}`, `+++ ${newFileName}`);

  if (midOps.length === 0) return out.join("\n") + "\n";

  const fullOps: Op[] = [];
  for (let i = 0; i < prefix; i++) fullOps.push({ kind: "equal", text: oldLines[i] });
  for (const op of midOps) fullOps.push(op);
  for (let i = oldLines.length - suffix; i < oldLines.length; i++) fullOps.push({ kind: "equal", text: oldLines[i] });

  const blocks = toBlocks(fullOps);
  const changes: number[] = [];
  for (let i = 0; i < blocks.length; i++) {
    if (!blocks[i].equal) changes.push(i);
  }
  if (changes.length === 0) return out.join("\n") + "\n";

  const ranges: [number, number][] = [];
  let startIdx = changes[0];
  let endIdx = changes[0];
  for (let i = 1; i < changes.length; i++) {
    const nextIdx = changes[i];
    const gap = blocks[endIdx + 1];
    if (gap && gap.equal && gap.lines.length <= context * 2) {
      endIdx = nextIdx;
    } else {
      ranges.push([startIdx, endIdx]);
      startIdx = nextIdx;
      endIdx = nextIdx;
    }
  }
  ranges.push([startIdx, endIdx]);

  for (const [first, last] of ranges) {
    const prevBlock = first > 0 ? blocks[first - 1] : undefined;
    const nextBlock = last + 1 < blocks.length ? blocks[last + 1] : undefined;
    const lead = prevBlock && prevBlock.equal && context > 0 ? prevBlock.lines.slice(-context) : [];
    const trail = nextBlock && nextBlock.equal && context > 0 ? nextBlock.lines.slice(0, context) : [];

    const o0 = blocks[first].oldStart - lead.length;
    const n0 = blocks[first].newStart - lead.length;
    let oldLen = lead.length + trail.length;
    let newLen = lead.length + trail.length;
    for (let i = first; i <= last; i++) {
      const b = blocks[i];
      if (b.equal) {
        oldLen += b.lines.length;
        newLen += b.lines.length;
      } else {
        oldLen += b.del.length;
        newLen += b.add.length;
      }
    }
    const oldStart = oldLen > 0 ? o0 + 1 : o0;
    const newStart = newLen > 0 ? n0 + 1 : n0;
    out.push(`@@ -${oldStart},${oldLen} +${newStart},${newLen} @@`);
    pushFormatted(out, " ", lead);
    for (let i = first; i <= last; i++) {
      const b = blocks[i];
      if (b.equal) {
        pushFormatted(out, " ", b.lines);
      } else {
        pushFormatted(out, "-", b.del);
        pushFormatted(out, "+", b.add);
      }
    }
    pushFormatted(out, " ", trail);
  }

  return out.join("\n") + "\n";
}
