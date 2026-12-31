# Architecture C4

Explore a Structurizr model in Mardo 1.2.8+. Preview a system, zoom into containers and components, or copy a diagram and dependency report. Everything runs offline in JavaScriptCore.

```sh
mardo plugin install mardo.architecture-c4
```

For an unpublished checkout, run `mardo plugin install ./architecture-c4` from its parent folder. The only permission is `clipboard` for explicit copy commands.

![Checkout container view rendered by Architecture C4](docs/checkout.svg)

## Try it

Save this model in a `.dsl` file or keep the `c4` fence in a `.md` or `.markdown` note. A `structurizr` or `dsl` fence also works. Run **C4 — Preview architecture…** and choose **L2 · Containers**.

```c4
workspace "Checkout" {
  model {
    buyer = person "Buyer" "Places orders"
    shop = softwareSystem "Shop" {
      properties { "owner" "Commerce" }
      api = container "API" "Handles orders" "Kotlin" {
        routes = component "Routes" "Accepts requests" "HTTP"
        repo = component "Repository" "Writes orders" "SQL"
      }
      worker = container "Worker" "Processes receipts" "Go"
    }
    bank = externalSystem "Bank" "Authorises payments"
    buyer -> routes "Orders" "HTTPS"
    routes -> repo "Save" "JDBC"
    repo -> worker "Dispatch" "Queue"
    worker -> bank "Charge" "HTTPS"
    bank -> routes "Confirm" "Webhook"
  }
}
```

## Choose a view

| View | What appears |
| --- | --- |
| L1 · System context | All people and systems. Calls between descendants roll up to system edges. |
| L2 · Containers | All containers of the selected system and collaborators that interact with them. |
| L3 · Components | All components of the selected container, sibling containers and connected people or remote systems. |

Parallel calls in one direction share an arrow and retain distinct labels. Calls hidden inside a collapsed element disappear. Explicit self-loops on visible elements remain. Numbered arrows refer to the relationship key. Set **Diagram theme** to light or dark in Settings → Plugins.

- **Copy SVG…** and **Copy Mermaid…** use the same view picker. The clipboard holds standalone SVG 1.1 or Mermaid C4 source.
- **Inspect model and coupling** lists source diagnostics and direct dependencies. Choose an item to jump to its line.
- **Copy full model dependency table** reports declared edges. **Copy dependency table for a view…** analyzes projected edges, including cycles that only appear after roll-up.

Fan-in (Ca) and fan-out (Ce) count distinct incoming and outgoing peers. Instability is `Ce / (Ca + Ce)`, defined as zero for an orphan. Cycles are strongly connected groups, including self-loops. Disconnected groups ignore edge direction. Containment is separate from calls, so a parent with no direct calls can appear as an orphan in the full model.

## DSL scope

Use globally unique identifiers, quoted labels and one statement per line or separate statements with `;`. Multiple matching fences share a namespace. References can point forward or use a full path such as `shop.api.repo`. A `softwareSystem` with `tags "External"` also represents an external system. Element and relationship blocks accept `properties`, `tags` and `description`. Use `//`, `#` or `/* … */` for comments.

The parser reads the local model subset. It skips configuration blocks and never resolves includes or remote content. Commands accept up to 524,288 UTF-16 code units. SVG views allow 400 cards and 1,200 links. Mardo limits clipboard writes to 4 MiB.

## Deployment and catalog

Add an environment **inside the model** in the checkout example. Keep the existing call from the repository to the worker or add a direct `api -> worker "Dispatch" "HTTPS"` call to see the link between the deployed containers.

```dsl
prod = deploymentEnvironment "Production" {
  deploymentNode "London" "" "VM" {
    web = containerInstance api
    jobs = containerInstance worker
  }
}
```

Pick **D · Deployment** to inspect instances and their host paths. Calls between deployed elements follow the logical model and respect deployment groups. Including an instance keeps its full host chain. Excluding a host hides its subtree. Mermaid export preserves nested hosts, including deployments deeper than 96 levels. `softwareSystemInstance`, `instanceOf`, nested `deploymentNode` and `infrastructureNode` are also supported. **Copy Markdown component catalog** includes ownership, descriptions, technology, tags, properties, lines and deployment inventory.

Use `deployment shop prod "ShopLive" { include * }` in the views block to restrict instances to one system. For independent replicas, declare a group such as `blue = deploymentGroup "Blue"` in the environment. Put `deploymentGroup blue` on a host or use `instanceOf api blue` on an instance. Projected calls stay within a group, even across nested hosts.

Inside a software system, `database` and `queue` are tagged containers. Inside a container they are tagged components. Use `boundary` for a system or container boundary and `!identifiers hierarchical` for repeated child names with qualified references. Named `systemContext`, `container`, `component` and `deployment` views appear alongside the automatic projections. For example, `container shop "Public" { include *; exclude worker }` keeps the API visible. Use simple identifiers with `include` and `exclude`.

For C4 macros, open a `.puml`, `.plantuml` or `.mmd` file or a matching C4 block in a `plantuml`, `puml` or `mermaid` fence. Use one macro per line, such as `ContainerDb(db, "Ledger", "Postgres", "Transactions")` or `Rel(api, db, "Writes", "SQL")`. Common external, database, queue, boundary, directional and bidirectional forms are recognized. Preprocessor code, custom macros, remote includes, advanced view expressions and layout directives are outside the local reader. Layout is automatic.

## Verification

Run from this directory. No dependency installation is needed.

```sh
npm test
node test/bench.mjs
node test/xml.mjs
JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc
"$JSC" test/run.mjs
"$JSC" test/property.test.mjs
"$JSC" test/edge-cases.test.mjs
"$JSC" test/bench.mjs
```

The property suite checks 600 seeded workspaces at all three levels. The XML driver pipes 120 SVGs through `xmllint --noout --nonet`. The benchmark parses 80 elements and 200 relationships, analyzes the model and all three projections, and renders three SVGs.

The edge suite measures 150 elements and 400 directed calls and checks the rendered cards for overlap. Add `--emit-svg` in Node or `-- --emit-svg` in JSC to emit each SVG as a JSON string prefixed with `SVG ` for external XML validation. Under JSC, `test/xml.mjs` also emits this format.


### Replay the editor workflows

Run `npm test` for Node and `npm run test:jsc` for Apple JavaScriptCore on macOS. Both include `test/critic-torture.test.mjs`, which exercises large inputs, Markdown boundaries and stale editor actions and reports the slowest measured callback.

From this plugin directory run `node test/workflow-parity.test.mjs --check-jsc` on macOS. The test drives the host API in memory, then checks Node and Apple JavaScriptCore markup with `xmllint --noout --nonet`. Run the same file directly with Node or `jsc -m` for a single engine. Add `-- --emit-xml` to the JSC invocation to stream the XML for independent validation.

MIT · Copyright (c) 2026 Floof Logic LLC
