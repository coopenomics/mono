import { defineBuildConfig } from 'unbuild';

export default defineBuildConfig({
  entries: ['src/index'],
  declaration: true,
  clean: true,
  rollup: {
    emitCJS: true,
  },
  externals: ['@coopenomics/i18n', '@wharfkit/antelope', 'canonicalize', 'node:crypto'],
});
