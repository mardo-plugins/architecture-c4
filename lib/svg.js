import {layout} from "./layout.js";

const entities = {"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;"};
export function xml(value) {
  // XML 1.0 forbids control characters and unpaired UTF-16 surrogates even in references.
  const unsafe = /[\ud800-\udbff][\udc00-\udfff]|[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/g;
  return String(value).replace(unsafe, s=>s.length===2 ? s : "�").replace(/[&<>"']/g,c=>entities[c]);
}

const themes = {
  light: {
    paper: "#f8fafc", ink: "#102239", muted: "#435970", line: "#526a82", rule: "#a6b9c9",
    field: "#eef4fa", person: "#104063", softwareSystem: "#1351a1", container: "#086a77",
    component: "#5443a0", external: "#505e70", accent: "#1561ac"
  },
  dark: {
    paper: "#101822", ink: "#eef6ff", muted: "#bed0e0", line: "#a5c0d5", rule: "#627c94",
    field: "#152436", person: "#174968", softwareSystem: "#184d92", container: "#0b626f",
    component: "#56429c", external: "#44536b", accent: "#86c3ff"
  }
};
const types = {deploymentNode:"Deployment node",infrastructureNode:"Infrastructure",person: "Person", softwareSystem: "Software system", container: "Container", component: "Component"};
const titles = ["", "System context", "Container diagram", "Component diagram","Deployment diagram"];
const units = c => c.codePointAt(0) > 255 ? 2 : "MW@%".includes(c) ? 1.5 : /[A-Z]/.test(c) ? 1.2 : 1;
function wrap(str, limit, max) {
  const lines = [];
  let line = "", length = 0;
  for (const c of str.trim().replace(/\s+/g, " ")) {
    if (length + units(c) > limit) {
      if (lines.length + 1 === max) {
        line = Array.from(line).slice(0, -1).join("") + "…";
        break;
      }
      const space = line.lastIndexOf(" ");
      const split = space > limit / 3 ? space + 1 : line.length;
      lines.push(line.slice(0, split).trim());
      line = line.slice(split);
      length = Array.from(line).reduce((n, ch) => n + units(ch), 0);
    }
    line += c;
    length += units(c);
  }
  if (line.trim()) lines.push(line.trim());
  return lines;
}
function label(x, y, value, size, color, weight = 400, align = "middle", extra = "") {
  return `<text x="${x}" y="${y}" text-anchor="${align}" font-size="${size}" font-weight="${weight}" fill="${color}"${extra}>${xml(value)}</text>`;
}
function box(x, y, w, h, r, fill, extra = "") {
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}"${extra}/>`;
}

function card(n, p) {
  const el = n.element, mid = n.w / 2;
  const fill = p[el.external ? "external" : el.kind] || p.container;
  const kind = el.external && el.kind === "softwareSystem" ? "External system" :
    (el.external ? "External " : "") + (el.tags?.find(t=>/^(database|queue)$/i.test(t)) || types[el.kind]);
  const meta = [el.name, kind, el.technology, el.description,
    ...Object.keys(el.properties).map(key => key + " = " + el.properties[key])].filter(Boolean);
  const names = wrap(el.name, 19, 2), lines = wrap(el.description, 30, 2);
  const tech = wrap(el.technology, 29, 1)[0];
  const bodyHeight = 20 * names.length + (tech ? 18 : 0) + (lines.length ? 7 + lines.length * 16 : 0);
  let y = 37 + Math.max(0, (n.h - 37 - bodyHeight) / 2) + 15;
  const glyph = el.kind === "person"
    ? '<circle cx="23" cy="15" r="5"/><path d="M14 29Q14 21 23 21T32 29Z"/>'
    : el.kind === "component"
      ? '<path d="M18 11h14v16H18zM14 14h8v4h-8zM14 21h8v4h-8z" fill="none" stroke="white" stroke-width="1.5"/>'
      : '<path d="M15 12h17v14H15zM15 16h17" fill="none" stroke="white" stroke-width="1.5"/>';
  const result = [`<g transform="translate(${n.x} ${n.y})"><title>${xml(meta.join(" • "))}</title>`,
    box(0, 0, n.w, n.h, 13, fill, el.external ? ' stroke="#9fb1c2" stroke-dasharray="6 4"' : ""),
    `<g fill="white">${glyph}</g>`,
    label(41, 23, kind.toUpperCase(), 11, "#ffffff", 600, "start", ' letter-spacing="1"'),
    `<path d="M14 36H${n.w - 14}" stroke="white" stroke-opacity=".24"/>`];
  for (const name of names) {
    result.push(label(mid, y, name, 17, "#ffffff", 700));
    y += 20;
  }
  if (tech) {
    result.push(label(mid, y - 1, tech, 12, "#ddf5ff", 600));
    y += 18;
  }
  for (const line of lines) {
    result.push(label(mid, y + 3, line, 12, "#f1f6ff"));
    y += 16;
  }
  return result.join("") + "</g>";
}

export function renderSVG(view, options) {
  const steps = renderSteps(view,options);
  let step;
  do { step=steps.next(); } while (!step.done);
  return step.value;
}

export function* renderSteps(view, {theme = "light"} = {}) {
  const p = theme === "dark" ? themes.dark : themes.light;
  const {width, height, boundary, nodes, edges} = layout(view);
  const body = [], captions = [], key = [];
  const title = titles[view.level], heading = view.name.trim() || title;
  body.push(box(26, 23, 47, 39, 10, p.accent), label(49, 48, view.level===4?"D":"L" + view.level, 16, p.paper, 700),
    label(87, 35, title.toUpperCase(), 11, p.muted, 700, "start", ' letter-spacing="1.6"'),
    label(86, 60, wrap(heading, Math.floor((width - 112) / 15), 1)[0], 21, p.ink, 700, "start"),
    `<path d="M26 77H${width - 26}" stroke="${p.rule}"/>`);
  if (boundary) {
    const {x, y, w, h} = boundary;
    body.push(box(x, y, w, h, 18, p.field, ` stroke="${p.rule}" stroke-width="1.5" stroke-dasharray="7 5"`),
      label(x + 18, y + 26, wrap(types[view.boundary.kind] + "  /  " + view.boundary.name,
        Math.floor((w - 30) / 9), 1)[0], 13, p.muted, 600, "start"));
  }
  if (!nodes.length) body.push(label(width / 2, height / 2 + 42, "No elements in this view", 15, p.muted));
  for (const [i,r] of edges.entries()) {
    if (i && i%128===0) yield;
    const e = r.edge, description = e.description || "Uses", tech = e.technology;
    const text = description + (tech ? " [" + tech + "]" : "");
    const path = r.points.map(pt => pt.join(",")).join(" ");
    // Native macOS SVG previews can omit marker-end. Every route enters the
    // target horizontally, so an explicit triangle works in both previewers.
    const [tip, yEnd] = r.points[r.points.length - 1];
    const base = tip + (r.end === "right" ? 11 : -11);
    body.push(`<polyline points="${path}" stroke="${p.line}" stroke-width="1.7" stroke-linejoin="round" fill="none"><title>${xml(text)}</title></polyline>`,
      `<polygon class="arrow" points="${tip},${yEnd} ${base},${yEnd - 5} ${base},${yEnd + 5}" fill="${p.line}"/>`);
    if (r.inline && wrap(description, 21, 2).length === 1 && wrap(tech, 22, 2).length <= 1) {
      const x = (r.points[0][0] + r.points[r.points.length - 1][0]) / 2;
      captions.push(label(x, r.source - 10, description, 12, p.ink, 600));
      if (tech) captions.push(label(x, r.source + 19, tech, 11, p.muted));
    } else {
      const {x, y} = r.label, number = key.length + 1;
      captions.push(box(x - 17, y - 10, 34, 20, 8, p.paper, ` stroke="${p.line}"`),
        label(x, y + 4, number, 11, p.ink, 700));
      key.push({number, pair: r.a.element.name + " → " + r.b.element.name, text});
    }
  }
  body.push(...captions);
  for (const [i,node] of nodes.entries()) {
    if (i && i%48===0) yield;
    body.push(card(node, p));
  }
  let foot = height;
  if (key.length) {
    body.push(label(26, foot + 17, "RELATIONSHIPS", 11, p.muted, 700, "start", ' letter-spacing="1.6"'));
    foot += 31;
    const cols = Math.min(key.length, 4, Math.max(1, Math.floor((width - 52) / 420)));
    const cell = Math.floor((width - 52) / cols);
    const chars = Math.floor((cell - 65) / 9);
    for (let i = 0; i < key.length; i += cols) {
      body.push(`<path d="M26 ${foot}H${width - 26}" stroke="${p.rule}"/>`);
      if (i && i%96===0) yield;
      let next = foot;
      for (let j = 0; j < cols && i + j < key.length; j++) {
        const item = key[i + j], x = 26 + j * cell;
        let y = foot + 21;
        body.push(label(x + 17, y, item.number, 12, p.accent, 700));
        for (const line of wrap(item.pair, chars, 2)) {
          body.push(label(x + 47, y, line, 13, p.ink, 600, "start"));
          y += 18;
        }
        for (const line of wrap(item.text, chars, Infinity)) {
          body.push(label(x + 47, y, line, 12, p.muted, 400, "start"));
          y += 17;
        }
        next = Math.max(next, y + 6);
      }
      foot = next;
    }
    foot += 14;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" version="1.1" width="${width}" height="${foot}" viewBox="0 0 ${width} ${foot}" font-family="Arial, Helvetica, sans-serif">
<title>${xml(title + " — " + heading)}</title>
<desc>${nodes.length} elements, ${edges.length} directed relationships</desc>
${box(0, 0, width, foot, 0, p.paper)}
${body.join("\n")}
</svg>`;
}
