/**
 * Modelo de datos de Cuaderno (docs/SPEC.md, sección "Modelo de datos").
 *
 * Cada página es un documento JSON con versión. Las imágenes y audios se guardan
 * como archivos aparte y el documento solo guarda su `fileId`, nunca base64.
 */

/** Punto de un trazo: [x, y, presión 0..1] en coordenadas lógicas (ancho fijo 1000). */
export type StrokePoint = [x: number, y: number, pressure: number];

/** Trazo de dibujo. `c` es 'ink' (color de tinta actual, se resuelve al dibujar) o un color hex. */
export type Stroke = {
  t: 'pen' | 'hl';
  c: string;
  w: number;
  pts: StrokePoint[];
};

export type TextBlockType = 'p' | 'h1' | 'h2' | 'h3' | 'bullet' | 'num' | 'quote' | 'code';
export type ImageSize = 's' | 'm' | 'l';

export type TextBlock = { id: string; type: TextBlockType; html: string };
export type TodoBlock = { id: string; type: 'todo'; html: string; checked: boolean };
/** LaTeX en bloque. */
export type MathBlock = { id: string; type: 'math'; tex: string };
export type ImageBlock = { id: string; type: 'img'; fileId: string; cap: string; size: ImageSize };
export type DrawBlock = { id: string; type: 'draw'; strokes: Stroke[]; h: number };
export type DividerBlock = { id: string; type: 'divider' };
/** Enlace a subpágina. */
export type LinkBlock = { id: string; type: 'link'; pageId: string };

/**
 * Bloque de una página. LaTeX en línea va dentro de `html`:
 * `<span class="tex" data-tex="E=mc^2"></span>`
 */
export type Block =
  TextBlock | TodoBlock | MathBlock | ImageBlock | DrawBlock | DividerBlock | LinkBlock;

export type BlockType = Block['type'];

export type PageBase = {
  id: string;
  parentId: string | null;
  title: string;
  icon: string;
  createdAt: string;
  updatedAt: string;
  version: number;
  deletedAt?: string;
};

export type Page = PageBase & {
  kind: 'page';
  blocks: Block[];
  /**
   * Hoja del Diario: fecha `AAAA-MM-DD`. Su id es `dia-AAAA-MM-DD`, igual en todos los
   * dispositivos, para que dos entradas del mismo día se combinen al sincronizar.
   */
  day?: string;
  /** Carpeta: solo título e icono; muestra las páginas que tiene dentro (`parentId`). */
  folder?: true;
};

/** Formato anterior del centro (v1): se convierte al abrir. */
export type CenterMode = 'text' | 'draw' | 'image';

/**
 * Centro del cuaderno orgánico. Todo va en un mismo "marco" de ancho lógico 1000 y alto `h`:
 * una imagen opcional, trazos a lápiz encima y un recuadro de texto sin fondo. Con imagen, `h`
 * sigue la proporción de la foto, así los trazos y el texto quedan anclados a ella y se escalan
 * igual como postal o de fondo de todo el tablero.
 */
export type Center = {
  /** Texto (HTML en línea). */
  html: string;
  /** Centro del recuadro de texto dentro del marco (0..1). */
  tx?: number;
  ty?: number;
  /** Tamaño del texto. */
  ts?: 's' | 'm' | 'l';
  /** Trazos a lápiz sobre el marco (ancho lógico 1000). */
  strokes: Stroke[];
  /** Alto lógico del marco. */
  h: number;
  /** Imagen opcional. */
  fileId?: string;
  /** Postal en el centro o de fondo de todo el tablero. */
  imgMode: 'postal' | 'fondo';
  /** Oscurecer la imagen de fondo, de 0 a 0.75. */
  bgDim: number;
  /** Campos del formato anterior (v1). */
  mode?: CenterMode;
  cap?: string;
  bgFileId?: string;
  bgScope?: 'hoja' | 'tablero';
};

export type NoteKind = 'md' | 'voice' | 'draw' | 'img';
export type NoteColor = 'amarillo' | 'rosa' | 'menta' | 'cielo' | 'lila' | 'papel';

export type Note = {
  id: string;
  kind: NoteKind;
  title: string;
  color: NoteColor;
  /** Posición normalizada 0..1 del centro de la tarjeta en el tablero. */
  x: number;
  y: number;
  /** Grupo: notas con el mismo `g` forman un montón (nota suelta: g = id). */
  g: string;
  /** md (puede incluir math, img, draw). */
  blocks?: Block[];
  /** draw */
  strokes?: Stroke[];
  h?: number;
  /** img */
  fileId?: string;
  cap?: string;
  /** voice */
  audioFileId?: string;
  dur?: number;
  text?: string;
  createdAt: string;
};

export type OrganicBackground = 'pizarra' | 'corcho' | 'papel' | 'noche' | 'menta';
export type OrganicFont = 'mano' | 'marcador' | 'limpia';

export type OrganicStyle = { bg: OrganicBackground; ink: string; font: OrganicFont };

export type OrganicPage = PageBase & {
  kind: 'organic';
  center: Center;
  notes: Note[];
  style: OrganicStyle;
};

/** Tarea del día. */
export type DailyTask = { id: string; text: string; done: boolean };

/**
 * Tareas diarias (una sola por cuenta, id `tareas-diarias`). Cada día, a la hora `resetAt`
 * (hora local `HH:MM`), las tareas se desmarcan o se borran según `resetMode`.
 */
export type DailiesPage = PageBase & {
  kind: 'dailies';
  tasks: DailyTask[];
  /** Sin hora elegida no se reinicia sola (la app pide elegirla). */
  resetAt: string | null;
  resetMode: 'uncheck' | 'clear';
  /** Último reinicio (ISO). */
  lastReset: string;
};

/** Cualquier documento de página guardado. */
export type AnyPage = Page | OrganicPage | DailiesPage;
export type PageKind = AnyPage['kind'];

export type Settings = {
  skin: 'auto' | 'light' | 'dark' | 'sepia';
  accent: string;
  font: 'sans' | 'serif' | 'mono';
  size: 's' | 'm' | 'l';
  width: 'normal' | 'wide';
  lang: 'es-CL' | 'es-ES' | 'es-MX' | 'en-US';
  penOnly: boolean;
};
