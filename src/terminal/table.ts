/** Minimal table renderer for CLI (unicode borders). */

export type TableColumn = { key: string; header: string; maxWidth?: number };

export type RenderTableOptions = {
  columns: TableColumn[];
  rows: Array<Record<string, string>>;
  width?: number;
};

function pad(s: string, n: number, align: "left" | "right" = "left"): string {
  const len = s.length;
  if (len >= n) return align === "right" ? s.slice(-n) : s.slice(0, n);
  const padLen = n - len;
  const padStr = " ".repeat(padLen);
  return align === "right" ? padStr + s : s + padStr;
}

export function renderTable(opts: RenderTableOptions): string {
  const { columns, rows, width: maxWidth } = opts;
  const padding = 1;
  const widths = columns.map((c) => {
    const headerW = c.header.length;
    const cellW = Math.max(
      0,
      ...rows.map((r) => String(r[c.key] ?? "").length),
    );
    let w = Math.max(headerW, cellW) + padding * 2;
    if (c.maxWidth) w = Math.min(w, c.maxWidth);
    return Math.max(3, w);
  });
  const total = widths.reduce((a, b) => a + b, 0) + columns.length + 1;
  const width = Math.max(60, process.stdout?.columns ?? 80) - 1;
  const useWidth = maxWidth ?? width;
  if (total > useWidth && widths.length > 0) {
    const flex = widths.indexOf(Math.max(...widths));
    const shrink = total - useWidth;
    if (flex >= 0 && shrink > 0)
      widths[flex] = Math.max(5, (widths[flex] ?? 0) - shrink);
  }
  const box = {
    tl: "┌",
    tr: "┐",
    bl: "└",
    br: "┘",
    h: "─",
    v: "│",
    t: "┬",
    ml: "├",
    m: "┼",
    mr: "┤",
    b: "┴",
  };
  const hLine = (left: string, mid: string, right: string) =>
    `${left}${widths.map((w) => box.h.repeat(w)).join(mid)}${right}`;
  const contentWidth = (i: number) => Math.max(1, (widths[i] ?? 3) - padding * 2);
  const padCell = (text: string, i: number) => {
    const w = contentWidth(i);
    const t = text.length > w ? text.slice(0, w - 1) + "…" : text;
    return " ".repeat(padding) + pad(t, w, "left") + " ".repeat(padding);
  };
  const lines: string[] = [];
  lines.push(hLine(box.tl, box.t, box.tr));
  lines.push(
    box.v +
      columns.map((c, i) => padCell(c.header, i)).join(box.v) +
      box.v,
  );
  lines.push(hLine(box.ml, box.m, box.mr));
  for (const row of rows) {
    lines.push(
      box.v +
        columns.map((c, i) => padCell(String(row[c.key] ?? ""), i)).join(box.v) +
        box.v,
    );
  }
  lines.push(hLine(box.bl, box.b, box.br));
  return lines.join("\n") + "\n";
}
