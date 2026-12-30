/**
 * Casos borde del núcleo del cliente: Markdown, HTML en línea, búsqueda, dibujo y archivos.
 * Cada prueba describe lo que la app debería hacer con entradas raras o extremas.
 */
import type { AnyPage, Block, Stroke } from '@cuaderno/shared';
import { eraseAt, hitsStroke, outlineToPath, strokeOutline, toLogical } from './draw';
import { fitWithin } from './files';
import { inlineMd, inlineToMd, mdLineToHtml, sanitizeInline } from './html';
import { blocksToMarkdown, markdownToBlocks, pageToMarkdown } from './markdown';
import { searchPages } from './pages';
import { norm, strip } from './text';

const noIds = (bs: Block[]) =>
  bs.map((b) => Object.fromEntries(Object.entries(b).filter(([k]) => k !== 'id')));

describe('Markdown: entradas extremas', () => {
  it('texto vacío o solo espacios da un párrafo vacío (nunca una página sin bloques)', () => {
    for (const s of ['', '   ', '\n\n\n', '\r\n\r\n']) {
      expect(noIds(markdownToBlocks(s))).toEqual([{ type: 'p', html: '' }]);
    }
  });

  it('pegado desde Windows (CRLF) se lee igual que con LF', () => {
    const lf = markdownToBlocks('# Hola\n- uno\n- dos\n```\ncódigo\n```');
    const crlf = markdownToBlocks('# Hola\r\n- uno\r\n- dos\r\n```\r\ncódigo\r\n```');
    expect(noIds(crlf)).toEqual(noIds(lf));
  });

  it('un bloque de código sin cerrar conserva todo su texto', () => {
    expect(noIds(markdownToBlocks('```\nlínea 1\nlínea 2'))).toEqual([
      { type: 'code', html: 'línea 1\nlínea 2' },
    ]);
  });

  it('el texto dentro de un bloque de código no se interpreta como Markdown', () => {
    const [b] = markdownToBlocks('```\n# no es título\n- ni lista\n$x$\n```');
    expect(b).toMatchObject({ type: 'code', html: '# no es título\n- ni lista\n$x$' });
  });

  it('HTML y scripts pegados se muestran como texto, sin ejecutarse', () => {
    const [b] = markdownToBlocks('<script>alert(1)</script> **ok**');
    expect(b).toMatchObject({
      type: 'p',
      html: '&lt;script&gt;alert(1)&lt;/script&gt; <b>ok</b>',
    });
  });

  it('enlaces peligrosos (javascript:, data:) no se convierten en enlace', () => {
    for (const url of ['javascript:alert(1)', 'data:text/html,x', 'JAVASCRIPT:alert(1)']) {
      expect(mdLineToHtml(`[x](${url})`)).not.toContain('<a');
    }
  });

  it('títulos con más de tres # quedan como párrafo; "#sin espacio" también', () => {
    expect(noIds(markdownToBlocks('#### cuatro\n#hashtag'))).toEqual([
      { type: 'p', html: '#### cuatro' },
      { type: 'p', html: '#hashtag' },
    ]);
  });

  it('exportar y volver a pegar caracteres especiales no los pierde', () => {
    const blocks: Block[] = [
      { id: '1', type: 'p', html: 'Ñandú, «comillas», emoji 🦊, 5 &lt; 6 &amp; 7 &gt; 2' },
      { id: '2', type: 'quote', html: 'Cita con <b>negrita</b> y <i>cursiva</i>' },
    ];
    expect(noIds(markdownToBlocks(blocksToMarkdown(blocks)))).toEqual(noIds(blocks));
  });

  it('una página sin título se exporta como "Sin título"', () => {
    const p = {
      id: 'x',
      parentId: null,
      title: '',
      icon: '📄',
      createdAt: '',
      updatedAt: '',
      version: 1,
      kind: 'page',
      blocks: [],
    } as AnyPage;
    expect(pageToMarkdown(p)).toBe('# 📄 Sin título\n\n');
  });

  it('una lista numerada se reinicia después de otro bloque', () => {
    const md = blocksToMarkdown([
      { id: '1', type: 'num', html: 'a' },
      { id: '2', type: 'num', html: 'b' },
      { id: '3', type: 'p', html: 'corte' },
      { id: '4', type: 'num', html: 'c' },
    ]);
    expect(md).toBe('1. a\n2. b\n\ncorte\n\n1. c\n');
  });
});

describe('HTML en línea: limpieza y formato', () => {
  it('quita atributos peligrosos y etiquetas no permitidas, conservando el texto', () => {
    // Un bloque (<div>, <p>) pegado en medio pasa a ser un salto de línea.
    expect(sanitizeInline('<b onclick="x">a</b><img src=x onerror=alert(1)><div>b</div>')).toBe(
      '<b>a</b><br>b',
    );
    expect(sanitizeInline('<a href="javascript:alert(1)">x</a>')).toBe('x');
    expect(sanitizeInline('<style>body{}</style>texto')).not.toContain('<style');
  });

  it('las marcas sin cerrar no se convierten', () => {
    expect(inlineMd('**sin cerrar y *tampoco')).toBe('**sin cerrar y *tampoco');
    expect(inlineMd('2 * 3 * 4')).toBe('2 * 3 * 4');
  });

  it('negrita dentro de un enlace y enlace con negrita', () => {
    expect(inlineMd('[**hola**](https://x.cl)')).toBe('<a href="https://x.cl"><b>hola</b></a>');
  });

  it('una fórmula vacía $$ en medio de un texto no rompe nada', () => {
    expect(inlineMd('precio $$ y $ suelto')).toBe('precio $$ y $ suelto');
  });

  it('Markdown → HTML → Markdown es estable', () => {
    const md = '**a** *b* `c` ~~d~~ [e](https://f.cl) $g^2$';
    expect(inlineToMd(mdLineToHtml(md))).toBe(md);
  });
});

describe('búsqueda', () => {
  const page = (id: string, title: string, html = ''): AnyPage =>
    ({
      id,
      parentId: null,
      title,
      icon: '📄',
      createdAt: '',
      updatedAt: '',
      version: 1,
      kind: 'page',
      blocks: [{ id: 'b', type: 'p', html }],
    }) as AnyPage;

  it('no encuentra páginas eliminadas', () => {
    const p = { ...page('a', 'Secreto'), deletedAt: '2026-01-01' } as AnyPage;
    expect(searchPages([p], 'secreto')).toEqual([]);
  });

  it('no busca dentro de las etiquetas HTML (buscar "span" no encuentra fórmulas)', () => {
    const p = page('a', 'X', 'texto <span class="tex" data-tex="y"></span>');
    expect(searchPages([p], 'span')).toEqual([]);
    expect(searchPages([p], 'class')).toEqual([]);
  });

  it('ignora tildes y la ñ se normaliza de forma consistente', () => {
    expect(norm('Ñandú')).toBe(norm('nandu'));
    expect(searchPages([page('a', 'Año nuevo')], 'ano').map((p) => p.id)).toEqual(['a']);
  });

  it('caracteres especiales de expresiones regulares no rompen la búsqueda', () => {
    expect(() => searchPages([page('a', 'a+b (c) [d]')], '(c) [')).not.toThrow();
    expect(searchPages([page('a', 'a+b (c) [d]')], '(c) [').map((p) => p.id)).toEqual(['a']);
  });

  it('strip convierte entidades y espacio duro', () => {
    expect(strip('a&nbsp;b &amp; &lt;c&gt;')).toBe('a b & <c>');
  });
});

describe('dibujo: casos extremos', () => {
  const s = (pts: [number, number, number][]): Stroke => ({ t: 'pen', c: 'ink', w: 3, pts });

  it('un trazo de un solo punto se dibuja y se puede borrar', () => {
    const dot = s([[100, 100, 0.5]]);
    expect(strokeOutline(dot).length).toBeGreaterThan(0);
    expect(outlineToPath(strokeOutline(dot))).toMatch(/Z$/);
    expect(hitsStroke(dot, [105, 100, 0.5])).toBe(true);
  });

  it('borrar en un lienzo vacío no falla', () => {
    expect(eraseAt([], [0, 0, 0.5])).toEqual([]);
  });

  it('un lienzo de ancho 0 (oculto) no produce coordenadas infinitas', () => {
    const p = toLogical(10, 10, { left: 0, top: 0, width: 0 }, 0.5);
    expect(p.every((n) => Number.isFinite(n))).toBe(true);
  });

  it('un contorno vacío da un trazado vacío', () => {
    expect(outlineToPath([])).toBe('');
  });
});

describe('imágenes: tamaños extremos', () => {
  it('una imagen de 1 × 20000 px queda dentro de 1600 sin llegar a 0', () => {
    expect(fitWithin(1, 20000)).toEqual({ w: 1, h: 1600 });
    expect(fitWithin(20000, 1)).toEqual({ w: 1600, h: 1 });
  });

  it('dimensiones 0 no dan NaN', () => {
    const r = fitWithin(0, 0);
    expect(Number.isNaN(r.w) || Number.isNaN(r.h)).toBe(false);
  });
});
