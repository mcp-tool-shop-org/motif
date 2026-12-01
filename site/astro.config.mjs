// @ts-check
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import tailwindcss from '@tailwindcss/vite';

// https://astro.build/config
export default defineConfig({
  site: 'https://mcp-tool-shop-org.github.io',
  base: '/motif',
  integrations: [
    starlight({
      title: 'Motif',
      logo: {
        src: './src/assets/motif-mark.svg',
        alt: 'Motif',
      },
      social: [
        { icon: 'github', label: 'GitHub', href: 'https://github.com/mcp-tool-shop-org/motif' },
      ],
      sidebar: [
        { label: 'Getting Started', items: [{ autogenerate: { directory: 'handbook/getting-started' } }] },
        { label: 'Product', items: [{ autogenerate: { directory: 'handbook/product' } }] },
        { label: 'Architecture', items: [{ autogenerate: { directory: 'handbook/architecture' } }] },
        { label: 'Studio', items: [{ autogenerate: { directory: 'handbook/studio' } }] },
        { label: 'Creative Workflows', items: [{ autogenerate: { directory: 'handbook/workflows' } }] },
        { label: 'Strategy', items: [{ autogenerate: { directory: 'handbook/strategy' } }] },
      ],
      customCss: ['./src/styles/starlight-custom.css'],
      disable404Route: true,
    }),
  ],
  vite: {
    // Pin tsconfig resolution to this project's own tsconfig.json. Without
    // this, Vite's native tsconfig resolver walks up past site/ into the
    // monorepo root and fails on an unrelated project reference there.
    tsconfig: './tsconfig.json',
    plugins: [tailwindcss()],
  },
});
