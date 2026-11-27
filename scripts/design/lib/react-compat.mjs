import { readFileSync } from "node:fs"

// The design canvas mounts components on React 18, so APIs that only exist
// in React 19 would break there even though the app itself runs fine.
const REACT_19_APIS = new Set([
  "use",
  "useActionState",
  "useOptimistic",
  "useFormStatus",
  "useEffectEvent",
  "Activity",
])
const REACT_MODULES = new Set(["react", "react-dom"])

export function detectReact19Apis(ts, file, text = readFileSync(file, "utf8")) {
  const source = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.ES2022,
    true,
    ts.ScriptKind.TSX
  )
  const found = new Set()
  const namespaces = new Set()
  const visit = (node) => {
    if (
      ts.isImportDeclaration(node) &&
      REACT_MODULES.has(node.moduleSpecifier.text)
    ) {
      const bindings = node.importClause?.namedBindings
      if (node.importClause?.name) namespaces.add(node.importClause.name.text)
      if (bindings && ts.isNamespaceImport(bindings)) {
        namespaces.add(bindings.name.text)
      }
      if (bindings && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) {
          const imported = (element.propertyName ?? element.name).text
          if (REACT_19_APIS.has(imported)) found.add(imported)
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  const visitAccess = (node) => {
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      namespaces.has(node.expression.text) &&
      REACT_19_APIS.has(node.name.text)
    ) {
      found.add(node.name.text)
    }
    ts.forEachChild(node, visitAccess)
  }
  visitAccess(source)
  return [...found].sort()
}

export function react19Warnings(ts, files) {
  return files.flatMap((file) =>
    detectReact19Apis(ts, file).map(
      (api) =>
        `${file} uses ${api}, which needs React 19; the design canvas mounts React 18`
    )
  )
}
