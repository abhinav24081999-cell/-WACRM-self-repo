'use client';

import { useTranslations } from 'next-intl';

/**
 * Turns a saved Meta health problem code into plain words. Codes are `<source>:<problem>` or
 * `<source>:missing:<permission>`, where the source is a token (whatsapp, page), webhook or app.
 */
export function useMetaProblemText() {
  const t = useTranslations('MetaConnection');
  return (code: string) => {
    const [source, kind, permission] = code.split(':');
    const token = t.has(`tokens.${source}`) ? t(`tokens.${source}`) : source;
    if (kind === 'missing') return t('problems.missing', { token, permission });
    if (kind === 'no_asset') return t('problems.no_asset', { token, permission });
    if (kind === 'inspect') return t('problems.inspect', { token, code: permission });
    if (kind && t.has(`problems.${kind}`)) return t(`problems.${kind}`, { token });
    return t.has(`problems.${code}`) ? t(`problems.${code}`) : code;
  };
}
