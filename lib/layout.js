import {analyze} from "./graph.js";

const cardWidth = 248;
const margin = 52;

// Contract cycles before ranking. The SCCs from Kosaraju are topologically ordered.
function ranks(view) {
  const local = new Set(view.elements.filter(el => !view.boundary || el.parent === view.boundary.id)
    .map(el => el.id));
  const graph = {
    elements: view.elements.filter(el => local.has(el.id)),
    relationships: view.relationships.filter(e => local.has(e.source) && local.has(e.target))
  };
  const {groups, metrics} = analyze(graph);
  const byId = new Map(metrics.map(row => [row.id, row.dependencies]));
  const rank = new Map();
  let last = 0;
  for (const group of groups) {
    const members = new Set(group);
    let col = 0;
    for (const id of group) col = Math.max(col, rank.get(id) || 0);
    for (const id of group) rank.set(id, col);
    last = Math.max(last, col);
    for (const id of group) {
      for (const next of byId.get(id)) {
        if (!members.has(next)) rank.set(next, Math.max(rank.get(next) || 0, col + 1));
      }
    }
  }
  // Keep very wide layers legible even for a graph consisting entirely of cycles.
  const capacity = Math.max(3, Math.ceil(Math.sqrt(local.size * 1.8)));
  const columns = Array.from({length: last + 1}, () => []);
  const left = [], right = [];
  const callers = new Set(view.relationships.map(e => e.source));
  const callees = new Set(view.relationships.map(e => e.target));
  for (const el of view.elements) {
    if (local.has(el.id)) columns[rank.get(el.id)].push(el);
    else (callers.has(el.id) && (!callees.has(el.id) || el.kind === "person") ? left : right).push(el);
  }
  const layers = [];
  for (const col of columns) {
    for (let i = 0; i < col.length; i += capacity) layers.push(col.slice(i, i + capacity));
  }
  if (!layers.length) layers.push([]);
  if (left.length) layers.unshift(left);
  if (right.length) layers.push(right);
  return {layers, first: left.length ? 1 : 0, last: layers.length - (right.length ? 2 : 1)};
}

export function layout(view) {
  const {layers, first, last} = ranks(view);
  const nodes = [], byId = new Map();
  const rows = Math.max(1, ...layers.map(layer => layer.length));
  layers.forEach((layer, col) => {
    layer.forEach((element, row) => {
      const node = {element, id: element.id, col, row, w: cardWidth, left: [], right: []};
      nodes.push(node);
      byId.set(node.id, node);
    });
  });

  // Private tracks in the gaps between rows and columns keep long paths out of cards.
  const vertical = Array(layers.length + 1).fill(0), horizontal = Array(rows + 1).fill(0);
  const edges = view.relationships.map(edge => {
    const a = byId.get(edge.source), b = byId.get(edge.target);
    const direct = a.row === b.row && Math.abs(a.col - b.col) === 1;
    const right = a.col <= b.col;
    const start = right ? "right" : "left", end = a.col < b.col ? "left" : "right";
    const from = a.col + Number(start === "right"), to = b.col + Number(end === "right");
    const rail = Math.min(a.row, b.row) + 1;
    const route = {edge, a, b, start, end, from, to, direct, rail};
    a[start].push({route, side: "source", order: b.row});
    b[end].push({route, side: "target", order: a.row});
    if (!direct) {
      route.lane = vertical[from]++;
      if (from !== to) {
        route.exit = vertical[to]++;
        route.track = horizontal[rail]++;
      }
    }
    return route;
  });

  const heights = Array(rows).fill(152);
  for (const node of nodes) {
    heights[node.row] = Math.max(heights[node.row], 28 + 26 * Math.max(node.left.length, node.right.length));
  }
  const x = [], y = [], trackX = [], trackY = [];
  let width = 0, height = 92;
  for (let i = 0; i <= layers.length; i++) {
    const outside = i === 0 || i === layers.length;
    trackX[i] = width + (i === 0 ? 12 : margin);
    width += (outside ? margin + 12 : 190) + 10 * vertical[i];
    x[i] = width;
    if (i < layers.length) width += cardWidth;
  }
  for (let i = 0; i < rows; i++) {
    y[i] = height + (i === 0 ? 54 : 36);
    height = y[i] + heights[i] + 36;
    trackY[i + 1] = height;
    height += 10 * horizontal[i + 1];
  }
  for (const node of nodes) {
    node.x = x[node.col];
    node.y = y[node.row];
    node.h = heights[node.row];
    for (const side of [node.left, node.right]) {
      side.sort((p, q) => p.order - q.order);
      side.forEach(({route, side: port}, i) => {
        route[port] = node.y + (node.h - (side.length - 1) * 26) / 2 + 26 * i;
      });
    }
    delete node.left;
    delete node.right;
  }
  for (const r of edges) {
    const left = r.start === "left";
    const ax = r.a.x + (left ? 0 : cardWidth), bx = r.b.x + (r.end === "right" ? cardWidth : 0);
    const ay = r.source, by = r.target;
    const path = [[ax, ay]];
    if (r.direct) {
      path.push([ax + (left ? -40 : 40), ay], [bx + (left ? 40 : -40), by]);
    } else {
      const vx = trackX[r.from] + 10 * r.lane;
      path.push([vx, ay]);
      if (r.from !== r.to) {
        const across = trackY[r.rail] + 10 * r.track;
        const tx = trackX[r.to] + 10 * r.exit;
        path.push([vx, across], [tx, across], [tx, by]);
      } else path.push([vx, by]);
    }
    path.push([bx, by]);
    r.points = path;
    r.label = {x: ax + (left ? -22 : 22), y: ay};
    // Only use an inline caption where the entire gap is free.
    r.inline = r.direct && ay === by && ay === r.a.y + r.a.h / 2 && !vertical[r.from] &&
      r.edge.description.length <= 21 && r.edge.technology.length <= 22;
  }
  const localRows = Math.max(1, ...layers.slice(first, last + 1).map(layer => layer.length));
  const boundary = view.boundary ? {x: x[first] - 45, y: 92,
    w: x[last] + cardWidth - x[first] + 90, h: trackY[localRows] - 92 - 8} : null;
  return {width, height: height + 24, boundary, nodes, edges};
}
