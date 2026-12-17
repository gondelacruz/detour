// Links shared to Detour from other apps (the manifest's share_target, screens/ShareIn.tsx)

/** The web address in what an app shared: Instagram and TikTok put it in the text, after the caption */
export function sharedLink(params: URLSearchParams): string {
  const direct = params.get('url') || '';
  if (/^https?:\/\//i.test(direct)) return direct;
  const m = `${params.get('text') || ''} ${params.get('title') || ''}`.match(/https?:\/\/\S+/i);
  return m ? m[0].replace(/[),.]+$/, '') : '';
}
