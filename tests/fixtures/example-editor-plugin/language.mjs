export const exampleLanguageDefinition = {
  id: 'demo',
  extensions: ['demo'],
  monarch: {
    tokenizer: {
      root: [[/^#.*$/, 'comment'], [/</, { token: 'delimiter', next: '@metadata' }]],
      metadata: [[/>/, 'delimiter', '@pop'], [/[^>]+/, 'keyword']],
    },
  },
};
