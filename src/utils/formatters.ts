import type { RefutationPayload } from '../types';

export function safeExternalHref(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return '#';
  } catch {
    return '#';
  }
}

export function formatFullRefutationText(question: string | undefined, data: RefutationPayload): string {
  const lines: string[] = [];
  if (question) {
    lines.push(`الشبهة: ${question}`, '');
  }
  if (data.stats) {
    lines.push(
      `إحصاء البحث: ${data.stats.shiaCitationsCount} مصدراً شيعياً · ${data.stats.sunniCitationsCount} مصدراً سنياً · ${data.stats.eshiaSnippetsCount ?? 0} صفحة من ar.lib.eshia.ir · ${data.stats.ablibrarySnippetsCount ?? 0} صفحة من ablibrary.net · ${data.stats.mcpSnippetsCount} متناً من shamela.ws`,
      ''
    );
  }
  lines.push('【 المرحلة الأولى: التفنيد العقلي والنقلي الموسع (القرآن ومصادر الشيعة) 】', '');
  lines.push(data.stage1.rationalTitle);
  lines.push(data.stage1.rationalBody, '');

  lines.push(data.stage1.quranicTitle);
  lines.push(data.stage1.quranicBody);
  if (data.stage1.quranicVerses) {
    lines.push(data.stage1.quranicVerses);
  }
  lines.push('');

  lines.push(data.stage1.shiaTitle);
  if (data.stage1.shiaIntro) {
    lines.push(data.stage1.shiaIntro, '');
  }
  for (const c of data.stage1.shiaCitations) {
    const meta = [c.discipline, c.volumeAndPage].filter(Boolean).join(' · ');
    lines.push(`• ${c.bookAndTitle}${meta ? ` (${meta})` : ''}`);
    lines.push(`  ${c.quote}`);
    if (c.analysis) {
      lines.push(`  وجه الدلالة: ${c.analysis}`);
    }
    lines.push(`  المصدر: ${c.url}`, '');
  }
  lines.push(formatSunniCounterText(data));
  return lines.join('\n');
}

export function formatSunniCounterText(data: RefutationPayload): string {
  const lines: string[] = [];
  lines.push('【 المرحلة الثانية: قلب الطاولة والإلزام الموسع من كتب أهل السنة والجماعة 】', '');
  if (data.stage2.intro) {
    lines.push(data.stage2.intro, '');
  }
  for (const c of data.stage2.sunniCitations) {
    const meta = [
      c.verifiedLive ? 'موثق مباشرة من shamela.ws' : undefined,
      c.discipline,
      c.volumeAndPage,
    ]
      .filter(Boolean)
      .join(' · ');
    lines.push(`• ${c.bookAndTitle}${meta ? ` (${meta})` : ''}`);
    lines.push(`  ${c.quote}`);
    if (c.analysis) {
      lines.push(`  وجه الإلزام: ${c.analysis}`);
    }
    lines.push(`  المصدر: ${c.url}`, '');
  }
  if (data.stage2.conclusion) {
    lines.push(`النتيجة الإلزامية: ${data.stage2.conclusion}`);
  }
  lines.push('', 'المصادر الحصرية المعتمدة: ar.lib.eshia.ir • ablibrary.net • shamela.ws');
  return lines.join('\n');
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below for restricted iframe permissions
    }
  }
  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}
