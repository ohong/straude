import { dirname, resolve, sep } from "node:path";

// Resolve the binding so aliased imports work and unrelated local Buttons are left alone.
function componentName(context, node) {
  if (node.name.type !== "JSXIdentifier" || /^[a-z]/.test(node.name.name)) return;
  for (let scope = context.sourceCode.getScope(node); scope; scope = scope.upper) {
    const binding = scope.set.get(node.name.name);
    if (!binding) continue;
    const definition = binding.defs[0];
    if (definition?.node.type !== "ImportSpecifier") return;

    const path = definition.parent.source.value;
    const name = definition.node.imported.name;
    if (path === `@/components/ui/${name}`) return name;
    if (path.startsWith(".") && resolve(dirname(context.filename), path) === resolve(import.meta.dirname, name)) {
      return name;
    }
    return;
  }
}

function classStrings(node) {
  switch (node?.type) {
    case "Literal":
      return typeof node.value === "string" ? [node.value] : [];
    case "TemplateLiteral":
      // Ignore partial utilities on either side of an interpolation.
      return node.quasis.map(({ value, tail }, index) => {
        const part = index ? value.raw.replace(/^\S+/, "") : value.raw;
        return tail ? part : part.replace(/\S+$/, "");
      });
    case "ConditionalExpression":
      return [...classStrings(node.consequent), ...classStrings(node.alternate)];
    case "LogicalExpression":
      return classStrings(node.right);
    case "CallExpression":
      if (["cn", "clsx", "twMerge"].includes(node.callee.name)) {
        return node.arguments.flatMap(classStrings);
      }
  }
  return [];
}

function utilityName(token) {
  return token.replace(/^(?:[\w-]+:)+/, "").replace(/^!|!$/g, "");
}

function tokenFix(utility, shared) {
  if (/-\[#[\da-f]{3,8}\](?:\/\d+)?$/i.test(utility)) {
    return "Use a semantic color from components/ui/styles.css (for example, bg-accent).";
  }
  if (shared && utility === "rounded-[4px]") return "Use rounded-(--radius-control).";
  if (shared && utility === "text-[10px]") return "Use text-2xs.";

  const spacing = utility.match(/^(-?(?:[mp][xytrblse]?|gap(?:-[xy])?|space-[xy]))-\[(\d*\.?\d+)(rem|px)\]$/);
  if (!spacing) return;
  const [, prefix, value, unit] = spacing;
  const steps = unit === "rem" ? Number(value) * 4 : Number(value) / 4;
  if (Number.isInteger(steps * 2)) return `Use ${prefix}-${steps} from the spacing scale.`;
}

function duplicateControl(tag, classes) {
  if ((tag === "input" || tag === "textarea") &&
      ["w-full", "border", "bg-input", "placeholder:text-muted", "focus:border-accent", "focus:ring-accent/15"]
        .every((utility) => classes.includes(utility))) {
    return tag === "input" ? "Input" : "Textarea";
  }
  if (["button", "a", "Link"].includes(tag) &&
      ["inline-flex", "items-center", "justify-center", "font-semibold", "bg-accent", "text-accent-foreground", "hover:brightness-90", "active:brightness-85"]
        .every((utility) => classes.includes(utility))) {
    return tag === "button" ? "Button" : "buttonStyles";
  }
}

function overridesAppearance(name, token) {
  const utility = utilityName(token);
  if (name === "Skeleton" && utility === "rounded-full") return false;
  if (name === "Avatar" && ["ring-2", "ring-background"].includes(utility)) return false;
  if (/^text-(left|right|center|start|end|balance|pretty|wrap|nowrap)$/.test(utility)) return false;
  return /^(?:bg|text|font|rounded|shadow|border|ring|outline|opacity|brightness|p[xytrblse]?)(?:-|$)/.test(utility);
}

const inlineAppearance = /^(?:background|border|boxShadow|color|font|opacity|outline|padding)(?:[A-Z]|$)/;

export const uiRules = {
  "use-tokens": {
    create(context) {
      const shared = context.filename.startsWith(import.meta.dirname + sep);
      function check(node, classes) {
        for (const token of classes.split(/\s+/)) {
          const fix = tokenFix(utilityName(token), shared);
          if (fix) context.report({ node, message: `Avoid ${token}. ${fix}` });
        }
      }

      return {
        // Shared variant maps and field styles live outside JSX.
        Literal(node) {
          if (shared && typeof node.value === "string") check(node, node.value);
        },
        TemplateElement(node) {
          if (shared) check(node, node.value.raw);
        },
        "JSXAttribute[name.name='className']"(node) {
          if (shared) return;
          for (const classes of classStrings(node.value?.expression ?? node.value)) check(node, classes);
        },
        "JSXAttribute[name.name='style']"(node) {
          const style = node.value?.expression;
          if (style?.type !== "ObjectExpression") return;
          for (const prop of style.properties) {
            if (prop.computed || !/^(?:color|background|backgroundColor|borderColor)$/.test(prop.key?.name ?? prop.key?.value)) continue;
            if (/^#[\da-f]{3,8}$/i.test(prop.value?.value)) {
              context.report({ node: prop, message: "Use a theme utility or CSS variable from components/ui/styles.css for this color." });
            }
          }
        },
      };
    },
  },

  "no-style-overrides": {
    create(context) {
      return {
        JSXOpeningElement(node) {
          const name = componentName(context, node);
          if (!name) return;
          for (const attr of node.attributes) {
            const value = attr.value?.expression ?? attr.value;
            let override;
            if (attr.name?.name === "style" && value?.type === "ObjectExpression") {
              override = value.properties.some((p) => !p.computed && inlineAppearance.test(p.key?.name ?? p.key?.value));
            } else if (attr.name?.name === "className") {
              override = classStrings(value).some((classes) =>
                classes.split(/\s+/).some((token) => overridesAppearance(name, token)),
              );
            }
            if (override) context.report({
              node: attr,
              message: `${name} owns its appearance. Use its documented props or move layout to a wrapper. See components/ui/${name}/${name}.md.`,
            });
          }
        },
      };
    },
  },

  "no-copied-controls": {
    create(context) {
      return {
        "JSXAttribute[name.name='className']"(node) {
          const tag = node.parent.name.name;
          for (const classes of classStrings(node.value?.expression ?? node.value)) {
            const name = duplicateControl(tag, classes.split(/\s+/));
            if (!name) continue;
            const file = name === "buttonStyles" ? "Button" : name;
            context.report({ node, message: `Use ${name} from @/components/ui/${file} to keep shared focus and theme styles.` });
          }
        },
      };
    },
  },
};
