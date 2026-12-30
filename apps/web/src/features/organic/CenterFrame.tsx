import type { Center } from '@cuaderno/shared';
import type { CSSProperties, ReactNode } from 'react';
import { sanitizeInline } from '../../lib/html';
import { StrokesThumb } from './StrokesThumb';
import { textStyle } from './look';

type Props = {
  center: Center;
  ink: string;
  /** URL de la imagen del centro (si tiene y ya cargó). */
  imgUrl: string | null;
  /** Oscurece la foto (solo de fondo de todo el tablero). */
  dim?: number;
  /** Reemplaza el texto (p. ej. el recuadro editable en el editor). */
  text?: ReactNode;
  /** Sin dibujo (el editor de lápiz pinta el suyo). */
  hideStrokes?: boolean;
  className?: string;
  style?: CSSProperties;
};

/**
 * Marco del centro: imagen, trazos y texto con las mismas coordenadas (ancho lógico 1000 y alto
 * `h`). Como el marco mantiene la proporción, todo se escala junto: el mensaje escrito sobre la
 * foto queda en el mismo lugar de la foto, sea postal o fondo de todo el tablero.
 */
export function CenterFrame({
  center: c,
  ink,
  imgUrl,
  dim = 0,
  text,
  hideStrokes,
  className,
  style,
}: Props) {
  const hasText = !!c.html.replace(/<[^>]*>|&nbsp;/g, '').trim();
  return (
    <div
      className={'cframe' + (c.fileId ? ' img' : '') + (className ? ` ${className}` : '')}
      style={{ aspectRatio: `1000 / ${c.h}`, ...style }}
    >
      {c.fileId ? (
        imgUrl ? (
          <img className="cimg" src={imgUrl} alt="" draggable={false} />
        ) : (
          <div className="cimg ph-img" />
        )
      ) : null}
      {dim > 0 && c.fileId ? <div className="cdim" style={{ opacity: dim }} /> : null}
      {!hideStrokes && c.strokes.length ? (
        <StrokesThumb className="cstrokes" strokes={c.strokes} ink={ink} sheetH={c.h} />
      ) : null}
      {text ??
        (hasText ? (
          <div
            className="ctxt"
            style={textStyle(c)}
            dangerouslySetInnerHTML={{ __html: sanitizeInline(c.html) }}
          />
        ) : null)}
    </div>
  );
}
