import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';

/** A text cut to two lines, with a button that shows it in full and cuts it again; `aside` sits next to the button. */
export function ClampedText({ text, className, hideLabel, aside }: { text: string; className?: string; hideLabel: string; aside?: ReactNode }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  return (
    <>
      <p className={expanded ? className : `${className ?? ''} clamped`.trim()}>{text}</p>
      <div className="clamp-row">
        <button type="button" className="clamp-toggle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? hideLabel : t('timeline.showFull')}
        </button>
        {aside}
      </div>
    </>
  );
}
