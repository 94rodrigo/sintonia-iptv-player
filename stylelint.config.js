import compat from './stylelint.compat.config.js';

export default {
  ...compat,
  extends: ['stylelint-config-standard'],
  rules: {
    ...compat.rules,
    // BEM: block__element--modifier.
    'selector-class-pattern': '^[a-z][a-z0-9-]*(__[a-z0-9-]+)?(--[a-z0-9-]+)?$',
    'custom-property-empty-line-before': null,
  },
};
