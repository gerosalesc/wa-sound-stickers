import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, '..');
const srcDir = join(rootDir, 'src');
const distDir = join(rootDir, 'dist');
const isWatch = process.argv.includes('--watch');

function copyStaticAssets() {
  mkdirSync(distDir, { recursive: true });
  cpSync(join(srcDir, 'manifest.json'), join(distDir, 'manifest.json'));
  cpSync(join(srcDir, '_locales'), join(distDir, '_locales'), { recursive: true });
  cpSync(join(srcDir, 'icons'), join(distDir, 'icons'), { recursive: true });
  cpSync(join(srcDir, 'popup', 'popup.html'), join(distDir, 'popup.html'));
  cpSync(join(srcDir, 'popup', 'popup.css'), join(distDir, 'popup.css'));
}

async function run() {
  if (!isWatch && existsSync(distDir)) {
    rmSync(distDir, { recursive: true, force: true });
  }
  copyStaticAssets();

  const commonOptions = {
    bundle: true,
    minify: !isWatch,
    sourcemap: isWatch ? 'inline' : false,
    target: ['chrome120'],
    legalComments: 'none',
    logLevel: 'info',
  };

  const entryPoints = {
    background: join(srcDir, 'background', 'index.ts'),
    content: join(srcDir, 'content', 'index.ts'),
    'main-bridge': join(srcDir, 'whatsapp', 'main-bridge.ts'),
    popup: join(srcDir, 'popup', 'index.ts'),
  };

  if (isWatch) {
    const contexts = await Promise.all(
      Object.entries(entryPoints).map(([outName, entry]) =>
        esbuild.context({
          ...commonOptions,
          entryPoints: [entry],
          outfile: join(distDir, `${outName}.js`),
          format: outName === 'background' || outName === 'popup' ? 'esm' : 'iife',
        }),
      ),
    );
    await Promise.all(contexts.map((ctx) => ctx.watch()));
    console.log('Watching extension source files...');
    return;
  }

  await Promise.all(
    Object.entries(entryPoints).map(([outName, entry]) =>
      esbuild.build({
        ...commonOptions,
        entryPoints: [entry],
        outfile: join(distDir, `${outName}.js`),
        format: outName === 'background' || outName === 'popup' ? 'esm' : 'iife',
      }),
    ),
  );
  console.log(`Built extension bundle into ${distDir}`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
