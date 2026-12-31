import {markdownFences} from "./fences.js";
import {macro} from "./dialects.js";
const kinds = new Map(["person", "softwareSystem", "externalSystem", "container", "component", "database", "queue", "boundary", "group"]
  .map(kind => [kind.toLowerCase(), kind]));
const identifier = /^[A-Za-z0-9_][\w.-]*$/;
const diagnostic = (line, code, message) => ({line, code, message});

// Keep original source line numbers, including intervening Markdown and unrelated fences.
function sources(text, markdown, diagnostics) {
  const lines = text.replace(/^\uFEFF/, "").split(/\r\n?|\n/);
  if (!markdown) return [{lines, offset: 0}];
  const blocks = [];
  for (const {lang, from, to, closed} of markdownFences(text)) {
    if (!/^(c4|structurizr|dsl|plantuml|puml|mermaid)$/.test(lang)) continue;
    const body = lines.slice(from, to);
    if (!closed) diagnostics.push(diagnostic(from, "unclosed-fence", "Close the Markdown code fence"));
    if (closed && /^(mermaid|plantuml|puml)$/.test(lang) &&
        !body.some(x=>/^\s*(?:C4(?:Context|Container|Component|Deployment)|(?:Person|System|Container|Component|Rel)(?:_\w+)?\s*\(|!include.*C4_)/i.test(x))) continue;
    blocks.push({lines:body, offset:from});
  }
  return blocks;
}

// Braces, arrows and comment markers are syntax only outside quoted values.
function* scan(block, emit, issue) {
  let comment = 0;
  for (const [index, original] of block.lines.entries()) {
    if (index && index%128===0) yield;
    const line = index + block.offset + 1;
    const s=comment ? original : macro(original);
    let words = [];
    function flush() {
      if (words.length) emit(words, line);
      words = [];
    }
    let checkpoint = 8192;
    for (let i = 0; i < s.length;) {
      if (i >= checkpoint) { checkpoint = i + 8192; yield; }
      if (comment) {
        const end = s.indexOf("*/", i);
        if (end < 0) break;
        comment = 0;
        i = end + 2;
        continue;
      }
      const c = s[i];
      if (/\s/.test(c)) { i++; continue; }
      if (c === "#" || s.startsWith("//", i)) break;
      if (s.startsWith("/*", i)) { comment = line; i += 2; continue; }
      if ("{};".includes(c)) {
        flush();
        if (c !== ";") emit(c, line);
        i++;
      } else if (c === '"' || c === "'") {
        let value = "";
        i++;
        while (i < s.length && s[i] !== c) {
          if (s[i] === "\\" && i + 1 < s.length) {
            const next = s[++i];
            value += next === "n" ? "\n" : next === "t" ? "\t" :
              next === c || next === "\\" ? next : "\\" + next;
          } else value += s[i];
          i++;
        }
        if (i >= s.length) issue(line, "quote", "Unterminated string");
        if (s!==original && value.includes("&")) {
          value=value.replace(/&quot;/g,'"').replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&amp;/g,"&");
        }
        words.push({value, quoted: true});
        i++;
      } else if (c === "=" || s.startsWith("->", i)) {
        words.push({value: c === "=" ? "=" : "->"});
        i += c === "=" ? 1 : 2;
      } else {
        const start = i++;
        while (i < s.length && !/[\s{};="'#]/.test(s[i]) && !s.startsWith("->", i) &&
          !s.startsWith("//", i) && !s.startsWith("/*", i)) i++;
        words.push({value: s.slice(start, i)});
      }
    }
    flush();
  }
  if (comment) issue(comment, "comment", "Unterminated block comment");
}

const tagSets = new WeakMap();
function addTags(item, fields) {
  if (!fields.length) return;
  let seen = tagSets.get(item);
  if (!seen) tagSets.set(item, seen = new Set(item.tags));
  for (const field of fields) {
    for (const tag of field.split(",").map(x => x.trim())) {
      if (tag && !seen.has(tag)) { item.tags.push(tag); seen.add(tag); }
      if (tag.toLowerCase() === "external") item.external = true;
    }
  }
}

export function parseDSL(text, options) {
  const steps=parseSteps(text,options);
  let step;
  do { step=steps.next(); } while (!step.done);
  return step.value;
}

export function* parseSteps(text, {markdown = false} = {}) {
  let processed=0;
  const model = {name: "", description: "", elements: [], relationships: [], diagnostics: [],
    properties: Object.create(null)};
  model.environments = [];
  model.authored = [];
  let hierarchical = false;
  const environments = new Map(), byId = new Map(), declarations = new Map(), pending = [];
  const issue = (line, code, message) => model.diagnostics.push(diagnostic(line, code, message));
  function declare(id, line) {
    if (declarations.has(id)) {
      issue(line, "duplicate", `Duplicate identifier ${id} (first on line ${declarations.get(id)})`);
      return false;
    }
    declarations.set(id, line);
    return true;
  }
  const blocks = sources(text, markdown, model.diagnostics);
  if (!blocks.length) issue(1, "no-model", "Add a c4 or structurizr code fence");

  for (const block of blocks) {
    const stack = [{kind: "root", item: model}];
    const flat = block.lines.some(x => /^\s*(?:C4\w+|@startuml|(?:Container|Component)(?:Db|Queue)?(?:_Ext)?\s*\()/i.test(x));
    let next = null;
    const open = (kind, item, line) => { next = {kind, item, line}; };
    yield* scan(block, (tokens, line) => {
      const context = stack[stack.length - 1];
      if (tokens === "{") {
        if (!next && context.kind !== "skip") issue(line, "open", "Unexpected opening brace");
        stack.push(next || {kind: "skip", line});
        next = null;
        return;
      }
      next = null;
      if (tokens === "}") {
        if (stack.length > 1) stack.pop();
        else issue(line, "close", "Unexpected closing brace");
        return;
      }
      if (context.kind === "skip") return;
      const owner = context.item;
      const values = tokens.map(t => t.value);
      const assigned = tokens.length > 1 && !tokens[1].quoted && values[1] === "=";
      const arrow = tokens.findIndex(t => !t.quoted && t.value === "->");
      // The left side of an assignment or arrow can itself be a keyword.
      const keyword = assigned || arrow !== -1 ? "" : values[0].toLowerCase();
      if (context.kind === "properties" || (!tokens[0].quoted && keyword === "property")) {
        const [key, ...rest] = context.kind === "properties" ? values : values.slice(1);
        if (rest[0] === "=" && rest.length > 1) rest.shift();
        if (!key || !rest.length) issue(line, "property", "Expected a property key and value");
        else owner.properties[key] = rest.join(" ");
        return;
      }
      if (context.kind === "views") {
        const level=["","systemcontext","container","component","deployment"].indexOf(keyword);
        const scope=values[1], focus=level===4?values[2]:scope;
        const key=values[level===4?3:2] || (level===4 && scope!=="*" && focus ? scope+"-"+focus : "");
        if(level>0 && key) {
          const view={level,focus,scope,key,line,include:[],exclude:[]};
          model.authored.push(view);
          open("view",view,line);
        } else open("skip",null,line);
        return;
      }
      if (context.kind === "view") {
        if (keyword==="include" || keyword==="exclude") owner[keyword].push(...values.slice(1));
        else if (keyword==="title") owner.title=values.slice(1).join(" ");
        else open("skip",null,line);
        return;
      }
      if (flat && keyword==="title") { model.name=values.slice(1).join(" ");return; }
      if (keyword === "!identifiers") { hierarchical = values[1] === "hierarchical"; return; }
      const start = assigned ? 2 : 0;
      const word = (values[start] || "").toLowerCase();
      const env = context.env;
      if (arrow === -1 && word === "deploymentenvironment") {
        const name = values[start+1], id = assigned ? values[0] : name;
        if (!name || environments.has(id)) return issue(line,"environment","Missing or duplicate environment");
        const group = {name,id,nodes:[],edges:[],ids:new Set(),groups:new Set(),properties:Object.create(null)};
        model.environments.push(group);
        environments.set(group.id, group);
        next = {kind:"environment",item:group,env:group,line};
        return;
      }
      if (env && arrow===-1 && word==="deploymentgroup") {
        if (context.kind==="node") {
          owner.groups=values.slice(start+1).join(",").split(",").map(s=>s.trim()).filter(Boolean);
        } else if (!assigned || env.groups.has(values[0])) {
          issue(line,"deployment","Give each deployment group a unique identifier");
        } else env.groups.add(values[0]);
        return;
      }
      if (arrow === -1 && (["deploymentnode","infrastructurenode","containerinstance","softwaresysteminstance","instanceof"].includes(word)
          || (env && flat && ["container","softwaresystem","component"].includes(word)))) {
        let group = env;
        if (!group && flat) {
          group = environments.get("Deployment");
          if (!group) {
            group = {name:model.name || "Deployment",id:"Deployment",nodes:[],edges:[],ids:new Set(),groups:new Set()};
            model.environments.push(group);
            environments.set(group.id, group);
          }
        }
        if (!group) return issue(line,"environment","Expected deploymentEnvironment");
        const instance = word.endsWith("instance") || word==="instanceof", name = values[start+1];
        const id = assigned ? values[0] : "node_"+line+"_"+group.nodes.length;
        if (!name || group.ids.has(id)) return issue(line,"deployment","Missing name or duplicate node "+id);
        group.ids.add(id);
        const host = context.kind === "node" ? [owner.host,owner.name].filter(Boolean).join(" / ").slice(-256) : "";
        const item = {name,id,line,hostId:context.kind==="node"?owner.id:null,
          kind:word==="deploymentnode" ? "deploymentNode" : word==="container"?"container":word==="softwaresystem"?"softwareSystem":"infrastructureNode",
          parent:null,host,description:instance ? "" : values[start+2] || "",
          technology:instance || word==="softwaresystem" ? "" : values[start+3]||"",tags:[],properties:Object.create(null)};
        if (instance) {
          item.ref=name;
          item.expected=word==="instanceof" ? null : word==="containerinstance"?"container":"softwareSystem";
          if (values[start+2]) item.groups=values[start+2].split(",").map(s=>s.trim()).filter(Boolean);
          addTags(item,values.slice(start+3));
        }
        if (flat && ["container","softwaresystem"].includes(word)) addTags(item,values.slice(start+(word==="container"?4:3)));
        else if (!instance) addTags(item,values.slice(start+4));
        group.nodes.push(item);
        next = {kind:"node",item,env:group,line};
        return;
      }
      if (keyword === "workspace" || keyword === "model") {
        if (keyword === "workspace") {
          model.name = values[1] || model.name;
          model.description = values[2] || model.description;
        }
        open(keyword, model, line);
        return;
      } else if (keyword==="views") {
        open("views",model,line);
        return;
      } else if (keyword === "configuration" || keyword === "documentation") {
        open("skip", null, line);
        return;
      } else if (keyword === "properties") {
        open("properties", owner, line);
        return;
      } else if (keyword === "tags" && owner.tags) {
        addTags(owner, values.slice(1));
        return;
      } else if (["description", "technology", "name"].includes(keyword)) {
        owner[keyword] = values.slice(1).join(" ");
        return;
      }

      if (arrow !== -1) {
        open("skip", null, line);
        const self = context.kind === "element" || context.kind === "node" ? owner.id : null;
        const source = arrow === start ? "this" : values[start], target = values[arrow + 1];
        if (!source || !target || (!self && (source === "this" || target === "this")) ||
            arrow > start + 1 || tokens[arrow + 1].quoted ||
            tokens.slice(arrow + 1).some(t => !t.quoted && t.value === "->")) {
          issue(line, "relationship", "Expected source -> target followed by optional labels");
          return;
        }
        if (assigned && !identifier.test(values[0])) return issue(line, "identifier", "Invalid relationship identifier");
        if (assigned && !declare(values[0], line)) return;
        const edge = {id: assigned ? values[0] : null, source, target, line, description: values[arrow + 2] || "",
          technology: values[arrow + 3] || "", tags: [], properties: Object.create(null)};
        addTags(edge, values.slice(arrow + 4));
        if (env) { if(source==="this")edge.source=self; if(target==="this")edge.target=self; env.edges.push(edge); }
        else pending.push({edge, self, flat});
        open("relationship", edge, line);
        return;
      }
      let kind = kinds.get((values[start] || "").toLowerCase());
      if (!kind) {
        issue(line, "syntax", "Unknown statement " + values[0]);
        open("skip", null, line);
        return;
      }
      let pos = start + 1;
      let id = assigned ? values[0] : null;
      if (!assigned && tokens[pos] && !tokens[pos].quoted && tokens[pos + 1]) id = values[pos++];
      const name = values[pos++] || "";
      if (id === null) id = name.replace(/[^\w.-]+/g, "_") || "item" + line;
      let parent = context.kind === "element" ? owner : null;
      if (kind === "group") { open(context.kind,owner,line); return; }
      if (kind === "boundary") kind = parent ? "container" : "softwareSystem";
      const resource = kind === "database" || kind === "queue" ? kind : "";
      if (resource) kind = parent ? (parent.kind === "container" ? "component" : "container") : "softwareSystem";
      if (flat && !parent && (kind === "container" || kind === "component")) {
        for (const scope of ["softwareSystem", ...(kind === "component"?["container"]:[])]) {
          const key = "_c4_"+scope;
          if (!byId.has(key)) {
            const boundary = {id:key,kind:scope,name:scope==="container"?"Components":"System",parent:parent?.id||null,
              line,description:"",technology:"",properties:Object.create(null),tags:[]};
            if(!declare(key,line))return;
            byId.set(key,boundary);model.elements.push(boundary);
          }
          parent=byId.get(key);
        }
      }
      if (hierarchical && parent) id = parent.id+"."+id;
      const required = kind === "container" ? "softwareSystem" : kind === "component" ? "container" : null;
      open("skip", null, line);
      if (!identifier.test(id) || !name) return issue(line, "identifier", "Expected an identifier and a name");
      if (!declare(id, line)) return;
      if ((parent ? parent.kind : null) !== required) {
        return issue(line, "nesting", required ? `${kind} requires a ${required} parent` : `${kind} must be top-level`);
      }
      const external = kind === "externalSystem";
      if (external) kind = "softwareSystem";
      const description = values[pos++] || "";
      const technology = required || resource ? values[pos++] || "" : "";
      const el = {id, kind, name, description, technology, line, parent: parent ? parent.id : null,
        tags: [], external, properties: Object.create(null)};
      addTags(el, values.slice(pos));
      if (resource) addTags(el,[resource === "database"?"Database":"Queue"]);
      if (external) addTags(el, ["External"]);
      byId.set(id, el);
      model.elements.push(el);
      open("element", el, line);
    }, issue);
    for (const entry of stack.slice(1)) issue(entry.line, "brace", "Unclosed block");
  }

  // Resolve after all blocks so a reference can precede its declaration.
  // A dotted identifier can also spell another element's full path. Record
  // collisions independently of declaration order and flag only affected calls.
  const references = new Map(model.elements.map(el => [el.id, el.id]));
  for (const el of model.elements) {
    if (++processed%512===0) yield;
    let path = el.id;
    for (let parent = byId.get(el.parent); parent; parent = byId.get(parent.parent)) {
      if (!hierarchical) path = parent.id + "." + path;
      if (parent.external) el.external = true;
    }
    if (path !== el.id) references.set(path, references.has(path) ? null : el.id);
  }
  for (const env of model.environments) {
    const inherited = new Map();
    for (const node of env.nodes) {
      if (++processed%512===0) yield;
      for (const group of node.groups || []) {
        if (!env.groups.has(group)) issue(node.line,"deployment","Unknown deployment group "+group);
      }
      node.groups=node.groups?.length ? [...new Set(node.groups)] : inherited.get(node.hostId) || [""];
      inherited.set(node.id,node.groups);
      if (!node.ref) continue;
      const id=references.get(node.ref);
      const kind=byId.get(id)?.kind;
      if (node.expected ? kind!==node.expected : !["container","softwareSystem"].includes(kind))
        issue(node.line,"instance","Unknown "+(node.expected||"system or container")+" "+node.ref);
      else node.ref=id;
    }
    for (const e of env.edges) if(!env.ids.has(e.source)||!env.ids.has(e.target))
      issue(e.line,"dangling","Unknown deployment reference "+e.source+" -> "+e.target);
  }
  const environmentNames = new Map(model.environments.map(env=>[env.name,env]));
  for (const view of model.authored) {
    const focus=byId.get(references.get(view.focus));
    if(view.level===4) {
      if (view.scope!=="*" && byId.get(view.scope)?.kind!=="softwareSystem")
        issue(view.line,"view","Unknown deployment scope "+view.scope);
      const env=environments.get(view.focus) || environmentNames.get(view.focus);
      if(env)view.focus=env.id;
      else issue(view.line,"view","Unknown deployment environment "+view.focus);
    } else if (focus?.kind!==(view.level===3?"container":"softwareSystem")) issue(view.line,"view","Unknown view scope "+view.focus);
    else view.focus=focus.id;
  }
  const implicit=model.environments.find(e=>e.id==="Deployment");
  for (const {edge, self,flat} of pending) {
    if (++processed%256===0) yield;
    if(flat && implicit?.ids.has(edge.source) && implicit.ids.has(edge.target)) {
      implicit.edges.push(edge);continue;
    }
    const missing = [], ambiguous = [];
    for (const key of ["source", "target"]) {
      const ref = edge[key];
      let id = ref === "this" ? self : references.get(ref);
      if (hierarchical && self && ref !== "this") {
        for(let scope=byId.get(self);scope;scope=byId.get(scope.parent)){
          const local=scope.id+"."+ref;
          if(byId.has(local)){id=local;break;}
        }
      }
      if (id === null) ambiguous.push(ref);
      else if (id === undefined) missing.push(ref);
      else edge[key] = id;
    }
    if (ambiguous.length) issue(edge.line, "ambiguous", "Ambiguous reference " + ambiguous.join(", "));
    if (missing.length) issue(edge.line, "dangling", "Unknown reference " + missing.join(", "));
    if (!missing.length && !ambiguous.length) model.relationships.push(edge);
  }
  if (!model.elements.length && !model.environments.some(e=>e.nodes.length) && blocks.length) issue(1, "no-model", "No C4 elements found");
  model.diagnostics.sort((a, b) => a.line - b.line);
  return model;
}
