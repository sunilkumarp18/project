/** Finds the first web or data URL in pasted plain text. */
export function extractUrlFromText(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (/^data:image\//i.test(trimmed)) return trimmed;

  const match = /(?:https?:\/\/|www\.)[^\s<>"']+/i.exec(trimmed);
  if (!match) return null;
  return match[0].replace(/[),.;!?]+$/, '');
}

export function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (target as HTMLInputElement).type.toLowerCase();
    return !['button', 'submit', 'reset', 'checkbox', 'radio', 'file', 'range', 'color'].includes(type);
  }
  return Boolean(target.closest('[contenteditable="true"], [contenteditable=""]'));
}

function collectClipboardFiles(data: DataTransfer): File[] {
  const files: File[] = [];

  if (data.items && data.items.length > 0) {
    for (let index = 0; index < data.items.length; index += 1) {
      const item = data.items[index];
      if (item.kind === 'file') {
        const file = item.getAsFile();
        if (file) files.push(file);
      }
    }
  }

  if (files.length === 0 && data.files) {
    for (let index = 0; index < data.files.length; index += 1) {
      const file = data.files[index];
      if (file) files.push(file);
    }
  }

  return files;
}

export function getClipboardFile(
  data: DataTransfer,
  accept: (file: File) => boolean,
): File | null {
  const files = collectClipboardFiles(data);
  return files.find((file) => accept(file)) ?? null;
}

export function getClipboardText(data: DataTransfer): string {
  const plain = data.getData('text/plain');
  if (plain && plain.trim()) return plain;
  const uriList = data.getData('text/uri-list');
  if (uriList && uriList.trim()) {
    const first = uriList
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line && !line.startsWith('#'));
    if (first) return first;
  }
  return '';
}

export function getClipboardUrl(data: DataTransfer): string | null {
  const fromText = extractUrlFromText(getClipboardText(data));
  if (fromText) return fromText;

  const html = data.getData('text/html');
  if (html) {
    const imgSrc = extractImageSrcFromHtml(html);
    if (imgSrc) return imgSrc;
  }
  return null;
}

export function extractImageSrcFromHtml(html: string): string | null {
  const match = /<img\b[^>]*?\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(html);
  const src = (match?.[1] ?? match?.[2] ?? match?.[3] ?? '').trim();
  if (!src) return null;
  const decoded = src
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
  if (/^(?:https?:\/\/|data:image\/)/i.test(decoded)) return decoded;
  return null;
}

export function clipboardFilename(file: File, prefix: string): string {
  if (file.name && file.name.trim()) return file.name;
  const ext = file.type.split('/')[1]?.split('+')[0] || 'png';
  return `${prefix}-${Date.now()}.${ext}`;
}
