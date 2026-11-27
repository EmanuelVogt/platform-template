import { baseConfig, escapeHtmlSensitive } from "./bundle.mjs"

const PREVIEW_HEIGHT = 120
const STORIES_GLOBAL = "__DS_STORIES__"
const SB_TEST_STUB = `const noop=new Proxy(function(){},{get:(_,k)=>k==="then"?undefined:noop,apply:()=>noop});
export const fn=(impl)=>impl??(()=>{});
export const expect=noop,userEvent=noop,within=noop,fireEvent=noop,spyOn=noop;
export const waitFor=async(f)=>f();`

// Stories import kit components from shared/ui; in the preview those must
// be the very objects bundle.js already put on window.<Namespace>.
function storyPlugin({ namespace, uiDir, exportsByFile }) {
  return {
    name: "ds-story-globals",
    enforce: "pre",
    async resolveId(source, importer, options) {
      if (source === "storybook/test") return "\0ds:sb-test"
      if (!importer || source.startsWith("\0")) return undefined
      const resolved = await this.resolve(source, importer, {
        ...options,
        skipSelf: true,
      })
      const id = resolved?.id
      if (id && exportsByFile.has(id) && id.startsWith(uiDir)) {
        return `\0ds:ui:${id}`
      }
      return undefined
    },
    load(id) {
      if (id === "\0ds:sb-test") return SB_TEST_STUB
      if (!id.startsWith("\0ds:ui:")) return undefined
      const names = exportsByFile.get(id.slice("\0ds:ui:".length))
      return [
        `const N=window.${namespace}`,
        ...names.map((n) => `export const ${n}=N.${n}`),
      ].join(";")
    },
  }
}

async function compileStories({ vite, app, appConfig, file, plugin }) {
  const config = baseConfig(app, appConfig)
  const result = await vite.build({
    ...config,
    plugins: [...config.plugins, plugin],
    build: {
      write: false,
      minify: true,
      cssCodeSplit: false,
      rolldownOptions: { output: { exports: "named" } },
      lib: {
        entry: file,
        formats: ["iife"],
        name: STORIES_GLOBAL,
        fileName: () => "stories.js",
      },
    },
  })
  const outputs = (Array.isArray(result) ? result : [result]).flatMap(
    (r) => r.output
  )
  return outputs.find((o) => o.type === "chunk").code
}

// Renders each named story the way Storybook would: story render, else
// meta render, else the component with merged args; decorators wrap it.
const RUNTIME = `(function(){
var R=window.React,D=window.ReactDOM,m=window.${STORIES_GLOBAL},meta=m.default||{};
var host=document.getElementById("stories");
Object.keys(m).forEach(function(name){
  if(name==="default"||name==="__esModule")return;
  var story=typeof m[name]==="function"?{render:m[name]}:m[name];
  var args=Object.assign({},meta.args,story.args);
  var ctx={args:args,id:name,name:name,viewMode:"story",globals:{},parameters:Object.assign({},meta.parameters,story.parameters)};
  var render=story.render||meta.render,Component=story.component||meta.component;
  var Inner=function(){return render?render(args,ctx):R.createElement(Component,args)};
  var decorators=[].concat(story.decorators||[],meta.decorators||[]);
  var Story=decorators.reduce(function(S,d){return function(){return d(S,ctx)}},Inner);
  var section=document.createElement("section");
  var label=document.createElement("small");label.textContent=name;
  var mount=document.createElement("div");
  section.appendChild(label);section.appendChild(mount);host.appendChild(section);
  D.createRoot(mount).render(R.createElement(Story));
});
})();`

const CARD_STYLE =
  "section{margin:0 0 24px}small{display:block;margin:0 0 8px;font:12px/1 system-ui;opacity:.6}"

const esc = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;")

// Line 1 is the Design System type's marker: `group="…"` and `height=N`
// attributes, not JSON.
function page({ title, card, body }) {
  const attrs = [
    card.group ? `group="${card.group}"` : "",
    `height=${card.height}`,
  ].filter(Boolean)
  return `<!-- @dsCard ${attrs.join(" ")} -->
<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>${esc(title)}</title>
<style>body{margin:16px}${CARD_STYLE}</style>
</head>
<body>
${body}
</body>
</html>
`
}

// The frame that shows a preview already loaded tokens.css, bundle.css, the
// libraries and bundle.js; a preview that linked them would load none.
export async function buildPreviews({
  vite,
  app,
  appConfig,
  namespace,
  stories,
  uiDir,
  exportsByFile,
}) {
  const plugin = storyPlugin({ namespace, uiDir, exportsByFile })
  const previews = []
  for (const story of stories) {
    const code = await compileStories({
      vite,
      app,
      appConfig,
      file: story.file,
      plugin,
    })
    previews.push(
      {
        rel: `components/${story.name}/preview.html`,
        html: page({
          title: story.name,
          card: { group: "UI", height: PREVIEW_HEIGHT },
          body: [
            '<div id="stories"></div>',
            `<script>${escapeHtmlSensitive(code)}</script>`,
            `<script>${RUNTIME}</script>`,
          ].join("\n"),
        }),
      },
      {
        rel: `components/${story.name}/README.md`,
        html: `# ${story.name}\n\n${story.name} is exposed as \`window.${namespace}.${story.name}\`; its props are \`${story.name}Props\` in \`components/index.d.ts\`.\n\nThe preview renders every story of \`${story.title}\`.\n`,
      }
    )
  }
  return previews
}

const COVER_STYLE = `body{margin:0}
.wrap{position:relative;width:960px;height:288px;background:var(--background,#fff);font-family:system-ui,sans-serif}
.name{position:absolute;left:48px;bottom:48px;max-width:440px;margin:0;font-size:64px;line-height:.95;font-weight:600;color:var(--foreground,#111)}
.tag{position:absolute;left:48px;bottom:24px;margin:0;font-size:13px;color:var(--foreground,#111);opacity:.75}`

// Fixed arrangement of four blocks right of x=480, filled with the first
// color tokens of the kit, as the type's Cover brief asks.
const COVER_BLOCKS = [
  'x="720" y="0" width="240" height="288"',
  'x="496" y="24" width="208" height="168" rx="6"',
  'x="736" y="152" width="160" height="112" rx="6"',
  'x="608" y="208" width="96" height="56" rx="6"',
]

// Static card: no scripts, no assets, so it renders before anything loads.
export function coverPreview({ title, namespace, stories, colors }) {
  const blocks = colors.length
    ? COVER_BLOCKS.map(
        (geometry, i) =>
          `<rect fill="var(--${colors[i % colors.length]})" ${geometry}/>`
      ).join("\n")
    : ""
  const count = `${stories.length} component${stories.length === 1 ? "" : "s"}`
  return {
    rel: "components/Cover/preview.html",
    html: `<!-- @dsCard height=288 -->
<!doctype html>
<html>
<head><meta charset="utf-8"><title>Cover</title>
<style>
${COVER_STYLE}
</style></head>
<body>
<div class="wrap">
<svg width="960" height="288" viewBox="0 0 960 288" aria-hidden="true">
${blocks}
</svg>
<p class="name">${esc(title)}</p>
<p class="tag">${count} on <code>window.${namespace}</code></p>
</div>
</body>
</html>
`,
  }
}
