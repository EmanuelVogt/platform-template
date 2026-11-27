import { baseConfig, escapeHtmlSensitive } from "./bundle.mjs"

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

function page({ title, card, body }) {
  return `<!-- @dsCard ${JSON.stringify(card)} -->
<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>${esc(title)}</title>
<style>body{margin:16px}${CARD_STYLE}</style>
${body.head ?? ""}</head>
<body>
${body.main}
</body>
</html>
`
}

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
  const depth = (title) => "../".repeat(title.split("/").length)
  const previews = []
  for (const story of stories) {
    const code = await compileStories({
      vite,
      app,
      appConfig,
      file: story.file,
      plugin,
    })
    const up = depth(story.title)
    previews.push({
      rel: `${story.title}/preview.html`,
      html: page({
        title: story.title,
        card: { title: story.title, group: story.title.split("/")[0] },
        body: {
          head: `<link rel="stylesheet" href="${up}components/bundle.css">\n`,
          main: [
            '<div id="stories"></div>',
            `<script src="${up}components/lib/react.production.js"></script>`,
            `<script src="${up}components/lib/react-dom.production.js"></script>`,
            `<script src="${up}components/bundle.js"></script>`,
            `<script>${escapeHtmlSensitive(code)}</script>`,
            `<script>${RUNTIME}</script>`,
          ].join("\n"),
        },
      }),
    })
  }
  return previews
}

// Static card: no scripts, no assets, so it renders before anything loads.
export function coverPreview({ title, namespace, stories }) {
  const items = stories.map((s) => `<li>${esc(s.title)}</li>`).join("")
  return {
    rel: "Cover/preview.html",
    html: page({
      title,
      card: { title: "Cover" },
      body: {
        main: `<h1>${esc(title)}</h1>\n<p>Global: <code>window.${namespace}</code></p>\n<ul>${items}</ul>`,
      },
    }),
  }
}
