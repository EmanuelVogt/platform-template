// Stand-in for an app PostCSS plugin: appends a custom property.
module.exports = {
  plugins: [
    {
      postcssPlugin: "dummy-postcss",
      Once(root, { Declaration, Rule }) {
        const rule = new Rule({ selector: ".postcss-marker" })
        rule.append(new Declaration({ prop: "--postcss-ran", value: "1" }))
        root.append(rule)
      },
    },
  ],
}
