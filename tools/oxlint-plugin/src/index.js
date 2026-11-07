import { definePlugin } from "@oxlint/plugins"

import { paddingAroundMultilineStatements } from "./padding-around-multiline-statements.js"

export default definePlugin({
  meta: { name: "worca" },
  rules: { "padding-around-multiline-statements": paddingAroundMultilineStatements },
})
