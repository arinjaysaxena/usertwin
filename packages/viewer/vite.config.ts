import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const escapeInline = (code: string, closing: string): string => code.replace(new RegExp(`</${closing}`, 'gi'), `<\\/${closing}`);

/** Inline every emitted script and stylesheet into index.html so the report is one file that opens offline. */
export function singleFile(): Plugin {
  return {
    name: 'usertwin-single-file',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const page = bundle['index.html'];
      if (page?.type !== 'asset' || typeof page.source !== 'string') throw new Error('index.html was not emitted');
      let html = page.source;
      const take = (href: string): string => {
        const key = Object.keys(bundle).find((k) => href.endsWith(k));
        const file = key === undefined ? undefined : bundle[key];
        if (key === undefined || file === undefined) throw new Error(`Cannot inline ${href}: not in the bundle`);
        Reflect.deleteProperty(bundle, key);
        return file.type === 'chunk' ? file.code : String(file.source);
      };
      html = html.replace(/<script\b[^>]*\bsrc="([^"]+)"[^>]*><\/script>/g, (_m, src: string) => `<script type="module">${escapeInline(take(src), 'script')}</script>`);
      html = html.replace(/<link\b[^>]*rel="stylesheet"[^>]*\bhref="([^"]+)"[^>]*>/g, (_m, href: string) => `<style>${escapeInline(take(href), 'style')}</style>`);
      html = html.replace(/<link\b[^>]*rel="modulepreload"[^>]*>/g, '');
      if (/\b(?:src|href)="[^"]*assets\//.test(html)) throw new Error('index.html still references emitted assets');
      page.source = html;
      const leftovers = Object.keys(bundle).filter((k) => k !== 'index.html');
      if (leftovers.length > 0) throw new Error(`Single-file build left extra files: ${leftovers.join(', ')}`);
    },
  };
}

export default defineConfig({
  plugins: [react(), singleFile()],
  build: { outDir: 'dist', emptyOutDir: true, assetsInlineLimit: Number.MAX_SAFE_INTEGER, cssCodeSplit: false, modulePreload: false },
});
