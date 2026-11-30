// Troca o texto de comentários de TS/JS por espaços, preservando quebras de linha: a
// numeração de linhas e a posição do código não mudam, só o que é comentário some da busca.
// Strings ('', "", ``) são puladas inteiras, então `"https://x"` não vira comentário. Literais
// de regex não são reconhecidos (heurística deliberadamente simples): um `/` ou aspas dentro
// de uma regex pode dessincronizar o scanner até o fim da linha — o custo é um falso
// "afetado", nunca um código real escondido.

const STRIPPABLE = /\.(?:[cm]?[jt]s|[jt]sx)$/

export function isStrippable(file) {
  return STRIPPABLE.test(file)
}

const blank = (text) => text.replace(/[^\n]/g, " ")

export function stripComments(source) {
  let out = ""
  let i = 0
  while (i < source.length) {
    const ch = source[i]
    const next = source[i + 1]
    if (ch === "/" && next === "/") {
      const end = source.indexOf("\n", i)
      const stop = end === -1 ? source.length : end
      out += blank(source.slice(i, stop))
      i = stop
    } else if (ch === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2)
      const stop = end === -1 ? source.length : end + 2
      out += blank(source.slice(i, stop))
      i = stop
    } else if (ch === "'" || ch === '"' || ch === "`") {
      let j = i + 1
      while (j < source.length && source[j] !== ch) {
        if (source[j] === "\\") j++
        // aspas simples/duplas não atravessam linha: string não fechada não engole o arquivo
        else if (ch !== "`" && source[j] === "\n") break
        j++
      }
      out += source.slice(i, j + 1)
      i = j + 1
    } else {
      out += ch
      i++
    }
  }
  return out
}
