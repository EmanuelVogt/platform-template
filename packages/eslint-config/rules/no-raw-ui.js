import { existsSync, readdirSync } from "node:fs"
import path from "node:path"

const RAW_ELEMENTS = new Set(["button", "input", "select", "textarea"])
const EXEMPT_ATTRIBUTES = new Set(["href", "to"])
const LINK_TARGET_SUFFIX = /Href$/
const NON_COMPONENT_FILE = /\.(stories|test|spec)\.tsx$/
const LITERAL_COLOR =
  /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b|\b(?:rgb|rgba|hsl|hsla)\(/i

function kitHasComponent(kitDir) {
  if (!existsSync(kitDir)) {
    return false
  }
  return readdirSync(kitDir, { recursive: true }).some(
    (file) => file.endsWith(".tsx") && !NON_COMPONENT_FILE.test(file)
  )
}

function isLinkTarget(name) {
  return EXEMPT_ATTRIBUTES.has(name) || LINK_TARGET_SUFFIX.test(name)
}

function propertyKeyName(property) {
  if (property.computed) {
    return undefined
  }
  if (property.key.type === "Identifier") {
    return property.key.name
  }
  return typeof property.key.value === "string" ? property.key.value : undefined
}

function isLinkTargetValue(node) {
  const value = node.type === "TemplateElement" ? node.parent : node
  const owner = value.parent
  return (
    owner?.type === "Property" &&
    owner.value === value &&
    isLinkTarget(propertyKeyName(owner) ?? "")
  )
}

function insideExemptAttribute(node, ancestors) {
  return (
    isLinkTargetValue(node) ||
    ancestors.some(
      (ancestor) =>
        ancestor.type === "JSXAttribute" &&
        ancestor.name.type === "JSXIdentifier" &&
        isLinkTarget(ancestor.name.name)
    )
  )
}

function isModuleSpecifier(node) {
  return (
    node.parent.type === "ImportDeclaration" ||
    node.parent.type === "ExportAllDeclaration" ||
    node.parent.type === "ExportNamedDeclaration"
  )
}

export const noRawUi = {
  meta: {
    type: "problem",
    schema: [
      {
        type: "object",
        properties: { kitDir: { type: "string" } },
        additionalProperties: false,
      },
    ],
    messages: {
      rawElement: "Use the shared/ui kit instead of a raw <{{name}}> element.",
      literalColor:
        "Use a design token instead of the literal color {{value}}.",
    },
  },
  create(context) {
    const kitDir =
      context.options[0]?.kitDir ?? path.join(context.cwd, "src/shared/ui")
    const filename = context.filename.split(path.sep).join("/")

    if (filename.includes("/shared/ui/") || !kitHasComponent(kitDir)) {
      return {}
    }

    function checkColor(node, text) {
      const match = LITERAL_COLOR.exec(text)
      if (!match) {
        return
      }
      if (insideExemptAttribute(node, context.sourceCode.getAncestors(node))) {
        return
      }
      context.report({
        node,
        messageId: "literalColor",
        data: { value: match[0] },
      })
    }

    return {
      JSXOpeningElement(node) {
        if (
          node.name.type === "JSXIdentifier" &&
          RAW_ELEMENTS.has(node.name.name)
        ) {
          context.report({
            node,
            messageId: "rawElement",
            data: { name: node.name.name },
          })
        }
      },
      Literal(node) {
        if (typeof node.value === "string" && !isModuleSpecifier(node)) {
          checkColor(node, node.value)
        }
      },
      TemplateElement(node) {
        checkColor(node, node.value.cooked ?? "")
      },
    }
  },
}
