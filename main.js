import {parseSteps} from "./lib/parser.js";
import {views, project, analyze} from "./lib/graph.js";
import {renderSteps} from "./lib/svg.js";
import {dependencyTableSteps, mermaid, catalog} from "./lib/exports.js";

const names = ["", "System context", "Containers", "Components", "Deployment"];

function findings(model) {
  if (!model.elements.length && model.environments?.length && !model.diagnostics.length) {
    return model.environments.flatMap(env=>findings({elements:env.nodes,relationships:env.edges,diagnostics:[]})
      .map(choice=>({...choice,detail:env.name+" · "+choice.detail})));
  }
  const {metrics, clusters} = analyze(model);
  const choices = model.diagnostics.map(d => ({title: d.message, detail: "Line " + d.line, data: {line: d.line}}));
  const membership = new Map();
  clusters.forEach((group, i) => group.forEach(id => membership.set(id, i + 1)));
  const rows = model.elements.map((el, i) => {
    const m = metrics[i];
    const flag = m.cyclic ? "Cycle · " : !m.fanIn && !m.fanOut ? "Orphan · " : "";
    const group = clusters.length > 1 ? ` · group ${membership.get(el.id)}/${clusters.length}` : "";
    return {title: flag + el.name + " (" + el.id + ")", data: {line: el.line},
      detail: `Line ${el.line} · in ${m.fanIn} · out ${m.fanOut} · I ${m.instability.toFixed(2)}${group}`};
  });
  return choices.concat(rows);
}

export function onLoad({mardo, doc, settings = {}}) {
  let scene = [], sequence = 0, pending = null, origin;
  let cached, task, alarm=0;
  function clear() { sequence++; scene = []; pending = task = origin = cached = null; }
  function live() {
    const meta = info();
    return meta && !meta.capped && meta.focused !== false && meta.window === origin?.window && meta.path === origin?.path;
  }
  const info = () => mardo.editorInfo({editor: doc.id});
  function show(kind, fields, modal = true) {
    const current = info();
    scene = current ? [{id: "c4-" + sequence, kind, at: modal
      ? {window: current.window, place: "modal"} : {window: current.window}, ...fields}] : [];
  }
  function notice(text) { show("text", {text}); }

  async function copy(text, title, turn) {
    const ok = await mardo.clipboard({mode: "write", text});
    if (sequence === turn && live() && doc.version === origin.version) notice(ok ? title + " copied" : "Clipboard write declined");
  }

  function report(error, turn) {
    if (sequence === turn && live() && doc.version === origin.version) notice(error.code === "cap_exceeded" ? "Export exceeds the Mardo size limit" : error.message);
  }

  // Limit work between host alarms. Each step still belongs to the original
  // editor and revision, including the final, potentially async copy.
  async function advance() {
    const {steps, title, turn, parsed} = task;
    if (!live() || origin.version!==doc.version) return clear();
    scene=[];
    try {
      const start=Date.now();
      do {
        const step=steps.next();
        if (step.done) {
          task=null;
          if (parsed) return await parsed(step.value);
          if (title) return await copy(step.value,title,turn);
          show("html",{html:'<div style="max-width:86vw;max-height:78vh;overflow:auto">'+step.value+"</div>"});
          return;
        }
      } while (Date.now()-start<7);
      schedule();
    } catch (err) { if (sequence===turn) task=null; report(err,turn); }
  }
  function schedule() {
    task.id="c4-work-"+(++alarm);
    scene=[{kind:"alarm",id:task.id,at:{scope:"session"},time:Date.now()+1}];
  }
  function run(steps,title,turn,large,parsed) {
    task={steps,title,turn,parsed};
    return large ? schedule() : advance();
  }

  async function command({command, editor}) {
    if (editor && editor !== doc.id) return;
    const turn = ++sequence;
    pending = task = null;
    scene = [];
    try {
      const current = info();
      if (!current || current.capped || current.focused === false) return clear();
      origin = {window:current.window, path:current.path, version:doc.version};
      if (doc.length > 524288) return notice("Open a smaller model or Markdown excerpt (up to 512 Ki UTF-16 units)");
      const version = doc.version;
      if (cached && cached.version===version && cached.path===current.path)
        return present(cached.model,command,turn,version);
      const text=doc.readText({all:true});
      const options={markdown:!/\.(?:dsl|puml|plantuml|mmd)$/i.test(current.path || "")};
      return run(parseSteps(text,options),null,turn,false,model=>{
        cached={version,path:current.path,model};
        return present(model,command,turn,version);
      });
    } catch (err) { report(err, turn); }
  }

  async function present(model,command,turn,version) {
    try {
      if (command === "catalog") return await copy(catalog(model), "Component catalog", turn);
      if (command === "dependencies") return run(dependencyTableSteps(model), "Dependency table", turn, model.elements.length>=512);
      const inspect = command === "inspect" || model.diagnostics.length > 0;
      const choices = inspect ? findings(model) : views(model).map(v => ({
        title: `${v.level===4?"D":"L"+v.level} · ${names[v.level]}`, detail: v.name + (v.focus ? " · " + v.focus : ""),
        data: {level: v.level, focus: v.focus, key:v.key||null}
      }));
      pending = {model, command, version, inspect};
      const count = model.diagnostics.length;
      show("picker", {mode: "filter", placeholder: count ? `Resolve ${count} model issue(s) · jump to line`
        : inspect ? "Coupling by element · jump to line" : "Choose a C4 view", choices}, false);
    } catch (err) { report(err, turn); }
  }

  async function pick({id, data, cancelled}) {
    if (!scene.length || id !== scene[0].id || !pending) return;
    const state = pending, turn = ++sequence;
    pending = null;
    scene = [];
    if (cancelled || !data || !live()) return;
    try {
      if (doc.version !== state.version) return notice("Model changed. Run the command again.");
      if (state.inspect) {
        doc.select({range: doc.lineAt({line: data.line - 1}).range, align: "center"});
        return;
      }
      const view = project(state.model, data.level, data.focus, data.key);
      if (state.command === "view-table") return run(dependencyTableSteps(view), "View dependency table", turn, view.elements.length>=512);
      if (state.command === "mermaid") return await copy(mermaid(view), "Mermaid", turn);
      if (view.elements.length > 400 || view.relationships.length > 1200) {
        return notice("This diagram exceeds 400 cards or 1,200 links. Choose a narrower view.");
      }
      const steps=renderSteps(view,{theme:settings?.theme});
      return run(steps,state.command==="svg"?"SVG":null,turn,view.elements.length>=192 || view.relationships.length>=512);
    } catch (err) { report(err, turn); }
  }

  return {
    on: {command, pick, dismiss({id}) { if (scene[0]?.id === id) clear(); },
      alarm({id}) { if (task && id===task.id) return advance(); },
      settings() { if (task) clear(); },
      editorChanged() { if (origin && !live()) clear(); }},
    onRender() { return scene; },
    onUnload: clear
  };
}
