import stylelint from 'stylelint';

const ruleName = 'sintonia/no-flex-gap';
const messages = stylelint.utils.ruleMessages(ruleName, {
  rejected: (prop) =>
    `"${prop}" só funciona com "display: grid" no Chromium 68. Declare o grid na mesma regra ou use margin.`,
});

/** Chromium 68 supports gap in grid but silently ignores it in flexbox. */
const rule = (enabled) => (root, result) => {
  if (!enabled) return;
  root.walkDecls(/^(grid-)?(row-|column-)?gap$/i, (decl) => {
    const siblings = decl.parent.nodes.filter((node) => node.type === 'decl');
    const display = siblings.filter((node) => node.prop.toLowerCase() === 'display').pop();
    if (/^(inline-)?grid$/i.test(display?.value ?? '')) return;
    const isMultiColumn = siblings.some((node) => /^column(s|-count|-width)$/i.test(node.prop));
    if (isMultiColumn && decl.prop.toLowerCase() === 'column-gap') return;
    stylelint.utils.report({
      ruleName,
      result,
      node: decl,
      message: messages.rejected(decl.prop),
    });
  });
};
rule.ruleName = ruleName;
rule.messages = messages;

export default stylelint.createPlugin(ruleName, rule);
