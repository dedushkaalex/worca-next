import { RuleTester } from "oxlint/plugins-dev"
import { describe, it } from "vitest"

import { paddingAroundMultilineStatements } from "../padding-around-multiline-statements.js"

RuleTester.describe = describe
RuleTester.it = it

new RuleTester().run("padding-around-multiline-statements", paddingAroundMultilineStatements, {
  valid: [
    {
      name: "adjacent single-line statements stay grouped",
      code: "const a = 1\nconst b = 2\nconst c = a + b\n",
    },
    {
      name: "a blank line is already there",
      code: "const a = 1\n\nconst b = {\n  x: 1,\n}\n",
    },
    {
      name: "a larger existing gap is left alone",
      code: "const a = {\n  x: 1,\n}\n\n\nconst b = 2\n",
    },
    {
      name: "imports and exports are oxfmt's business",
      code: 'import { a } from "./a"\nexport const b = {\n  x: a,\n}\nexport const c = 1\n',
    },
    {
      name: "a comment in the gap makes ownership ambiguous",
      code: "const a = {\n  x: 1,\n}\n// which side does this belong to?\nconst b = 2\n",
    },
    {
      name: "a single multiline statement has nothing to separate from",
      code: "const a = {\n  x: 1,\n}\n",
    },
  ],
  invalid: [
    {
      name: "multiline statement followed by a single-line one",
      code: "const a = {\n  x: 1,\n}\nconst b = 2\n",
      output: "const a = {\n  x: 1,\n}\n\nconst b = 2\n",
      errors: [{ messageId: "missingBlankLine" }],
    },
    {
      name: "single-line statement followed by a multiline one",
      code: "const a = 1\nconst b = {\n  x: 1,\n}\n",
      output: "const a = 1\n\nconst b = {\n  x: 1,\n}\n",
      errors: 1,
    },
    {
      name: "indentation of the next statement is preserved",
      code: "const f = () => {\n  const a = 1\n  if (a) {\n    return a\n  }\n  return 0\n}\n",
      output:
        "const f = () => {\n  const a = 1\n\n  if (a) {\n    return a\n  }\n\n  return 0\n}\n",
      errors: 2,
    },
    {
      name: "inside a switch case",
      code: "const f = (n) => {\n  switch (n) {\n    case 1:\n      if (n) {\n        break\n      }\n      return 2\n  }\n}\n",
      output:
        "const f = (n) => {\n  switch (n) {\n    case 1:\n      if (n) {\n        break\n      }\n\n      return 2\n  }\n}\n",
      errors: 1,
    },
    {
      name: "inside a class static block",
      code: "class C {\n  static {\n    const a = {\n      x: 1,\n    }\n    globalThis.a = a\n  }\n}\n",
      output:
        "class C {\n  static {\n    const a = {\n      x: 1,\n    }\n\n    globalThis.a = a\n  }\n}\n",
      errors: 1,
    },
  ],
})
