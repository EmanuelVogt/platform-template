import { describe, it } from "node:test"

import { RuleTester } from "eslint"
import tseslint from "typescript-eslint"

import { noRawInternalAnchor } from "./no-raw-internal-anchor.js"

RuleTester.describe = describe
RuleTester.it = it

const ruleTester = new RuleTester({
  languageOptions: {
    ecmaVersion: "latest",
    sourceType: "module",
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
})

const tsx = (code) => ({
  code,
  languageOptions: { parser: tseslint.parser },
})

const errors = [{ messageId: "rawInternalAnchor" }]

ruleTester.run("no-raw-internal-anchor", noRawInternalAnchor, {
  valid: [
    `<a href="https://example.com">x</a>`,
    `<a href="//cdn.example.com/x">x</a>`,
    `<a href="mailto:a@example.com">x</a>`,
    `<a href="tel:+5511999999999">x</a>`,
    `<a href="#section">x</a>`,
    `<a href={"#section"}>x</a>`,
    "<a href={`#${id}`}>x</a>",
    "<a href={`mailto:${email}`}>x</a>",
    `<a href={isOpen ? "#open" : "https://example.com"}>x</a>`,
    `<a href={"#" + id}>x</a>`,
    `<a href={"mailto:" + email + "?subject=x"}>x</a>`,
    `<a href={isReady ? "https://example.com" : undefined}>x</a>`,
    `<a href={isReady ? null : "#top"}>x</a>`,
    `<a href={isReady && "https://example.com"}>x</a>`,
    tsx(`<a href={"https://example.com" as string}>x</a>`),
    tsx(`<a href={("#top" satisfies string)!}>x</a>`),
    `<a href={file.url} target="_blank" rel="noreferrer">x</a>`,
    `<a href={file.url} download>x</a>`,
    `<a href="/report.csv" download="report.csv">x</a>`,
    `<a id="top">x</a>`,
    `<a {...props}>x</a>`,
    `<Link to="/users">x</Link>`,
    `<Link href="/users">x</Link>`,
  ],
  invalid: [
    { code: `<a href="/users">x</a>`, errors },
    { code: `<a href="users">x</a>`, errors },
    { code: `<a href={"/users"}>x</a>`, errors },
    { code: "<a href={`/users/${id}`}>x</a>", errors },
    { code: "<a href={`${base}/users`}>x</a>", errors },
    { code: `<a href={href}>x</a>`, errors },
    { code: `<a href={ROUTES.users}>x</a>`, errors },
    { code: `<a href={isOpen ? "#open" : "/users"}>x</a>`, errors },
    { code: `<a href={href ?? "#"}>x</a>`, errors },
    { code: `<a href={"/users/" + id}>x</a>`, errors },
    { code: `<a href={base + "#top"}>x</a>`, errors },
    { code: `<a href={isReady && "/users"}>x</a>`, errors },
    { code: `<a href={isReady ? "/users" : undefined}>x</a>`, errors },
    { ...tsx(`<a href={href as string}>x</a>`), errors },
    { code: `<a href="/users" target="_self">x</a>`, errors },
  ],
})
