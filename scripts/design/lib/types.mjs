import path from "node:path"

import { exportsOf } from "./entry.mjs"

// Declarations come from the type checker, one program for every file, so
// the output is a single index.d.ts without `outFile`.
export function buildTypes(ts, program, files) {
  const checker = program.getTypeChecker()
  const flags =
    ts.TypeFormatFlags.NoTruncation |
    ts.TypeFormatFlags.UseFullyQualifiedType |
    ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope |
    ts.TypeFormatFlags.InTypeAlias
  // No enclosing declaration: names print qualified (React.ReactNode), not
  // as whatever local import the kit happened to use.
  const show = (type) => checker.typeToString(type, undefined, flags)
  // Interfaces print as their own name; spell the members out instead.
  const expand = (type, at) => {
    if (
      !(type.flags & ts.TypeFlags.Object) ||
      type.getCallSignatures().length
    ) {
      return show(type)
    }
    const members = checker.getPropertiesOfType(type).map((property) => {
      const optional = Boolean(property.flags & ts.SymbolFlags.Optional)
      const memberType = checker.getTypeOfSymbolAtLocation(property, at)
      const text = show(memberType)
      return `${property.name}${optional ? "?" : ""}: ${optional ? text.replace(/ \| undefined$/, "") : text}`
    })
    return `{ ${members.join("; ")} }`
  }
  const lines = ['import type * as React from "react"', ""]

  for (const file of files) {
    const exported = exportsOf(ts, program, file)
    const names = new Set(exported.map((e) => e.name))
    lines.push(`// ${path.basename(file)}`)
    for (const { name, symbol, isValue } of exported) {
      if (name === "default") continue
      const declaration = symbol.declarations?.[0]
      if (!declaration) continue
      if (!isValue) {
        const type = checker.getDeclaredTypeOfSymbol(symbol)
        lines.push(`export type ${name} = ${expand(type, declaration)}`)
        continue
      }
      const type = checker.getTypeOfSymbolAtLocation(symbol, declaration)
      const [signature] = type.getCallSignatures()
      if (!signature) {
        lines.push(`export declare const ${name}: ${show(type)}`)
        continue
      }
      const propsName = `${name}Props`
      const [param] = signature.getParameters()
      const props = param
        ? show(
            checker.getTypeOfSymbolAtLocation(param, declaration),
            declaration
          )
        : "{}"
      if (!names.has(propsName))
        lines.push(`export type ${propsName} = ${props}`)
      const returns = show(signature.getReturnType())
      lines.push(
        `export declare function ${name}(props: ${propsName}): ${returns}`
      )
    }
    lines.push("")
  }
  return `${lines.join("\n")}`
}
