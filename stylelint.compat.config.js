/** Only the Chromium 68 limits. Also applied to the final bundled CSS. */
export default {
  plugins: ['./scripts/stylelint-no-flex-gap.mjs'],
  rules: {
    'sintonia/no-flex-gap': true,
    'property-disallowed-list': [
      '/^inset/',
      'aspect-ratio',
      'accent-color',
      '/backdrop-filter$/',
      'content-visibility',
      '/^(margin|padding|border)-(inline|block)/',
      '/^scroll-(margin|padding|snap)/',
      'translate',
      'scale',
      'rotate',
    ],
    'declaration-property-value-disallowed-list': {
      '/^overflow/': ['clip', 'anywhere'],
      '/^grid-template/': ['/subgrid/'],
    },
    'function-disallowed-list': [
      'light-dark',
      'clamp',
      'min',
      'max',
      'env',
      'color-mix',
      'oklch',
      'oklab',
      '/conic-gradient$/',
    ],
    'selector-pseudo-class-disallowed-list': ['focus-visible', 'is', 'where', 'has'],
    'selector-not-notation': 'simple',
    'at-rule-disallowed-list': ['layer', 'container', 'property', 'scope', 'starting-style'],
    'unit-disallowed-list': ['d', 's', 'l']
      .flatMap((size) => ['vh', 'vw', 'vi', 'vb', 'vmin', 'vmax'].map((unit) => size + unit))
      .concat('vi', 'vb', 'cqw', 'cqh', 'cqi', 'cqb', 'cqmin', 'cqmax'),
    'media-feature-range-notation': 'prefix',
    'max-nesting-depth': 0,
  },
};
