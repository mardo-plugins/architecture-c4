import {analyze} from "./graph.js";

function quoted(value) {
  const safe = value.replace(/\\/g, "\\\\").replace(/&/g, "&amp;").replace(/"/g, "&quot;")
    .replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\s+/g, " ");
  return '"' + safe + '"';
}

export function mermaid(view) {
  const header = ["", "C4Context", "C4Container", "C4Component","C4Deployment"][view.level];
  const out = [header, "  title " + view.name.replace(/[\r\n<>{};%]/g, " ")];
  const names = {deploymentNode:"Deployment_Node",infrastructureNode:"Node",person: "Person", softwareSystem: "System", container: "Container", component: "Component"};
  const aliases = new Map(view.elements.map((el, i) => [el.id, "e" + (i + 1)]));
  function entry(el, indent) {
    const shape = el.tags?.find(t=>/^(queue|database)$/i.test(t));
    const type = names[el.kind] + (shape ? (/queue/i.test(shape)?"Queue":"Db"):"") + (el.external ? "_Ext" : "");
    const args = [aliases.get(el.id), quoted(el.name)];
    if (el.kind === "container" || el.kind === "component" || el.kind.endsWith("Node")) args.push(quoted(el.technology));
    args.push(quoted(el.localDescription ?? el.description));
    out.push(indent + type + "(" + args.join(", ") + ")" + (el.kind.endsWith("Node")?" {":""));
  }
  if (view.boundary) {
    const type = view.level === 2 ? "System_Boundary" : "Container_Boundary";
    out.push(`  ${type}(scope, ${quoted(view.boundary.name)}) {`);
    for (const el of view.elements) if (el.parent === view.boundary.id) entry(el, "    ");
    out.push("  }");
  }
  if (view.level===4) {
    const children=new Map();
    for(const el of view.elements) {
      const parent=aliases.has(el.hostId)?el.hostId:null;
      if(!children.has(parent))children.set(parent,[]);
      children.get(parent).push(el);
    }
    // Indentation is cosmetic. Bound it so deep chains have linear output size.
    const stack=[{list:children.get(null)||[], index:0, indent:"  "}];
    while (stack.length) {
      const frame=stack[stack.length-1];
      if (frame.index===frame.list.length) {
        stack.pop();
        if (stack.length) out.push(stack[stack.length-1].indent+"}");
        continue;
      }
      const el=frame.list[frame.index++];
      entry(el,frame.indent);
      if (el.kind.endsWith("Node")) stack.push({list:children.get(el.id)||[], index:0,
        indent:frame.indent.length<32 ? frame.indent+"  " : frame.indent});
    }
  } else for (const el of view.elements) if (!view.boundary || el.parent !== view.boundary.id) entry(el, "  ");
  for (const edge of view.relationships) {
    const args = [aliases.get(edge.source), aliases.get(edge.target), quoted(edge.description || "Uses")];
    if (edge.technology) args.push(quoted(edge.technology));
    out.push("  Rel(" + args.join(", ") + ")");
  }
  return out.join("\n") + "\n";
}

function cell(value) {
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/([\\|`*_[\]])/g, "\\$1").replace(/[\r\n]+/g, " ");
}

export function dependencyTable(graph) {
  const steps = dependencyTableSteps(graph);
  let step;
  do { step = steps.next(); } while (!step.done);
  return step.value;
}

export function* dependencyTableSteps(graph) {
  const {metrics, cycles, clusters, orphans} = analyze(graph);
  const title = graph.level ? (graph.level===4?"Deployment":"L" + graph.level) + " · " + graph.name : graph.name;
  const lines = ["# Architecture dependencies" + (title ? " — " + cell(title) : ""), "",
    "| Element | Kind | Fan-in | Fan-out | Instability | Depends on | Flags |",
    "| --- | --- | ---: | ---: | ---: | --- | --- |"];
  for (const [i,row] of metrics.entries()) {
    if (metrics.length>=256 && i%128===0) yield;
    const el = graph.elements[i];
    const flags = [row.cyclic ? "cycle" : "", !row.fanIn && !row.fanOut ? "orphan" : ""].filter(Boolean);
    const fields = [el.id + " · " + el.name, (el.external ? "External " : "") + el.kind,
      row.fanIn, row.fanOut, row.instability.toFixed(3), row.dependencies.join(", ") || "—", flags.join(", ") || "—"];
    lines.push("| " + fields.map(cell).join(" | ") + " |");
  }
  const count = (items, noun) => items.length + " " + noun + (items.length === 1 ? "" : "s");
  lines.push("", [count(cycles, "cyclic group"), count(orphans, "orphan"), count(clusters, "connected group")].join(" · "));
  for (const group of cycles) lines.push("- Cycle group — " + group.map(cell).join(", "));
  if (clusters.length > 1) {
    for (const group of clusters) lines.push("- Disconnected group — " + group.map(cell).join(", "));
  }
  if (graph.relationships.length) {
    lines.push("", "## Relationships", "", "| From | To | Description | Technology |", "| --- | --- | --- | --- |");
    for (const [i,e] of graph.relationships.entries()) {
      if (i && i%128===0) yield;
      lines.push("| " + [e.source, e.target, e.description, e.technology].map(cell).join(" | ") + " |");
    }
  }
  if (graph.diagnostics.length) {
    lines.push("", "## Diagnostics", "");
    for (const d of graph.diagnostics) lines.push(`- Line ${d.line} — ${cell(d.message)}`);
  }
  return lines.join("\n") + "\n";
}

export function catalog(model) {
  const rows = ["# Component catalog", "",
    "| ID | Parent | Kind | Name | Responsibility | Technology | Tags | Properties | Line |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | ---: |"];
  for (const e of model.elements) {
    const props = Object.entries(e.properties).map(([k,v])=>k+" = "+v).join(", ");
    rows.push("| " + [e.id, e.parent || "—", e.kind, e.name, e.description, e.technology, e.tags.join(", "), props, e.line].map(cell).join(" | ") + " |");
  }
  for (const env of model.environments) {
    rows.push("", "## Deployment — "+cell(env.name));
    for (const n of env.nodes) rows.push("- "+[n.host,n.ref||n.name,n.technology].filter(Boolean).map(cell).join(" / "));
  }
  for (const d of model.diagnostics) rows.push("- Line "+d.line+" — "+cell(d.message));
  return rows.join("\n")+"\n";
}
