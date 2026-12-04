/**
 * build-admin-dashboard.mjs: precompile the admin dashboard (/admin, /dashboard).
 *
 * The admin UI is written as plain JSX files that share the global scope (each
 * file registers components on window or as top-level globals). Previously the
 * browser downloaded Babel standalone and compiled every file on each page
 * load, which kept the page blank for ~20 s. This script does that work once:
 *
 *   dist/admin.bundle.js: React + ReactDOM production builds + core UI files
 *   dist/crm.bundle.js:   the large CRM workspace, loaded only when needed
 *
 * Files are concatenated in their original load order and compiled as classic
 * scripts (no module wrapper), so global-scope behaviour is unchanged.
 *
 * Usage: node scripts/build-admin-dashboard.mjs
 * The dev server also calls ensureAdminDashboardBuilt() to rebuild on change.
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { transform } from 'esbuild';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const frontendDir = join(projectRoot, 'admin-dashboard', 'frontend');
const outDir = join(frontendDir, 'dist');

const REACT_UMD = [
  join(projectRoot, 'node_modules', 'react', 'umd', 'react.production.min.js'),
  join(projectRoot, 'node_modules', 'react-dom', 'umd', 'react-dom.production.min.js'),
];

// Order matters: later files use globals defined by earlier ones.
export const ADMIN_BUNDLES = {
  'admin.bundle.js': [
    'components/icons.jsx',
    'components/api.js',
    'components/sidebar.jsx',
    'components/topbar.jsx',
    'components/dashboard.jsx',
    'components/simple-views.jsx',
    'components/tickets.jsx',
    'components/watchdog.jsx',
    'components/service-access.jsx',
    '_legacy-heya-hr/crm-email-action.jsx',
    'tweaks-panel.jsx',
    'app.jsx',
  ],
  'crm.bundle.js': [
    '_legacy-heya-hr/public-bot-workspace.jsx',
    '_legacy-heya-hr/crm-workspace.jsx',
  ],
};

function sourcePaths() {
  return [
    ...REACT_UMD,
    ...Object.values(ADMIN_BUNDLES).flat().map((file) => join(frontendDir, file)),
    fileURLToPath(import.meta.url),
  ];
}

async function compile(files) {
  const source = files
    .map((file) => `// ${file}\n${readFileSync(join(frontendDir, file), 'utf8')}`)
    .join('\n;\n');
  const result = await transform(source, {
    loader: 'jsx',
    jsx: 'transform',
    target: 'es2020',
    // Keep top-level names intact: other bundles and inline handlers rely on
    // the globals each file declares.
    minifyWhitespace: true,
    minifySyntax: true,
    legalComments: 'none',
    sourcefile: 'admin-dashboard.jsx',
  });
  return result.code;
}

export async function buildAdminDashboard({ quiet = false } = {}) {
  const started = Date.now();
  mkdirSync(outDir, { recursive: true });
  const react = REACT_UMD.map((file) => readFileSync(file, 'utf8')).join('\n;\n');

  for (const [name, files] of Object.entries(ADMIN_BUNDLES)) {
    const code = await compile(files);
    const output = name === 'admin.bundle.js' ? `${react}\n;\n${code}` : code;
    writeFileSync(join(outDir, name), output);
    if (!quiet) console.log(`[admin-build] ${name} ${(Buffer.byteLength(output) / 1024).toFixed(0)} kB`);
  }
  if (!quiet) console.log(`[admin-build] done in ${Date.now() - started} ms`);
}

/** Rebuild only when a source file is newer than the bundles (or they are missing). */
export async function ensureAdminDashboardBuilt() {
  const outputs = Object.keys(ADMIN_BUNDLES).map((name) => join(outDir, name));
  const oldestOutput = outputs.every((file) => existsSync(file))
    ? Math.min(...outputs.map((file) => statSync(file).mtimeMs))
    : 0;
  const newestSource = Math.max(...sourcePaths().map((file) => statSync(file).mtimeMs));
  if (newestSource > oldestOutput) {
    await buildAdminDashboard({ quiet: true });
    console.log('[admin-build] admin dashboard bundles rebuilt.');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  buildAdminDashboard().catch((error) => {
    console.error('[admin-build] failed:', error.message);
    process.exit(1);
  });
}
