const LEAVES_THE_ROUTER = /^(?:#|\/\/|[a-z][a-z\d+.-]*:)/i

function findAttribute(node, name) {
  return node.attributes.find(
    (attribute) =>
      attribute.type === "JSXAttribute" && attribute.name.name === name
  )
}

function leavesTheRouter(node) {
  switch (node?.type) {
    case "JSXExpressionContainer":
    case "TSAsExpression":
    case "TSNonNullExpression":
    case "TSSatisfiesExpression":
      return leavesTheRouter(node.expression)
    case "Literal":
      return node.value === null || LEAVES_THE_ROUTER.test(String(node.value))
    case "Identifier":
      return node.name === "undefined"
    case "TemplateLiteral":
      return LEAVES_THE_ROUTER.test(node.quasis[0].value.cooked ?? "")
    case "BinaryExpression":
      return node.operator === "+" && leavesTheRouter(node.left)
    case "LogicalExpression":
      return (
        leavesTheRouter(node.right) &&
        (node.operator === "&&" || leavesTheRouter(node.left))
      )
    case "ConditionalExpression":
      return leavesTheRouter(node.consequent) && leavesTheRouter(node.alternate)
    default:
      return false
  }
}

export const noRawInternalAnchor = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      rawInternalAnchor:
        'A raw <a> reloads the whole document on an internal path: use the router\'s Link (or a shared/ui wrapper around it). An external URL held in a variable needs target="_blank".',
    },
  },
  create(context) {
    return {
      JSXOpeningElement(node) {
        if (node.name.type !== "JSXIdentifier" || node.name.name !== "a") {
          return
        }
        const href = findAttribute(node, "href")
        if (
          !href ||
          findAttribute(node, "download") ||
          findAttribute(node, "target")?.value?.value === "_blank" ||
          leavesTheRouter(href.value)
        ) {
          return
        }
        context.report({ node, messageId: "rawInternalAnchor" })
      },
    }
  },
}
