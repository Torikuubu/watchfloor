/* Domain modules: pure logic shared by the UI, the tests and (from phase 2) the API.
   Everything exported here is also available by name to the legacy scripts in src/js;
   see scripts/build.mjs. */
export * from './format.js';
export * from './validate.js';
export * from './stats.js';
export * from './shifts.js';
export * from './terminal-parse.js';
export * from './relations-graph.js';
export * from './relmap-layout.js';
export * from './relmap-space.js';
export * from './workspace-map.js';
