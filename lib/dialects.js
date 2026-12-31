// Translate a single C4 macro per line. Never execute directives or load includes.
function argumentsOf(src) {
  const args = []
  let start = 0, quoted = false, depth = 0
  for (let i=0;i<=src.length;i++) {
    const c=src[i]
    if (quoted && c==='\\') { i++; continue }
    if (c==='"') quoted=!quoted
    if (quoted) continue
    if (c==='(') depth++
    if (c===')') depth--
    if ((c===',' && !depth) || i===src.length) {
      args.push(src.slice(start,i).trim())
      start=i+1
    }
  }
  return args
}
export function macro(line) {
  if (/^\s*(?:@(?:start|end)uml|!include|C4(?:Context|Container|Component|Deployment)|LAYOUT_|SHOW_|HIDE_|')/i.test(line)) return ''
  const m=/^\s*(\w+)\s*\((.*)\)\s*(\{?)/.exec(line)
  if (!m) return line
  const type=m[1].toLowerCase(), args=argumentsOf(m[2])
  const named=Object.create(null)
  for(const a of args) {
    const param=/^\$(\w+)\s*=(.*)/.exec(a)
    if(param) named[param[1].toLowerCase()]=param[2].trimStart()
  }
  const arg=(i,name)=>named[name] || (args[i]?.startsWith('$')?'':args[i]) || '""'
  const id=named.alias || args[0], label=arg(1,'label')
  const rel=/^(bi)?rel(?:_(back|up|down|left|right|u|d|l|r))?$/.exec(type)
  if (rel) {
    let a=named.from||args[0],b=named.to||args[1]
    if(rel[2]==='back') [a,b]=[b,a]
    const suffix=' '+arg(2,'label')+' '+(named.technology||arg(3,'techn'))
    return a+' -> '+b+suffix+(rel[1]?'; '+b+' -> '+a+suffix:'')
  }
  if (/^(system_boundary|container_boundary|boundary|enterprise_boundary)$/.test(type))
    return id+' = '+(type==='container_boundary'?'container':type==='enterprise_boundary'?'group':'boundary')+' '+label+' '+m[3]
  if (/^(deployment_node|node|node_l|node_r)$/.test(type)) return id+' = deploymentNode '+label+' '+arg(3,'descr')+' '+arg(2,'type')+' '+m[3]
  const element=/^(person|system|container|component)(db|queue)?(_ext)?$/.exec(type)
  if(!element) return line
  const kind=element[1]==='system'?'softwareSystem':element[1]
  const nested=kind==='container'||kind==='component'
  const tags=[element[2]==='db'?'Database':element[2]?'Queue':'',element[3]?'External':'',named.tags?.replace(/"/g,'')].filter(Boolean)
  return id+' = '+kind+' '+label+' '+arg(nested?3:2,'descr')+(nested?' '+arg(2,'techn'):'')+' '+JSON.stringify(tags.join(','))+' '+m[3]
}

// Instances remain separate from logical model elements. Replicate calls only
// between instances in the selected environment, with bounded fan-out.
export function deployment(model, focus, scope="*") {
  const env=model.environments.find(e=>e.id===focus) || model.environments.find(e=>e.name===focus)
  if(!env) throw Error('Choose a deployment environment')
  const byRef=new Map(), elements=[], relationships=[]
  const ids=new Map(model.elements.map(el=>[el.id,el]))
  for (const node of env.nodes) {
    const base=ids.get(node.ref)
    if (base && scope!=="*" && (base.parent || base.id)!==scope) continue
    const origin=base || node
    const item={...origin,id:node.id,parent:null,line:node.line,hostId:node.hostId,
      tags:base ? [...base.tags,...node.tags] : node.tags, external:!!(origin.external || node.external),
      localDescription:origin.description,
      description:[node.host,origin.description].filter(Boolean).join(' · ')}
    elements.push(item)
    if (node.ref) {
      if(!byRef.has(node.ref)) byRef.set(node.ref,new Map())
      const groups=byRef.get(node.ref)
      for(const group of node.groups) {
        if(!groups.has(group)) groups.set(group,[])
        groups.get(group).push(node.id)
      }
    }
  }
  // A scoped view keeps the entire chain of hosts of each matching instance.
  // Parents precede their children, so one reverse pass is sufficient.
  let visible=elements
  if (scope !== '*') {
    const keep=new Set()
    for(let i=elements.length-1;i>=0;i--) {
      const el=elements[i]
      if(el.kind==='deploymentNode' && !keep.has(el.id)) continue
      keep.add(el.id)
      if(el.hostId) keep.add(el.hostId)
    }
    visible=elements.filter(el=>keep.has(el.id))
  }
  const live=new Set(visible.map(e=>e.id))
  for(const edge of model.relationships) {
    const sources=byRef.get(edge.source), targets=byRef.get(edge.target)
    if(!sources || !targets)continue
    // An instance can belong to multiple groups. Emit each pair once per call.
    const seen=new Map()
    for(const group of (sources.size<=targets.size?sources:targets).keys()) {
      const from=sources.get(group)
      if(!from) continue
      const to=targets.get(group)
      if(!to) continue
      for(const source of from) {
        if(!seen.has(source)) seen.set(source,new Set())
        const links=seen.get(source)
        for(const target of to) {
          if(links.has(target)) continue
          if(relationships.length>=1200)throw Error('Deployment exceeds 1,200 links. Split the environment.')
          links.add(target)
          relationships.push({...edge,source,target})
        }
      }
    }
  }
  for(const e of env.edges) if(live.has(e.source)&&live.has(e.target)) relationships.push(e)
  return {name:env.name,level:4,boundary:null,elements:visible,relationships,diagnostics:model.diagnostics}
}
