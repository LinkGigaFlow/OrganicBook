/** Cliente y servidor deben limpiar el HTML y exportar Markdown igual (ver parity.json). */
import type { AnyPage } from '@cuaderno/shared';
import cases from '../../../../packages/shared/fixtures/parity.json';
import { sanitizeInline } from './html';
import { pageToMarkdown } from './markdown';

describe('coherencia con el servidor: limpieza del HTML', () => {
  it.each(cases.sanitize.map((c) => [c.in, c.out]))('%j', (input, out) => {
    expect(sanitizeInline(input)).toBe(out);
  });
});

describe('coherencia con el servidor: exportar a Markdown', () => {
  it.each(cases.markdown.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const titles = ('titles' in c ? c.titles : {}) as Record<string, string>;
    const md = pageToMarkdown(c.page as unknown as AnyPage, (id) => titles[id]);
    expect(md).toBe(c.out);
  });
});
