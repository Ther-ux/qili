import { validateImportedPosition } from './imported-position.js';

const sources = [
  'https://api.github.com/repos/xqbase/xqwlight/contents/Ajax/test/FUNNY.EPD?ref=master',
  'https://cdn.jsdelivr.net/gh/xqbase/xqwlight@master/Ajax/test/FUNNY.EPD'
];

async function download(fetchImpl) {
  for (const url of sources) {
    try {
      const response = await fetchImpl(url, {
        headers: { Accept: 'application/vnd.github.raw+json' },
        signal: AbortSignal.timeout(8000)
      });
      if (!response.ok) continue;
      // Split on ASCII newlines before decoding: one malformed title must not
      // change the encoding of every other title in the catalog.
      const data = Buffer.from(await response.arrayBuffer()).toString('latin1');
      const puzzles = [];
      for (const line of data.split(/\r?\n/)) {
        const match = /^([^;]+);[ \t]*(.+)$/.exec(line);
        if (!match) continue;
        try {
          const { fen, turn, pieceCount, status } = validateImportedPosition(match[1].trim());
          const bytes = Buffer.from(match[2], 'latin1');
          const title = ['utf-8', 'gb18030']
            .map(encoding => new TextDecoder(encoding).decode(bytes).trim())
            .find(name => /^第\d+局[：:].+/.test(name) && !name.includes('\uFFFD'));
          if (title && status.state === 'playing') puzzles.push({ title, fen, turn, pieceCount });
        } catch { /* Skip positions that the practice board cannot play. */ }
      }
      if (puzzles.length) return puzzles;
    } catch { /* Try the mirror of the same official file. */ }
  }
  throw Object.assign(new Error('暂时无法读取象棋小巫师题库，请稍后重新获取。'), { status: 502 });
}

export function createEndgameCatalog(fetchImpl) {
  let cached, expires = 0, pending;
  return async function catalog() {
    if (Date.now() < expires) return cached;
    pending ??= download(fetchImpl).then(puzzles => {
      cached = puzzles;
      expires = Date.now() + 3600000;
      return puzzles;
    }).finally(() => { pending = undefined; });
    return pending;
  };
}
