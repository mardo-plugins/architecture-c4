import {deployment} from "./dialects.js";

export function views(model) {
  const choices = [{level: 1, focus: null, name: model.name || "System context"}];
  const parents = new Set(model.elements.map(el => el.parent));
  for (const el of model.elements) {
    if (parents.has(el.id)) choices.push({level: el.kind === "softwareSystem" ? 2 : 3, focus: el.id, name: el.name});
  }
  for (const env of model.environments || []) choices.push({level:4,focus:env.id,name:env.name});
  for (const v of model.authored||[]) choices.push({level:v.level,focus:v.focus,key:v.key,name:v.title||v.key});
  return model.elements.length ? choices : choices.filter(v=>v.level===4);
}

export function project(model, level = 1, focus = null, key = null) {
  if(key) {
    const rule=model.authored.find(v=>v.key===key && v.level===level && v.focus===focus);
    if(!rule)throw Error("Unknown view "+key);
    const base=level===4 ? deployment(model,focus,rule.scope) : project(model,level,level===1?null:focus);
    const members=new Set([focus]);
    if(level===1) for(const e of base.relationships) {
      if(e.source===focus)members.add(e.target);
      if(e.target===focus)members.add(e.source);
    }
    const included=new Set(rule.include), excluded=new Set(rule.exclude);
    const matches=(set,el)=>set.has(el.id)||el.tags?.some(tag=>set.has("element.tag=="+tag));
    // A deployment filter applies downwards. An explicitly included leaf
    // also needs its host chain so the exporter cannot silently reparent it.
    if (level===4) {
      const hidden=new Set(), selected=new Set(), live=new Set();
      for(const el of base.elements) {
        if(hidden.has(el.hostId) || matches(excluded,el)) hidden.add(el.id);
        else if(!included.size || included.has("*") || selected.has(el.hostId) || matches(included,el)) selected.add(el.id);
      }
      for(let i=base.elements.length-1;i>=0;i--) {
        const el=base.elements[i];
        if(selected.has(el.id) || live.has(el.id)) {
          live.add(el.id);
          if(el.hostId) live.add(el.hostId);
        }
      }
      return {...base,name:rule.title||key,elements:base.elements.filter(el=>live.has(el.id)),
        relationships:base.relationships.filter(e=>live.has(e.source)&&live.has(e.target))};
    }
    const elements=base.elements.filter(el=>!matches(excluded,el) &&
      (matches(included,el) || ((!included.size||included.has("*")) && (level!==1 || members.has(el.id)))));
    const live=new Set(elements.map(el=>el.id));
    return {...base,name:rule.title||key,elements,relationships:base.relationships.filter(e=>live.has(e.source)&&live.has(e.target))};
  }
  if(level===4) return deployment(model,focus);
  const ids = new Map(model.elements.map(el => [el.id, el]));
  const boundary = level === 1 ? null : ids.get(focus);
  if (![1, 2, 3].includes(level) || (level !== 1 &&
    (!boundary || boundary.kind !== (level === 2 ? "softwareSystem" : "container")))) {
    throw new Error("Choose a software system for L2 or a container for L3");
  }
  // Walk up to the nearest visible ancestor. L3 keeps sibling containers
  // within the same system, and collapses remote components to their systems.
  const inside = new Set(), visible = new Set(), representative = new Map();
  for (const el of model.elements) {
    if (el.parent === (boundary && boundary.id)) {
      inside.add(el.id);
      visible.add(el.id);
    }
    let at = el;
    while (at.parent !== null && at.parent !== (boundary && boundary.id) &&
      !(level === 3 && at.parent === boundary.parent)) at = ids.get(at.parent);
    if (boundary && (at === boundary || at.id === boundary.parent)) continue;
    representative.set(el.id, at.id);
  }

  const merged = new Map();
  for (const edge of model.relationships) {
    const source = representative.get(edge.source), target = representative.get(edge.target);
    if (!source || !target || (!inside.has(source) && !inside.has(target))) continue;
    if (source === target && (edge.source !== source || edge.target !== target)) continue;
    const key = source + ">" + target;
    if (!merged.has(key)) merged.set(key, {source, target, line: edge.line,
      descriptions: new Set(), technologies: new Set(), count: 0});
    const bucket = merged.get(key);
    if (edge.description) bucket.descriptions.add(edge.description);
    if (edge.technology) bucket.technologies.add(edge.technology);
    bucket.count++;
    visible.add(source);
    visible.add(target);
  }
  const relationships = Array.from(merged.values(), e => ({
    source: e.source, target: e.target, line: e.line, count: e.count,
    description: [...e.descriptions].join(" · "), technology: [...e.technologies].join(" / ")
  }));
  const elements = model.elements.filter(el => visible.has(el.id));
  return {level, boundary, name: boundary ? boundary.name : model.name || "System context",
    elements, relationships, diagnostics: model.diagnostics};
}

// Iterative Kosaraju avoids a dependency on the worker's call-stack depth.
function strongComponents(ids, outgoing, incoming) {
  const seen = new Set(), order = [], groups = [];
  for (const root of ids) {
    if (seen.has(root)) continue;
    seen.add(root);
    const stack = [{id: root, edges: outgoing.get(root).values()}];
    while (stack.length) {
      const node = stack[stack.length - 1];
      const next = node.edges.next();
      if (next.done) {
        order.push(node.id);
        stack.pop();
      } else if (!seen.has(next.value)) {
        seen.add(next.value);
        stack.push({id: next.value, edges: outgoing.get(next.value).values()});
      }
    }
  }
  seen.clear();
  while (order.length) {
    const id = order.pop();
    if (seen.has(id)) continue;
    const stack = [id], group = [];
    seen.add(id);
    while (stack.length) {
      const at = stack.pop();
      group.push(at);
      for (const from of incoming.get(at)) {
        if (seen.has(from)) continue;
        seen.add(from);
        stack.push(from);
      }
    }
    groups.push(group);
  }
  return groups;
}

export function analyze(graph) {
  const ids = graph.elements.map(el => el.id);
  const outgoing = new Map(ids.map(id => [id, new Set()]));
  const incoming = new Map(ids.map(id => [id, new Set()]));
  for (const {source, target} of graph.relationships) {
    outgoing.get(source).add(target);
    incoming.get(target).add(source);
  }
  const groups = strongComponents(ids, outgoing, incoming);
  const cycles = groups.filter(g => g.length > 1 || outgoing.get(g[0]).has(g[0]));
  const cyclic = new Set(cycles.flat());
  const orphans = [], clusters = [], seen = new Set();
  for (const id of ids) {
    if (seen.has(id)) continue;
    const queue = [id];
    seen.add(id);
    for (const at of queue) {
      for (const neighbors of [incoming.get(at), outgoing.get(at)]) {
        for (const neighbor of neighbors) {
          if (seen.has(neighbor)) continue;
          seen.add(neighbor);
          queue.push(neighbor);
        }
      }
    }
    clusters.push(queue);
  }
  const metrics = ids.map(id => {
    const fanIn = incoming.get(id).size, fanOut = outgoing.get(id).size;
    if (!fanIn && !fanOut) orphans.push(id);
    return {id, fanIn, fanOut, instability: fanOut / (fanIn + fanOut || 1),
      cyclic: cyclic.has(id), dependencies: [...outgoing.get(id)]};
  });
  return {metrics, groups, cycles, clusters, orphans};
}
