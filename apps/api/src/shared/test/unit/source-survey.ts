import { readdirSync, readFileSync } from "node:fs"
import { join, sep } from "node:path"

import ts from "typescript"

export type SourceFile = { rel: string; path: string; content: string }

export type ImportStatement = {
  line: number
  clause: string
  specifier: string
  /** `export … from "x"`: o arquivo re-exporta o alvo em vez de consumi-lo. */
  reexport: boolean
}

export function toPosix(value: string): string {
  return value.split(sep).join("/")
}

export function listDirectories(root: string): string[] {
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
}

export function listFiles(
  root: string,
  matches: (rel: string) => boolean
): string[] {
  return readdirSync(root, { recursive: true, encoding: "utf8" })
    .map(toPosix)
    .filter(matches)
}

export function listFilePaths(
  root: string,
  matches: (rel: string) => boolean
): string[] {
  return listFiles(root, matches).map((rel) => join(root, rel))
}

export function readFiles(
  root: string,
  matches: (rel: string) => boolean
): SourceFile[] {
  return listFiles(root, matches).map((rel) => {
    const path = join(root, rel)
    return { rel, path, content: readFileSync(path, "utf8") }
  })
}

export function endsWith(suffix: string): (rel: string) => boolean {
  return (rel) => rel.endsWith(suffix)
}

export function isProductionSource(rel: string): boolean {
  return (
    rel.endsWith(".ts") &&
    !rel.endsWith(".spec.ts") &&
    !rel.endsWith(".int-spec.ts") &&
    !rel.endsWith(".e2e-spec.ts") &&
    !rel.includes("/testing/")
  )
}

function lineOf(sourceFile: ts.SourceFile, node: ts.Node): number {
  return (
    sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
  )
}

function stringArgument(node: ts.CallExpression): string | null {
  const [argument] = node.arguments
  return argument !== undefined && ts.isStringLiteralLike(argument)
    ? argument.text
    : null
}

/**
 * Toda aresta de módulo de um arquivo, lida da AST do TypeScript: `import` de
 * valor e de tipo, `import "x"` sem binding, `export … from`, `import x =
 * require()`, `import("x")`, `require("x")` e `typeof import("x")`. `clause` é o
 * texto dos bindings (vazio nas formas sem binding). Uma regex sobre o texto
 * perde exatamente as formas que contornam uma guarda de camada.
 */
export function parseImports(content: string): ImportStatement[] {
  const sourceFile = ts.createSourceFile(
    "scan.ts",
    content,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  )
  const statements: ImportStatement[] = []
  const add = (
    node: ts.Node,
    clause: string,
    specifier: string,
    reexport = false
  ): void => {
    statements.push({
      line: lineOf(sourceFile, node),
      clause,
      specifier,
      reexport,
    })
  }
  const visit = (node: ts.Node): void => {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteralLike(node.moduleSpecifier)
    ) {
      add(
        node,
        node.importClause?.getText(sourceFile) ?? "",
        node.moduleSpecifier.text
      )
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteralLike(node.moduleSpecifier)
    ) {
      const named = node.exportClause?.getText(sourceFile) ?? "*"
      add(
        node,
        node.isTypeOnly ? `type ${named}` : named,
        node.moduleSpecifier.text,
        true
      )
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteralLike(node.moduleReference.expression)
    ) {
      add(node, node.name.text, node.moduleReference.expression.text)
    } else if (ts.isCallExpression(node)) {
      const isImportCall = node.expression.kind === ts.SyntaxKind.ImportKeyword
      const isRequire =
        ts.isIdentifier(node.expression) && node.expression.text === "require"
      const specifier = isImportCall || isRequire ? stringArgument(node) : null
      if (specifier !== null) add(node, "", specifier)
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteralLike(node.argument.literal)
    ) {
      add(node, "", node.argument.literal.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return statements.sort((a, b) => a.line - b.line)
}

/**
 * Linha de cada chamada `<receptor>.<method>(…)` — lida da AST, então um
 * comentário ou uma string que cite o método não conta.
 */
export function methodCallLines(content: string, method: string): number[] {
  const sourceFile = ts.createSourceFile(
    "scan.ts",
    content,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  )
  const lines: number[] = []
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === method
    ) {
      lines.push(lineOf(sourceFile, node))
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return lines
}

export type DecoratorCall = {
  name: string
  line: number
  args: readonly ts.Expression[]
  sourceFile: ts.SourceFile
}

/**
 * Cada decorator chamado (`@Nome(args)`) do arquivo, lido da AST: o que está
 * em comentário ou em string não conta, e o decorator na mesma linha de outro
 * (ou num método de uma linha) também aparece.
 */
export function decoratorCalls(content: string): DecoratorCall[] {
  const sourceFile = ts.createSourceFile(
    "scan.ts",
    content,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  )
  const calls: DecoratorCall[] = []
  const visit = (node: ts.Node): void => {
    if (
      ts.isDecorator(node) &&
      ts.isCallExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression)
    ) {
      calls.push({
        name: node.expression.expression.text,
        line: lineOf(sourceFile, node),
        args: node.expression.arguments,
        sourceFile,
      })
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return calls
}
